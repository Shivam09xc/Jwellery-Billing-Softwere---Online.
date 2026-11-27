import crypto from 'node:crypto';
import { ALLOWED_PLANS } from './store.mjs';

export const PLAN_LABELS = {
  1: '1 Day',
  7: '7 Days',
  30: '1 Month',
  180: '6 Months',
  365: '1 Year'
};

export function generateSecureLicenseKey(planDays) {
  if (!ALLOWED_PLANS.includes(Number(planDays))) {
    throw new Error(`Invalid plan_days "${planDays}". Allowed: ${ALLOWED_PLANS.join(', ')}`);
  }
  const rand = crypto.randomBytes(12).toString('hex').toUpperCase();
  const segs = rand.match(/.{1,4}/g) ?? [];
  return `JWL-${planDays}D-${segs.slice(0, 4).join('-')}`;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(String(password), salt, 100_000, 32, 'sha256').toString('hex');
  return { hash, salt };
}

function verifyPassword(password, salt, expectedHash) {
  const { hash } = hashPassword(password, salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expectedHash, 'hex'));
}

function signEd25519Payload(payload, privateKeyPem) {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem);
  return `${payloadB64}.${sig.toString('base64url')}`;
}

function verifyEd25519Token(token, privateKeyPem) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  try {
    const publicKey = crypto.createPublicKey(privateKeyPem);
    const valid = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      publicKey,
      Buffer.from(sigB64, 'base64url')
    );
    if (!valid) return null;
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export async function seedDefaultAdmin(repo, defaultPassword = process.env.ADMIN_SEED_PASSWORD) {
  const count = await repo.countAdminUsers();
  if (count > 0) return false;
  const resolvedPassword =
    defaultPassword || (process.env.NODE_ENV === 'production' ? null : 'admin123');
  if (!resolvedPassword) {
    console.warn('ADMIN_SEED_PASSWORD not set in production; skipping default admin seed.');
    return false;
  }
  const { hash, salt } = hashPassword(resolvedPassword);
  await repo.insertAdminUser({
    admin_id: `ADM-${crypto.randomUUID()}`,
    username: 'admin',
    password_hash: `${salt}:${hash}`,
    role: 'superadmin',
    created_at: new Date().toISOString()
  });
  return true;
}

export async function authenticateAdmin(repo, { username, password, privateKeyPem }) {
  const admin = await repo.findAdminByUsername(String(username || '').trim());
  if (!admin) {
    return { ok: false, statusCode: 401, error: 'Invalid admin credentials.' };
  }
  const [salt, expectedHash] = String(admin.password_hash || '').split(':');
  if (!salt || !expectedHash || !verifyPassword(String(password || ''), salt, expectedHash)) {
    return { ok: false, statusCode: 401, error: 'Invalid admin credentials.' };
  }

  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const token = signEd25519Payload(
    {
      type: 'ADMIN_SESSION',
      admin_id: admin.admin_id,
      username: admin.username,
      role: admin.role,
      expires_at: expiresAt
    },
    privateKeyPem
  );

  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: null,
    license_key: null,
    action: 'ADMIN_LOGIN',
    actor_type: 'ADMIN',
    actor_id: admin.username,
    machine_hash: null,
    details: 'Admin logged into B.S License Manager',
    created_at: new Date().toISOString()
  });

  return {
    ok: true,
    statusCode: 200,
    token,
    admin: { admin_id: admin.admin_id, username: admin.username, role: admin.role },
    expires_at: expiresAt
  };
}

export function verifyAdminBearer(authHeader, privateKeyPem) {
  const match = String(authHeader || '').trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const payload = verifyEd25519Token(match[1], privateKeyPem);
  if (!payload || payload.type !== 'ADMIN_SESSION') return null;
  if (Date.now() > Date.parse(payload.expires_at)) return null;
  return payload;
}

