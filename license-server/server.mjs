import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { loadPrivateKey } from './store.mjs';
import { createLicenseRepository } from './db.mjs';
import { createRateLimiter } from './security.mjs';
import {
  activateManagedLicense,
  authenticateAdmin,
  changeDeviceLimit,
  createManagedLicense,
  deactivateClientDevice,
  deactivateDevice,
  deleteManagedLicense,
  extendLicenseExpiry,
  getLicenseDashboardStats,
  renewLicense,
  resetLicenseDevices,
  seedDefaultAdmin,
  updateLicenseStatus,
  validateManagedLicense,
  verifyAdminBearer
} from './licenseService.mjs';
import {
  getTrackedStatuses,
  processMetaWebhookPayload,
  sendInvoiceViaCloudApi,
  verifyMetaWebhook
} from './whatsapp.mjs';
import { getR2ConfigFromEnv } from './r2.mjs';
import {
  authenticateBackupRequest,
  confirmBackupUpload,
  createBackupDownloadUrl,
  createBackupUploadUrl,
  deleteCustomerBackup,
  listCustomerBackupsAsync
} from './cloudBackup.mjs';

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.join(__dirname, '.env'));

const legacyDbFile = path.join(__dirname, 'data', 'licenses.json');
const fallbackDbFile = path.join(__dirname, 'data', 'license-db-v2.json');
const backupDbFile = path.join(__dirname, 'data', 'cloud-backups.json');
const waStoreFile = path.join(__dirname, 'data', 'whatsapp-statuses.json');
const privateKeyPem = loadPrivateKey(path.join(__dirname, 'keys'));
const r2Config = getR2ConfigFromEnv();
const PORT = Number(process.env.PORT || process.env.LICENSE_PORT || 4100);

const licenseRepo = await createLicenseRepository({
  mongoUri: process.env.MONGODB_URI,
  mongoDbName: process.env.MONGODB_DB_NAME || 'bs_jewellers_licensing',
  fallbackFile: fallbackDbFile,
  legacyJsonFile: legacyDbFile
});
await seedDefaultAdmin(licenseRepo);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));

const allowedAdminOrigins = String(process.env.ALLOWED_ADMIN_ORIGINS || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const activationRateLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxAttempts: 20,
  message: 'Too many license activation attempts. Please wait before trying again.'
});
const adminLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxAttempts: 10,
  message: 'Too many admin login attempts. Please wait before trying again.'
});

// Security headers & CORS for B.S License Manager web/Electron admin UI
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const reqOrigin = String(req.headers.origin || '').replace(/\/+$/, '');
  if (allowedAdminOrigins.length > 0) {
    if (reqOrigin && allowedAdminOrigins.includes(reqOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
    }
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-machine-hash, x-client-app'
  );
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  if (process.env.REQUIRE_HTTPS === 'true') {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (!req.secure && forwardedProto !== 'https') {
      res.status(426).json({ ok: false, error: 'HTTPS is required.' });
      return;
    }
  }
  next();
});

function requireAdmin(req, res, next) {
  if (String(req.headers['x-client-app'] || '').toLowerCase() === 'bs-jewellers-desktop') {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Desktop application is not permitted to access admin endpoints.'
    });
    return;
  }
  const admin = verifyAdminBearer(req.headers.authorization, privateKeyPem);
  if (!admin) {
    res.status(401).json({ ok: false, error: 'Admin authentication required.' });
    return;
  }
  if (!['admin', 'superadmin'].includes(String(admin.role || '').toLowerCase())) {
    res.status(403).json({ ok: false, error: 'Forbidden: insufficient admin role.' });
    return;
  }
  req.adminUser = admin;
  next();
}

async function requireBackupAuth(req, res) {
  const auth = authenticateBackupRequest({
    dbFile: legacyDbFile,
    privateKeyPem,
    authHeader: req.headers.authorization,
    machineHash: req.headers['x-machine-hash']
  });
  if (auth.ok) return auth;

  // Also allow licenses activated via the MongoDB/v2 repo
  const headerStr = String(req.headers.authorization || '').trim();
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  if (match) {
    const check = await validateManagedLicense(licenseRepo, {
      privateKeyPem,
      token: match[1],
      machineHash: req.headers['x-machine-hash']
    });
    if (check.ok) {
      return {
        ok: true,
        customerKey: check.payload.key,
        machineHash: check.payload.machine_hash,
        payload: check.payload
      };
    }
  }

  res.status(auth.statusCode).json({ ok: false, error: auth.error });
  return null;
}

