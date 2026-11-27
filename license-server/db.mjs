import fs from 'node:fs';
import path from 'node:path';
import { MongoClient } from 'mongodb';

export const COLLECTIONS = {
  LICENSES: 'licenses',
  CUSTOMERS: 'customers',
  ACTIVATIONS: 'activations',
  ADMIN_USERS: 'admin_users',
  AUDIT_LOGS: 'license_audit_logs',
  CLOUD_BACKUPS: 'cloud_backups',
  MIGRATIONS: 'schema_migrations'
};

export const MONGO_MIGRATIONS = [
  {
    version: 1,
    name: '001_initial_license_collections_and_indexes',
    up: async (db) => {
      for (const name of Object.values(COLLECTIONS)) {
        const existing = await db.listCollections({ name }).toArray();
        if (existing.length === 0) {
          await db.createCollection(name);
        }
      }

      await db.collection(COLLECTIONS.LICENSES).createIndexes([
        { key: { license_id: 1 }, unique: true, name: 'uniq_license_id' },
        { key: { license_key: 1 }, unique: true, name: 'uniq_license_key' },
        { key: { customer_id: 1 }, name: 'idx_license_customer' },
        { key: { status: 1 }, name: 'idx_license_status' },
        { key: { expires_at: 1 }, name: 'idx_license_expires' }
      ]);

      await db.collection(COLLECTIONS.CUSTOMERS).createIndexes([
        { key: { customer_id: 1 }, unique: true, name: 'uniq_customer_id' },
        { key: { mobile: 1 }, name: 'idx_customer_mobile' }
      ]);

      await db.collection(COLLECTIONS.ACTIVATIONS).createIndexes([
        { key: { activation_id: 1 }, unique: true, name: 'uniq_activation_id' },
        { key: { license_id: 1, machine_hash: 1 }, unique: true, name: 'uniq_license_machine' },
        { key: { license_key: 1, status: 1 }, name: 'idx_activation_key_status' }
      ]);

      await db.collection(COLLECTIONS.ADMIN_USERS).createIndexes([
        { key: { admin_id: 1 }, unique: true, name: 'uniq_admin_id' },
        { key: { username: 1 }, unique: true, name: 'uniq_admin_username' }
      ]);

      await db.collection(COLLECTIONS.AUDIT_LOGS).createIndexes([
        { key: { log_id: 1 }, unique: true, name: 'uniq_log_id' },
        { key: { license_id: 1, created_at: -1 }, name: 'idx_audit_license_time' },
        { key: { created_at: -1 }, name: 'idx_audit_time' }
      ]);
    }
  },
  {
    version: 2,
    name: '002_cloud_backups_collection_and_indexes',
    up: async (db) => {
      const existing = await db.listCollections({ name: COLLECTIONS.CLOUD_BACKUPS }).toArray();
      if (existing.length === 0) {
        await db.createCollection(COLLECTIONS.CLOUD_BACKUPS);
      }
      await db.collection(COLLECTIONS.CLOUD_BACKUPS).createIndexes([
        { key: { id: 1 }, unique: true, name: 'uniq_cloud_backup_id' },
        {
          key: { customerKey: 1, status: 1, createdAt: -1 },
          name: 'idx_cloud_backup_customer_status_time'
        },
        { key: { customerKey: 1, sha256: 1 }, name: 'idx_cloud_backup_customer_sha' }
      ]);
    }
  }
];

export async function runMongoMigrations(db) {
  const migCol = db.collection(COLLECTIONS.MIGRATIONS);
  const applied = new Set(
    (await migCol.find({}).toArray()).map((doc) => Number(doc.version))
  );

  for (const mig of MONGO_MIGRATIONS) {
    if (!applied.has(mig.version)) {
      await mig.up(db);
      await migCol.insertOne({
        version: mig.version,
        name: mig.name,
        applied_at: new Date().toISOString()
      });
    }
  }
}

export class MongoLicenseRepo {
  constructor(client, db) {
    this.kind = 'mongodb';
    this.client = client;
    this.db = db;
  }

  async close() {
    await this.client.close();
  }

  async upsertCustomer(customer) {
    await this.db.collection(COLLECTIONS.CUSTOMERS).updateOne(
      { customer_id: customer.customer_id },
      { $set: customer },
      { upsert: true }
    );
    return customer;
  }

  async findCustomerByMobile(mobile) {
    if (!mobile) return null;
    return this.db.collection(COLLECTIONS.CUSTOMERS).findOne({ mobile });
  }