export async function createManagedLicense(repo, input) {
  const planDays = Number(input.plan_days);
  if (!ALLOWED_PLANS.includes(planDays)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid plan_days "${input.plan_days}". Allowed: ${ALLOWED_PLANS.join(', ')}`
    };
  }

  const customerName = String(input.customer_name || '').trim();
  const customerMobile = String(input.customer_mobile || '').trim();
  const customerEmail = String(input.customer_email || '').trim();
  const maxDevices = Math.max(1, Math.min(25, Math.floor(Number(input.max_devices || 1))));
  const activationPolicy =
    input.activation_policy === 'FIXED_START_DATE' ? 'FIXED_START_DATE' : 'ON_FIRST_ACTIVATION';
  const startDate = input.start_date ? String(input.start_date).trim() : null;
  const adminNotes = String(input.admin_notes || '').trim();

  if (!customerName) {
    return { ok: false, statusCode: 400, error: 'customer_name is required.' };
  }

  let fixedExpiresAt = null;
  if (activationPolicy === 'FIXED_START_DATE' && startDate) {
    const startMs = Date.parse(startDate);
    if (Number.isNaN(startMs)) {
      return { ok: false, statusCode: 400, error: 'Invalid start_date.' };
    }
    fixedExpiresAt = new Date(startMs + planDays * 24 * 60 * 60 * 1000).toISOString();
  }

  const nowIso = new Date().toISOString();
  let customer = await repo.findCustomerByMobile(customerMobile);
  if (!customer) {
    customer = {
      customer_id: `CUST-${crypto.randomUUID()}`,
      name: customerName,
      mobile: customerMobile,
      email: customerEmail,
      created_at: nowIso,
      updated_at: nowIso
    };
  } else {
    customer = {
      ...customer,
      name: customerName,
      email: customerEmail || customer.email,
      updated_at: nowIso
    };
  }
  await repo.upsertCustomer(customer);

  const licenseId = `LIC-${crypto.randomUUID()}`;
  const licenseKey = generateSecureLicenseKey(planDays);

  const doc = {
    license_id: licenseId,
    license_key: licenseKey,
    customer_id: customer.customer_id,
    customer_name: customerName,
    customer_mobile: customerMobile,
    customer_email: customerEmail,
    plan_days: planDays,
    plan_label: PLAN_LABELS[planDays],
    start_date: startDate,
    activation_policy: activationPolicy,
    admin_notes: adminNotes,
    created_at: nowIso,
    activated_at: null,
    expires_at: fixedExpiresAt,
    status: 'GENERATED',
    max_devices: maxDevices,
    active_device_count: 0
  };

  await repo.insertLicense(doc);
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: licenseKey,
    action: 'CREATED',
    actor_type: 'ADMIN',
    actor_id: input.actor_id || 'admin',
    machine_hash: null,
    details: `Created ${PLAN_LABELS[planDays]} license for ${customerName} (max_devices=${maxDevices})`,
    created_at: nowIso
  });

  return { ok: true, statusCode: 201, license: doc };
}

const activationLocks = new Map();

function withLicenseLock(key, fn) {
  const prev = activationLocks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.finally(() => {
    if (activationLocks.get(key) === cleanup) {
      activationLocks.delete(key);
    }
  });
  activationLocks.set(key, cleanup);
  return next;
}

export async function activateManagedLicense(repo, input) {
  const normalizedKey = String(input?.licenseKey || '').trim().toUpperCase();
  return withLicenseLock(normalizedKey || '__invalid__', () =>
    activateManagedLicenseInternal(repo, input)
  );
}

async function activateManagedLicenseInternal(repo, {
  privateKeyPem,
  licenseKey,
  machineHash,
  deviceName = 'Desktop',
  platform = 'unknown',
  now = new Date()
}) {
  const normalizedKey = String(licenseKey || '').trim().toUpperCase();
  const normalizedMachine = String(machineHash || '').trim();
  if (!normalizedKey || !normalizedMachine) {
    return { ok: false, statusCode: 400, error: 'license_key and machine_hash are required.' };
  }

  const license = await repo.findLicenseByKey(normalizedKey);
  if (!license) {
    return { ok: false, statusCode: 404, error: 'Invalid license key.' };
  }

  if (license.status === 'SUSPENDED') {
    return { ok: false, statusCode: 403, error: 'This license has been suspended by admin.' };
  }
  if (license.status === 'REVOKED') {
    return { ok: false, statusCode: 403, error: 'This license has been revoked.' };
  }

  const nowIso = now.toISOString();
  if (license.expires_at && now.getTime() > Date.parse(license.expires_at)) {
    await repo.updateLicense(license.license_id, { status: 'EXPIRED' });
    return { ok: false, statusCode: 403, error: `License expired on ${license.expires_at}.` };
  }

  const existingActivation = await repo.findActivation(license.license_id, normalizedMachine);
  const activeCount = await repo.countActiveActivations(license.license_id);

  if (!existingActivation || existingActivation.status !== 'ACTIVE') {
    if (activeCount >= license.max_devices) {
      return {
        ok: false,
        statusCode: 403,
        error: `Maximum device limit (${license.max_devices}) reached for this license.`
      };
    }
  }

  const activatedAt = license.activated_at || nowIso;
  const expiresAt =
    license.expires_at ||
    new Date(now.getTime() + license.plan_days * 24 * 60 * 60 * 1000).toISOString();

  await repo.upsertActivation({
    activation_id: existingActivation?.activation_id || `ACT-${crypto.randomUUID()}`,
    license_id: license.license_id,
    license_key: license.license_key,
    machine_hash: normalizedMachine,
    device_name: String(deviceName || 'Desktop').slice(0, 80),
    platform: String(platform || 'unknown').slice(0, 32),
    activated_at: existingActivation?.activated_at || nowIso,
    last_seen_at: nowIso,
    status: 'ACTIVE'
  });

  const newActiveCount = await repo.countActiveActivations(license.license_id);
  const updated = await repo.updateLicense(license.license_id, {
    activated_at: activatedAt,
    expires_at: expiresAt,
    status: 'ACTIVE',
    active_device_count: newActiveCount
  });

  const payload = {
    key: updated.license_key,
    license_id: updated.license_id,
    plan_days: updated.plan_days,
    machine_hash: normalizedMachine,
    issued_at: activatedAt,
    expires_at: expiresAt
  };
  const token = signEd25519Payload(payload, privateKeyPem);

  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: updated.license_id,
    license_key: updated.license_key,
    action: existingActivation ? 'REACTIVATED' : 'ACTIVATED',
    actor_type: 'CLIENT',
    actor_id: normalizedMachine,
    machine_hash: normalizedMachine,
    details: `Activated on ${deviceName} (${platform})`,
    created_at: nowIso
  });

  return { ok: true, statusCode: 200, token, payload, license: updated };
}

export async function validateManagedLicense(repo, {
  privateKeyPem,
  token,
  machineHash,
  now = new Date()
}) {
  const payload = verifyEd25519Token(token, privateKeyPem);
  if (!payload || !payload.key || !payload.machine_hash) {
    return { ok: false, statusCode: 401, status: 'INVALID', error: 'Invalid license token.' };
  }

  const normalizedMachine = String(machineHash || '').trim();
  if (!normalizedMachine || payload.machine_hash !== normalizedMachine) {
    return {
      ok: false,
      statusCode: 403,
      status: 'MACHINE_MISMATCH',
      error: 'Machine hash mismatch.'
    };
  }

  const license = await repo.findLicenseByKey(payload.key);
  if (!license) {
    return { ok: false, statusCode: 404, status: 'INVALID', error: 'License record not found.' };
  }
  if (license.status === 'SUSPENDED' || license.status === 'REVOKED') {
    return {
      ok: false,
      statusCode: 403,
      status: license.status,
      error: `License is ${license.status.toLowerCase()}.`
    };
  }
  if (license.expires_at && now.getTime() > Date.parse(license.expires_at)) {
    await repo.updateLicense(license.license_id, { status: 'EXPIRED' });
    return { ok: false, statusCode: 403, status: 'EXPIRED', error: 'License has expired.' };
  }

  const activation = await repo.findActivation(license.license_id, normalizedMachine);
  if (!activation || activation.status !== 'ACTIVE') {
    return {
      ok: false,
      statusCode: 403,
      status: 'DEACTIVATED',
      error: 'This device has been deactivated.'
    };
  }

  const nowIso = now.toISOString();
  await repo.upsertActivation({ ...activation, last_seen_at: nowIso });

  // Refresh token if expiry was extended by admin
  const freshPayload = {
    key: license.license_key,
    license_id: license.license_id,
    plan_days: license.plan_days,
    machine_hash: normalizedMachine,
    issued_at: license.activated_at || payload.issued_at,
    expires_at: license.expires_at || payload.expires_at
  };
  const freshToken = signEd25519Payload(freshPayload, privateKeyPem);

  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: license.license_id,
    license_key: license.license_key,
    action: 'VALIDATED',
    actor_type: 'CLIENT',
    actor_id: normalizedMachine,
    machine_hash: normalizedMachine,
    details: 'Online license check passed',
    created_at: nowIso
  });

  return {
    ok: true,
    statusCode: 200,
    status: 'ACTIVE',
    token: freshToken,
    payload: freshPayload,
    license
  };
}

export async function updateLicenseStatus(repo, { licenseId, status, actorId = 'admin', reason = '' }) {
  const allowed = ['ACTIVE', 'SUSPENDED', 'REVOKED'];
  if (!allowed.includes(status)) {
    return { ok: false, statusCode: 400, error: `Invalid status. Allowed: ${allowed.join(', ')}` };
  }
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };

  let nextStatus = status;
  let action = status === 'SUSPENDED' ? 'SUSPENDED' : status === 'REVOKED' ? 'REVOKED' : 'REACTIVATED';

  if (status === 'ACTIVE') {
    if (existing.expires_at && Date.parse(existing.expires_at) <= Date.now()) {
      return {
        ok: false,
        statusCode: 409,
        error: 'License is expired. Renew or extend its expiry date instead of reactivating.'
      };
    }
    if (!existing.activated_at && existing.activation_policy === 'ON_FIRST_ACTIVATION') {
      nextStatus = 'GENERATED';
    }
  }

  const updated = await repo.updateLicense(licenseId, { status: nextStatus });
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action,
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details: reason || `Status changed from ${existing.status} to ${nextStatus}`,
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, license: updated };
}

export async function renewLicense(repo, { licenseId, planDays, actorId = 'admin', reason = '' }) {
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };
  if (existing.status === 'REVOKED') {
    return { ok: false, statusCode: 409, error: 'Cannot renew a revoked license. Reactivate it first.' };
  }

  const targetDays = Number(planDays ?? existing.plan_days);
  if (!ALLOWED_PLANS.includes(targetDays)) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid plan_days "${planDays}". Allowed: ${ALLOWED_PLANS.join(', ')}`
    };
  }

  const planLabel = PLAN_LABELS[targetDays] || `${targetDays} Days`;
  const patch = {
    plan_days: targetDays,
    plan_label: planLabel
  };

  if (existing.expires_at || existing.activated_at || existing.activation_policy === 'FIXED_START_DATE') {
    const baseMs = existing.expires_at ? Math.max(Date.now(), Date.parse(existing.expires_at)) : Date.now();
    patch.expires_at = new Date(baseMs + targetDays * 24 * 60 * 60 * 1000).toISOString();
    patch.status = 'ACTIVE';
  }

  const updated = await repo.updateLicense(licenseId, patch);
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'RENEWED',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details:
      `Renewed on plan ${planLabel} (${existing.expires_at || 'unactivated'} -> ${updated.expires_at || 'on first activation'})` +
      (reason ? ` — ${reason}` : ''),
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, license: updated };
}

