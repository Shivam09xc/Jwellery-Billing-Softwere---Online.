import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_PLANS = [1, 7, 30, 180, 365];

export function normalizePrivateKeyPem(raw) {
  let pem = String(raw || '').trim();
  if (
    (pem.startsWith('"') && pem.endsWith('"')) ||
    (pem.startsWith("'") && pem.endsWith("'"))
  ) {
    pem = pem.slice(1, -1).trim();
  }
  pem = pem.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');

  const match = pem.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/);
  if (match) {
    const label = match[1];
    const body = match[2].replace(/\s+/g, '');
    const lines = body.match(/.{1,64}/g) || [];
    return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
  }
  return pem;
}

export function loadPrivateKey(keysDir) {
  const envKey = process.env.LICENSE_PRIVATE_KEY_PEM
    ? normalizePrivateKeyPem(process.env.LICENSE_PRIVATE_KEY_PEM)
    : '';
  if (envKey) {
    crypto.createPrivateKey(envKey);
    return envKey;
  }
  const keyPath = path.join(keysDir, 'ed25519-private.pem');
  return fs.readFileSync(keyPath, 'utf8');
}

function readDb(dbFile) {
  if (!fs.existsSync(dbFile)) {
    return { keys: {} };
  }
  return JSON.parse(fs.readFileSync(dbFile, 'utf8'));
}

function writeDb(dbFile, data) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(dbFile, JSON.stringify(data, null, 2), 'utf8');
}

export function generateLicenseKey(dbFile, planDays) {
  if (!ALLOWED_PLANS.includes(planDays)) {
    throw new Error(`Invalid planDays "${planDays}". Allowed: ${ALLOWED_PLANS.join(', ')}`);
  }
  const randomPart = crypto.randomBytes(8).toString('hex').toUpperCase();
  const key = `JWL-${planDays}D-${randomPart.slice(0, 4)}-${randomPart.slice(4, 8)}-${randomPart.slice(8, 12)}`;
  const db = readDb(dbFile);
  db.keys[key] = {
    key,
    plan_days: planDays,
    bound_machine_hash: null,
    issued_at: null,
    expires_at: null,
    created_at: new Date().toISOString()
  };
  writeDb(dbFile, db);
  return db.keys[key];
}

export function activateLicenseKey({ dbFile, privateKeyPem, licenseKey, machineHash, now = new Date() }) {
  const normalizedKey = String(licenseKey || '').trim().toUpperCase();
  const normalizedMachine = String(machineHash || '').trim();
  if (!normalizedKey || !normalizedMachine) {
    return { ok: false, statusCode: 400, error: 'license_key and machine_hash are required.' };
  }

  const db = readDb(dbFile);
  const record = db.keys[normalizedKey];
  if (!record) {
    return { ok: false, statusCode: 404, error: 'Invalid license key.' };
  }

  if (record.bound_machine_hash && record.bound_machine_hash !== normalizedMachine) {
    return {
      ok: false,
      statusCode: 403,
      error: 'This license key is already activated on another machine.'
    };
  }

  if (!record.bound_machine_hash) {
    const issuedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + record.plan_days * 24 * 60 * 60 * 1000).toISOString();
    record.bound_machine_hash = normalizedMachine;
    record.issued_at = issuedAt;
    record.expires_at = expiresAt;
    writeDb(dbFile, db);
  }

  const payload = {
    key: record.key,
    plan_days: record.plan_days,
    machine_hash: record.bound_machine_hash,
    issued_at: record.issued_at,
    expires_at: record.expires_at
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem);
  const token = `${payloadB64}.${sig.toString('base64url')}`;

  return { ok: true, statusCode: 200, token, payload };
}