  async insertLicense(doc) {
    await this.db.collection(COLLECTIONS.LICENSES).insertOne(doc);
    return doc;
  }

  async findLicenseByKey(licenseKey) {
    return this.db.collection(COLLECTIONS.LICENSES).findOne({ license_key: licenseKey });
  }

  async findLicenseById(licenseId) {
    return this.db.collection(COLLECTIONS.LICENSES).findOne({ license_id: licenseId });
  }

  async updateLicense(licenseId, patch) {
    await this.db
      .collection(COLLECTIONS.LICENSES)
      .updateOne({ license_id: licenseId }, { $set: patch });
    return this.findLicenseById(licenseId);
  }

  async deleteLicense(licenseId) {
    const res = await this.db.collection(COLLECTIONS.LICENSES).deleteOne({ license_id: licenseId });
    await this.db.collection(COLLECTIONS.ACTIVATIONS).deleteMany({ license_id: licenseId });
    return res.deletedCount > 0;
  }

  async listLicenses(filters = {}) {
    const query = {};
    if (filters.status) query.status = filters.status;
    if (filters.plan_days) query.plan_days = Number(filters.plan_days);
    if (filters.search) {
      const rx = new RegExp(String(filters.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [
        { license_key: rx },
        { customer_name: rx },
        { customer_mobile: rx },
        { customer_email: rx }
      ];
    }
    return this.db.collection(COLLECTIONS.LICENSES).find(query).sort({ created_at: -1 }).toArray();
  }

  async findActivation(licenseId, machineHash) {
    return this.db
      .collection(COLLECTIONS.ACTIVATIONS)
      .findOne({ license_id: licenseId, machine_hash: machineHash });
  }

  async listActivationsForLicense(licenseId) {
    return this.db
      .collection(COLLECTIONS.ACTIVATIONS)
      .find({ license_id: licenseId })
      .sort({ activated_at: -1 })
      .toArray();
  }

  async upsertActivation(doc) {
    await this.db.collection(COLLECTIONS.ACTIVATIONS).updateOne(
      { license_id: doc.license_id, machine_hash: doc.machine_hash },
      { $set: doc },
      { upsert: true }
    );
    return doc;
  }

  async countActiveActivations(licenseId) {
    return this.db
      .collection(COLLECTIONS.ACTIVATIONS)
      .countDocuments({ license_id: licenseId, status: 'ACTIVE' });
  }

  async countAdminUsers() {
    return this.db.collection(COLLECTIONS.ADMIN_USERS).countDocuments({});
  }

  async insertAdminUser(doc) {
    await this.db.collection(COLLECTIONS.ADMIN_USERS).insertOne(doc);
    return doc;
  }

  async findAdminByUsername(username) {
    return this.db.collection(COLLECTIONS.ADMIN_USERS).findOne({ username });
  }

  async insertAuditLog(doc) {
    await this.db.collection(COLLECTIONS.AUDIT_LOGS).insertOne(doc);
    return doc;
  }

  async listAuditLogs(filters = {}) {
    const query = {};
    if (filters.license_id) query.license_id = filters.license_id;
    const limit = Math.min(200, Math.max(1, Number(filters.limit || 100)));
    return this.db
      .collection(COLLECTIONS.AUDIT_LOGS)
      .find(query)
      .sort({ created_at: -1 })
      .limit(limit)
      .toArray();
  }

  async insertBackupRecord(doc) {
    await this.db.collection(COLLECTIONS.CLOUD_BACKUPS).insertOne(doc);
    return doc;
  }

  async findBackupById(backupId) {
    return this.db.collection(COLLECTIONS.CLOUD_BACKUPS).findOne({ id: backupId });
  }

  async findUploadedBackupBySha(customerKey, sha256) {
    return this.db
      .collection(COLLECTIONS.CLOUD_BACKUPS)
      .findOne({ customerKey, status: 'uploaded', sha256 });
  }

  async listCustomerUploadedBackups(customerKey) {
    return this.db
      .collection(COLLECTIONS.CLOUD_BACKUPS)
      .find({ customerKey, status: 'uploaded' })
      .sort({ createdAt: -1 })
      .toArray();
  }

  async updateBackupRecord(backupId, patch) {
    await this.db
      .collection(COLLECTIONS.CLOUD_BACKUPS)
      .updateOne({ id: backupId }, { $set: patch });
    return this.findBackupById(backupId);
  }

  async deleteBackupRecord(backupId) {
    const res = await this.db.collection(COLLECTIONS.CLOUD_BACKUPS).deleteOne({ id: backupId });
    return res.deletedCount > 0;
  }
}

/**
 * Local JSON-backed repository mirroring the exact 5 MongoDB collections and unique constraints.
 * Used automatically when MONGODB_URI is not configured or in offline unit tests.
 */
export class JsonLicenseRepo {
  constructor(filePath, legacyJsonFile = null) {
    this.kind = 'json-fallback';
    this.filePath = filePath;
    this.legacyJsonFile = legacyJsonFile;
    this._ensureInit();
  }

  _read() {
    if (!fs.existsSync(this.filePath)) {
      return {
        licenses: [],
        customers: [],
        activations: [],
        admin_users: [],
        license_audit_logs: []
      };
    }
    return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
  }

  _write(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  _ensureInit() {
    if (!fs.existsSync(this.filePath)) {
      const initData = {
        licenses: [],
        customers: [],
        activations: [],
        admin_users: [],
        license_audit_logs: []
      };
      if (this.legacyJsonFile && fs.existsSync(this.legacyJsonFile)) {
        try {
          const legacy = JSON.parse(fs.readFileSync(this.legacyJsonFile, 'utf8'));
          for (const rec of Object.values(legacy.keys || {})) {
            initData.licenses.push({
              license_id: `LIC-LEGACY-${rec.key}`,
              license_key: rec.key,
              customer_id: 'CUST-LEGACY',
              customer_name: 'Legacy Customer',
              customer_mobile: '',
              customer_email: '',
              plan_days: rec.plan_days,
              plan_label: `${rec.plan_days}d`,
              created_at: rec.created_at || new Date().toISOString(),
              activated_at: rec.issued_at || null,
              expires_at: rec.expires_at || null,
              status: rec.bound_machine_hash ? 'ACTIVE' : 'UNACTIVATED',
              max_devices: 1,
              active_device_count: rec.bound_machine_hash ? 1 : 0
            });
            if (rec.bound_machine_hash) {
              initData.activations.push({
                activation_id: `ACT-LEGACY-${rec.key}`,
                license_id: `LIC-LEGACY-${rec.key}`,
                license_key: rec.key,
                machine_hash: rec.bound_machine_hash,
                device_name: 'Legacy Device',
                platform: 'unknown',
                activated_at: rec.issued_at || new Date().toISOString(),
                last_seen_at: rec.issued_at || new Date().toISOString(),
                status: 'ACTIVE'
              });
            }
          }
        } catch {
          // Ignore malformed legacy file
        }
      }
      this._write(initData);
    }
  }

  async close() {}

  async upsertCustomer(customer) {
    const db = this._read();
    const idx = db.customers.findIndex((c) => c.customer_id === customer.customer_id);
    if (idx >= 0) db.customers[idx] = customer;
    else db.customers.push(customer);
    this._write(db);
    return customer;
  }

  async findCustomerByMobile(mobile) {
    if (!mobile) return null;
    return this._read().customers.find((c) => c.mobile === mobile) || null;
  }

  async insertLicense(doc) {
    const db = this._read();
    if (db.licenses.some((l) => l.license_key === doc.license_key || l.license_id === doc.license_id)) {
      const err = new Error('Duplicate license key');
      err.code = 11000;
      throw err;
    }
    db.licenses.push(doc);
    this._write(db);
    return doc;
  }

  async findLicenseByKey(licenseKey) {
    return this._read().licenses.find((l) => l.license_key === licenseKey) || null;
  }

  async findLicenseById(licenseId) {
    return this._read().licenses.find((l) => l.license_id === licenseId) || null;
  }

  async updateLicense(licenseId, patch) {
    const db = this._read();
    const idx = db.licenses.findIndex((l) => l.license_id === licenseId);
    if (idx < 0) return null;
    db.licenses[idx] = { ...db.licenses[idx], ...patch };
    this._write(db);
    return db.licenses[idx];
  }

  async deleteLicense(licenseId) {
    const db = this._read();
    const before = db.licenses.length;
    db.licenses = db.licenses.filter((l) => l.license_id !== licenseId);
    db.activations = db.activations.filter((a) => a.license_id !== licenseId);
    this._write(db);
    return db.licenses.length < before;
  }

  async listLicenses(filters = {}) {
    let rows = [...this._read().licenses];
    if (filters.status) rows = rows.filter((l) => l.status === filters.status);
    if (filters.plan_days) rows = rows.filter((l) => l.plan_days === Number(filters.plan_days));
    if (filters.search) {
      const q = String(filters.search).toLowerCase();
      rows = rows.filter(
        (l) =>
          l.license_key.toLowerCase().includes(q) ||
          (l.customer_name || '').toLowerCase().includes(q) ||
          (l.customer_mobile || '').toLowerCase().includes(q) ||
          (l.customer_email || '').toLowerCase().includes(q)
      );
    }
    return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async findActivation(licenseId, machineHash) {
    return (
      this._read().activations.find(
        (a) => a.license_id === licenseId && a.machine_hash === machineHash
      ) || null
    );
  }

  async listActivationsForLicense(licenseId) {
    return this._read()
      .activations.filter((a) => a.license_id === licenseId)
      .sort((a, b) => Date.parse(b.activated_at) - Date.parse(a.activated_at));
  }

  async upsertActivation(doc) {
    const db = this._read();
    const idx = db.activations.findIndex(
      (a) => a.license_id === doc.license_id && a.machine_hash === doc.machine_hash
    );
    if (idx >= 0) db.activations[idx] = doc;
    else db.activations.push(doc);
    this._write(db);
    return doc;
  }

  async countActiveActivations(licenseId) {
    return this._read().activations.filter(
      (a) => a.license_id === licenseId && a.status === 'ACTIVE'
    ).length;
  }

  async countAdminUsers() {
    return this._read().admin_users.length;
  }

  async insertAdminUser(doc) {
    const db = this._read();
    if (db.admin_users.some((u) => u.username === doc.username)) {
      const err = new Error('Duplicate admin username');
      err.code = 11000;
      throw err;
    }
    db.admin_users.push(doc);
    this._write(db);
    return doc;
  }

  async findAdminByUsername(username) {
    return this._read().admin_users.find((u) => u.username === username) || null;
  }

  async insertAuditLog(doc) {
    const db = this._read();
    db.license_audit_logs.push(doc);
    this._write(db);
    return doc;
  }

  async listAuditLogs(filters = {}) {
    let rows = [...this._read().license_audit_logs];
    if (filters.license_id) rows = rows.filter((r) => r.license_id === filters.license_id);
    const limit = Math.min(200, Math.max(1, Number(filters.limit || 100)));
    return rows
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, limit);
  }

  async insertBackupRecord(doc) {
    const db = this._read();
    if (!Array.isArray(db.cloud_backups)) db.cloud_backups = [];
    db.cloud_backups.push(doc);
    this._write(db);
    return doc;
  }

  async findBackupById(backupId) {
    const rows = this._read().cloud_backups || [];
    return rows.find((b) => b.id === backupId) || null;
  }

  async findUploadedBackupBySha(customerKey, sha256) {
    const rows = this._read().cloud_backups || [];
    return (
      rows.find(
        (b) => b.customerKey === customerKey && b.status === 'uploaded' && b.sha256 === sha256
      ) || null
    );
  }

  async listCustomerUploadedBackups(customerKey) {
    const rows = this._read().cloud_backups || [];
    return rows
      .filter((b) => b.customerKey === customerKey && b.status === 'uploaded')
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async updateBackupRecord(backupId, patch) {
    const db = this._read();
    if (!Array.isArray(db.cloud_backups)) db.cloud_backups = [];
    const idx = db.cloud_backups.findIndex((b) => b.id === backupId);
    if (idx === -1) return null;
    db.cloud_backups[idx] = { ...db.cloud_backups[idx], ...patch };
    this._write(db);
    return db.cloud_backups[idx];
  }

  async deleteBackupRecord(backupId) {
    const db = this._read();
    if (!Array.isArray(db.cloud_backups)) return false;
    const before = db.cloud_backups.length;
    db.cloud_backups = db.cloud_backups.filter((b) => b.id !== backupId);
    this._write(db);
    return db.cloud_backups.length < before;
  }
}

export async function createLicenseRepository({
  mongoUri = process.env.MONGODB_URI,
  mongoDbName = process.env.MONGODB_DB_NAME || 'bs_jewellers_licensing',
  fallbackFile,
  legacyJsonFile
}) {
  if (mongoUri && String(mongoUri).trim()) {
    const client = new MongoClient(String(mongoUri).trim());
    await client.connect();
    const db = client.db(mongoDbName);
    await runMongoMigrations(db);
    return new MongoLicenseRepo(client, db);
  }
  return new JsonLicenseRepo(fallbackFile, legacyJsonFile);
}