export async function extendLicenseExpiry(
  repo,
  { licenseId, extraDays, newExpiresAt = null, actorId = 'admin', reason = '' }
) {
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };
  if (existing.status === 'REVOKED') {
    return { ok: false, statusCode: 409, error: 'Cannot extend a revoked license. Reactivate it first.' };
  }

  let targetExpiresIso = null;
  let detailMsg = '';

  if (newExpiresAt) {
    const parsed = Date.parse(String(newExpiresAt));
    if (!Number.isFinite(parsed) || parsed <= Date.now()) {
      return { ok: false, statusCode: 400, error: 'new_expires_at must be a valid future date.' };
    }
    targetExpiresIso = new Date(parsed).toISOString();
    detailMsg = `Extended expiry date (${existing.expires_at || 'unactivated'} -> ${targetExpiresIso})`;
  } else {
    const days = Math.floor(Number(extraDays));
    if (!Number.isFinite(days) || days <= 0) {
      return { ok: false, statusCode: 400, error: 'extra_days must be a positive integer.' };
    }
    if (!existing.expires_at && !existing.activated_at && existing.activation_policy === 'ON_FIRST_ACTIVATION') {
      return {
        ok: false,
        statusCode: 400,
        error: 'License has not been activated yet. Provide an explicit new_expires_at date or activate it first.'
      };
    }
    const baseMs = existing.expires_at ? Math.max(Date.now(), Date.parse(existing.expires_at)) : Date.now();
    targetExpiresIso = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
    detailMsg = `Extended expiry by ${days} day(s) (${existing.expires_at || 'none'} -> ${targetExpiresIso})`;
  }

  const nextStatus = existing.status === 'EXPIRED' ? 'ACTIVE' : existing.status;
  const updated = await repo.updateLicense(licenseId, {
    expires_at: targetExpiresIso,
    status: nextStatus
  });
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'EXTENDED',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details: detailMsg + (reason ? ` — ${reason}` : ''),
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, license: updated };
}