// ---------------- HEALTH & ROOT ----------------
app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'B.S Jewellers Central License & Backup Server',
    health: '/health',
    license_store: licenseRepo.kind
  });
});

app.get('/.well-known/appspecific/com.chrome.devtools.json', (_req, res) => {
  res.json({});
});

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    r2_configured: r2Config.configured,
    license_store: licenseRepo.kind
  });
});

// ---------------- WHATSAPP ----------------
app.get('/whatsapp/webhook', (req, res) => {
  const url = new URL(req.originalUrl, `http://localhost:${PORT}`);
  const check = verifyMetaWebhook(url, process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '');
  if (check.ok) {
    res.type('text/plain').status(200).send(check.challenge);
  } else {
    res.status(403).send('Forbidden');
  }
});

app.post('/whatsapp/webhook', (req, res) => {
  try {
    const updated = processMetaWebhookPayload(waStoreFile, req.body || {});
    res.json({ ok: true, updated: updated.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bad request' });
  }
});

app.get('/whatsapp/statuses', (_req, res) => {
  res.json({ statuses: getTrackedStatuses(waStoreFile) });
});

app.post('/whatsapp/send-invoice', async (req, res) => {
  try {
    const result = await sendInvoiceViaCloudApi({ storeFile: waStoreFile, payload: req.body || {} });
    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Bad request' });
  }
});

// ---------------- CLIENT LICENSE ACTIVATION & VALIDATION ----------------
const handleActivate = async (req, res) => {
  try {
    const result = await activateManagedLicense(licenseRepo, {
      privateKeyPem,
      licenseKey: req.body?.license_key,
      machineHash: req.body?.machine_hash,
      deviceName: req.body?.device_name,
      platform: req.body?.platform
    });
    res
      .status(result.statusCode)
      .json(result.ok ? { token: result.token, payload: result.payload, license: result.license } : { error: result.error });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid request' });
  }
};

const handleValidate = async (req, res) => {
  try {
    const headerMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const token = req.body?.token || (headerMatch ? headerMatch[1] : '');
    const machineHash = req.body?.machine_hash || req.headers['x-machine-hash'];
    const result = await validateManagedLicense(licenseRepo, {
      privateKeyPem,
      token,
      machineHash
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid request' });
  }
};

app.post('/activate', activationRateLimiter.middleware, handleActivate);
app.post('/api/licenses/activate', activationRateLimiter.middleware, handleActivate);
app.post('/license/validate', handleValidate);
app.post('/api/licenses/validate', handleValidate);

app.post('/api/licenses/generate', requireAdmin, async (req, res) => {
  const result = await createManagedLicense(licenseRepo, {
    ...req.body,
    actor_id: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/licenses/deactivate', async (req, res) => {
  const headerMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  const token = req.body?.token || (headerMatch ? headerMatch[1] : '');
  const machineHash = req.body?.machine_hash || req.headers['x-machine-hash'];
  const result = await deactivateClientDevice(licenseRepo, {
    privateKeyPem,
    token,
    machineHash
  });
  res.status(result.statusCode).json(result);
});

app.get('/api/licenses/status', async (req, res) => {
  const headerMatch = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  const token = String(req.query.token || (headerMatch ? headerMatch[1] : '') || '');
  const machineHash = String(req.query.machine_hash || req.headers['x-machine-hash'] || '');
  const result = await validateManagedLicense(licenseRepo, {
    privateKeyPem,
    token,
    machineHash
  });
  res.status(result.statusCode).json(result);
});

// ---------------- ADMIN LICENSE MANAGER API ----------------
const handleAdminLogin = async (req, res) => {
  if (String(req.headers['x-client-app'] || '').toLowerCase() === 'bs-jewellers-desktop') {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Desktop application cannot access admin endpoints.'
    });
    return;
  }
  const result = await authenticateAdmin(licenseRepo, {
    username: req.body?.username,
    password: req.body?.password,
    privateKeyPem
  });
  res.status(result.statusCode).json(result);
};

app.post('/admin/login', adminLoginRateLimiter.middleware, handleAdminLogin);
app.post('/api/admin/login', adminLoginRateLimiter.middleware, handleAdminLogin);

app.get(['/admin/stats', '/api/admin/stats'], requireAdmin, async (_req, res) => {
  const stats = await getLicenseDashboardStats(licenseRepo);
  res.json({ ok: true, stats });
});

app.get(['/admin/licenses', '/api/admin/licenses'], requireAdmin, async (req, res) => {
  const licenses = await licenseRepo.listLicenses({
    status: req.query.status ? String(req.query.status) : undefined,
    plan_days: req.query.plan_days ? Number(req.query.plan_days) : undefined,
    search: req.query.search ? String(req.query.search) : undefined
  });
  res.json({ ok: true, licenses });
});

app.post(['/admin/licenses', '/api/admin/licenses'], requireAdmin, async (req, res) => {
  const result = await createManagedLicense(licenseRepo, {
    ...req.body,
    actor_id: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.get(['/admin/licenses/:id', '/api/admin/licenses/:id'], requireAdmin, async (req, res) => {
  const license = await licenseRepo.findLicenseById(req.params.id);
  if (!license) {
    res.status(404).json({ ok: false, error: 'License not found.' });
    return;
  }
  const activations = await licenseRepo.listActivationsForLicense(license.license_id);
  const audit_logs = await licenseRepo.listAuditLogs({ license_id: license.license_id, limit: 100 });
  const customerLicenses = await licenseRepo.listLicenses({
    search: license.customer_mobile || license.customer_email || license.customer_name
  });
  const matchingLicenses = customerLicenses.filter(
    (item) =>
      item.customer_id === license.customer_id ||
      (license.customer_mobile && item.customer_mobile === license.customer_mobile)
  );
  const customer_activations = [];
  for (const custLic of matchingLicenses) {
    const licActs =
      custLic.license_id === license.license_id
        ? activations
        : await licenseRepo.listActivationsForLicense(custLic.license_id);
    for (const act of licActs) {
      customer_activations.push({
        ...act,
        license_key: custLic.license_key,
        plan_label: custLic.plan_label
      });
    }
  }
  customer_activations.sort((a, b) => String(b.activated_at).localeCompare(String(a.activated_at)));
  res.json({ ok: true, license, activations, customer_activations, audit_logs });
});

app.patch('/admin/licenses/:id/status', requireAdmin, async (req, res) => {
  const result = await updateLicenseStatus(licenseRepo, {
    licenseId: req.params.id,
    status: req.body?.status,
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/admin/licenses/:id/renew', requireAdmin, async (req, res) => {
  const result = await renewLicense(licenseRepo, {
    licenseId: req.params.id,
    planDays: req.body?.plan_days,
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post(['/admin/licenses/:id/extend', '/api/admin/licenses/:id/extend'], requireAdmin, async (req, res) => {
  const result = await extendLicenseExpiry(licenseRepo, {
    licenseId: req.params.id,
    extraDays: req.body?.extra_days ?? req.body?.days,
    newExpiresAt: req.body?.new_expires_at ?? null,
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post(['/admin/licenses/:id/device-limit', '/api/admin/licenses/:id/device-limit'], requireAdmin, async (req, res) => {
  const result = await changeDeviceLimit(licenseRepo, {
    licenseId: req.params.id,
    maxDevices: req.body?.max_devices,
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.patch(['/admin/licenses/:id/device-limit', '/api/admin/licenses/:id/device-limit'], requireAdmin, async (req, res) => {
  const result = await changeDeviceLimit(licenseRepo, {
    licenseId: req.params.id,
    maxDevices: req.body?.max_devices,
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/admin/licenses/:id/revoke', requireAdmin, async (req, res) => {
  const result = await updateLicenseStatus(licenseRepo, {
    licenseId: req.params.id,
    status: 'REVOKED',
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/admin/licenses/:id/suspend', requireAdmin, async (req, res) => {
  const result = await updateLicenseStatus(licenseRepo, {
    licenseId: req.params.id,
    status: 'SUSPENDED',
    reason: req.body?.reason,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/admin/licenses/:id/reactivate', requireAdmin, async (req, res) => {
  const result = await updateLicenseStatus(licenseRepo, {
    licenseId: req.params.id,
    status: 'ACTIVE',
    reason: req.body?.reason || 'Reactivated by admin',
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post('/api/admin/licenses/:id/reset-device', requireAdmin, async (req, res) => {
  const result = await resetLicenseDevices(licenseRepo, {
    licenseId: req.params.id,
    machineHash: req.body?.machine_hash || null,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.post(['/admin/licenses/:id/deactivate-device', '/api/admin/licenses/:id/deactivate-device'], requireAdmin, async (req, res) => {
  const result = await deactivateDevice(licenseRepo, {
    licenseId: req.params.id,
    machineHash: req.body?.machine_hash,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.delete(['/admin/licenses/:id', '/api/admin/licenses/:id'], requireAdmin, async (req, res) => {
  const result = await deleteManagedLicense(licenseRepo, {
    licenseId: req.params.id,
    actorId: req.adminUser.username
  });
  res.status(result.statusCode).json(result);
});

app.get(['/admin/audit-logs', '/api/admin/audit-logs'], requireAdmin, async (req, res) => {
  const logs = await licenseRepo.listAuditLogs({
    license_id: req.query.license_id ? String(req.query.license_id) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 100
  });
  res.json({ ok: true, logs });
});

// ---------------- CLOUD BACKUP (CLOUDFLARE R2) ----------------
app.post('/backup/upload-url', async (req, res) => {
  const auth = await requireBackupAuth(req, res);
  if (!auth) return;
  try {
    const result = await createBackupUploadUrl({
      backupRepo: licenseRepo,
      backupDbFile,
      r2Config,
      customerKey: auth.customerKey,
      fileName: req.body?.file_name,
      sizeBytes: req.body?.size_bytes,
      sha256: req.body?.sha256,
      schemaVersion: req.body?.schema_version,
      appVersion: req.body?.app_version,
      deviceId: req.body?.device_id
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Bad request' });
  }
});

app.post('/backup/confirm', async (req, res) => {
  const auth = await requireBackupAuth(req, res);
  if (!auth) return;
  try {
    const result = await confirmBackupUpload({
      backupRepo: licenseRepo,
      backupDbFile,
      r2Config,
      customerKey: auth.customerKey,
      backupId: req.body?.backup_id
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Bad request' });
  }
});

app.get('/backup/list', async (req, res) => {
  const auth = await requireBackupAuth(req, res);
  if (!auth) return;
  const result = await listCustomerBackupsAsync({
    backupRepo: licenseRepo,
    backupDbFile,
    r2Config,
    customerKey: auth.customerKey
  });
  res.status(result.statusCode).json(result);
});

app.get('/backup/download-url', async (req, res) => {
  const auth = await requireBackupAuth(req, res);
  if (!auth) return;
  const backupId = String(req.query.backup_id || '');
  const result = await createBackupDownloadUrl({
    backupRepo: licenseRepo,
    backupDbFile,
    r2Config,
    customerKey: auth.customerKey,
    backupId
  });
  res.status(result.statusCode).json(result);
});

app.delete('/backup/:id', async (req, res) => {
  const auth = await requireBackupAuth(req, res);
  if (!auth) return;
  try {
    const result = await deleteCustomerBackup({
      backupRepo: licenseRepo,
      backupDbFile,
      r2Config,
      customerKey: auth.customerKey,
      backupId: req.params.id
    });
    res.status(result.statusCode).json(result);
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'R2 delete failed' });
  }
});

// JSON 404 handler (avoids Express's default HTML 404 with restrictive CSP)
app.use((_req, res) => {
  res.status(404).json({ ok: false, error: 'Endpoint not found.' });
});

// Safe global error handler (never leak stack traces or internal paths)
app.use((err, _req, res, _next) => {
  console.error('Unhandled server error:', err instanceof Error ? err.message : err);
  res.status(500).json({ ok: false, error: 'Internal server error.' });
});

const sslKeyPath = process.env.SSL_KEY_PATH ? String(process.env.SSL_KEY_PATH).trim() : '';
const sslCertPath = process.env.SSL_CERT_PATH ? String(process.env.SSL_CERT_PATH).trim() : '';

if (sslKeyPath && sslCertPath && fs.existsSync(sslKeyPath) && fs.existsSync(sslCertPath)) {
  const tlsOptions = {
    key: fs.readFileSync(sslKeyPath),
    cert: fs.readFileSync(sslCertPath)
  };
  https.createServer(tlsOptions, app).listen(PORT, () => {
    console.log(
      `B.S Jewellers Central Server (HTTPS) listening on https://localhost:${PORT} (store=${licenseRepo.kind})`
    );
  });
} else {
  app.listen(PORT, () => {
    console.log(
      `B.S Jewellers Central Server listening on http://localhost:${PORT} (store=${licenseRepo.kind})`
    );
  });
}