export async function changeDeviceLimit(repo, { licenseId, maxDevices, actorId = 'admin', reason = '' }) {
  const limit = Math.floor(Number(maxDevices));
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) {
    return { ok: false, statusCode: 400, error: 'max_devices must be an integer between 1 and 100.' };
  }
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };

  const updated = await repo.updateLicense(licenseId, { max_devices: limit });
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'DEVICE_LIMIT_CHANGED',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details:
      `Changed max device limit from ${existing.max_devices} to ${limit}` +
      (reason ? ` — ${reason}` : ''),
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, license: updated };
}

export async function deactivateDevice(repo, { licenseId, machineHash, actorId = 'admin' }) {
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };
  const act = await repo.findActivation(licenseId, machineHash);
  if (!act) return { ok: false, statusCode: 404, error: 'Device activation not found.' };

  await repo.upsertActivation({ ...act, status: 'DEACTIVATED' });
  const activeCount = await repo.countActiveActivations(licenseId);
  const updated = await repo.updateLicense(licenseId, { active_device_count: activeCount });

  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'DEVICE_DEACTIVATED',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: machineHash,
    details: `Deactivated device ${act.device_name}`,
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, license: updated };
}

export async function resetLicenseDevices(repo, { licenseId, machineHash = null, actorId = 'admin' }) {
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };

  if (machineHash) {
    return deactivateDevice(repo, { licenseId, machineHash, actorId });
  }

  const activations = await repo.listActivationsForLicense(licenseId);
  let resetCount = 0;
  for (const act of activations) {
    if (act.status === 'ACTIVE') {
      await repo.upsertActivation({ ...act, status: 'DEACTIVATED' });
      resetCount += 1;
    }
  }
  const updated = await repo.updateLicense(licenseId, { active_device_count: 0 });
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'DEVICES_RESET',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details: `Reset ${resetCount} active device(s)`,
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, reset_count: resetCount, license: updated };
}

export async function deactivateClientDevice(repo, { privateKeyPem, token, machineHash }) {
  const payload = verifyEd25519Token(token, privateKeyPem);
  if (!payload || !payload.key || !payload.machine_hash) {
    return { ok: false, statusCode: 401, error: 'Invalid license token.' };
  }
  const normalizedMachine = String(machineHash || '').trim();
  if (!normalizedMachine || payload.machine_hash !== normalizedMachine) {
    return { ok: false, statusCode: 403, error: 'Machine hash mismatch.' };
  }
  const license = await repo.findLicenseByKey(payload.key);
  if (!license) return { ok: false, statusCode: 404, error: 'License not found.' };
  return deactivateDevice(repo, {
    licenseId: license.license_id,
    machineHash: normalizedMachine,
    actorId: `client:${normalizedMachine}`
  });
}

export async function deleteManagedLicense(repo, { licenseId, actorId = 'admin' }) {
  const existing = await repo.findLicenseById(licenseId);
  if (!existing) return { ok: false, statusCode: 404, error: 'License not found.' };

  await repo.deleteLicense(licenseId);
  await repo.insertAuditLog({
    log_id: `LOG-${crypto.randomUUID()}`,
    license_id: licenseId,
    license_key: existing.license_key,
    action: 'DELETED',
    actor_type: 'ADMIN',
    actor_id: actorId,
    machine_hash: null,
    details: `Explicitly deleted license for ${existing.customer_name}`,
    created_at: new Date().toISOString()
  });
  return { ok: true, statusCode: 200, deleted_id: licenseId };
}

export async function getLicenseDashboardStats(repo, now = new Date()) {
  const all = await repo.listLicenses({});
  const nowMs = now.getTime();
  const stats = {
    total_generated: all.length,
    active: 0,
    registered: 0,
    expired: 0,
    suspended: 0,
    revoked: 0,
    total_activated_devices: 0
  };

  for (const lic of all) {
    stats.total_activated_devices += Number(lic.active_device_count || 0);
    const isExpiredByDate = lic.expires_at && nowMs > Date.parse(lic.expires_at);
    if (lic.status === 'REVOKED') {
      stats.revoked += 1;
    } else if (lic.status === 'SUSPENDED') {
      stats.suspended += 1;
    } else if (lic.status === 'EXPIRED' || (lic.status === 'ACTIVE' && isExpiredByDate)) {
      stats.expired += 1;
    } else if (lic.status === 'ACTIVE') {
      stats.active += 1;
    } else if (lic.status === 'GENERATED' || lic.status === 'UNACTIVATED') {
      stats.registered += 1;
    }
  }
  return stats;
}
