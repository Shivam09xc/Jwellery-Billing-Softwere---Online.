import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const RECOVERY_KEY_WARNING =
  'Loss of your Recovery Key will make encrypted cloud backups permanently unrecoverable. Store a copy of your Recovery Key in a safe place offline.';

const MAGIC_HEADER = Buffer.from('JWLENC1', 'ascii');
const ARCHIVE_MAGIC = Buffer.from('JWLARC1', 'ascii');

export interface BackupManifestFile {
  archive_path: string;
  original_type: 'database' | 'settings' | 'purchase_invoice' | 'shared_pdf';
  size_bytes: number;
  sha256: string;
}

export interface BackupManifest {
  backup_id: string;
  account_id: string;
  timestamp: string;
  app_version: string;
  schema_version: number;
  files: BackupManifestFile[];
}

export interface ArchiveEntry {
  archive_path: string;
  original_type: BackupManifestFile['original_type'];
  data: Buffer;
}

export interface EncryptedBackupHeader {
  version: 1;
  alg: 'aes-256-gcm';
  kdf: 'scrypt';
  salt_b64: string;
  iv_b64: string;
  tag_b64: string;
  aad: {
    backup_id: string;
    account_id: string;
    timestamp: string;
    app_version: string;
    schema_version: number;
  };
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Generate a human-readable 256-bit Recovery Key (e.g. JWL-REC-XXXX-...).
 */
export function generateRecoveryKey(): string {
  const raw = crypto.randomBytes(16).toString('hex').toUpperCase();
  const groups = raw.match(/.{1,4}/g) ?? [];
  return `JWL-REC-${groups.join('-')}`;
}

export function normalizeRecoveryKey(recoveryKey: string): string {
  const trimmed = String(recoveryKey || '').trim();
  if (!trimmed) {
    throw new Error('Recovery key is required.');
  }
  return trimmed;
}

function deriveKeyFromRecoverySecret(secret: string, salt: Buffer): Buffer {
  return crypto.scryptSync(normalizeRecoveryKey(secret), salt, 32, {
    N: 16384,
    r: 8,
    p: 1
  });
}

/**
 * Pack manifest + files into a length-prefixed binary archive and gzip-compress it.
 */
export function packAndCompressBackup(params: {
  backupId: string;
  accountId: string;
  timestamp: string;
  appVersion: string;
  schemaVersion: number;
  entries: ArchiveEntry[];
}): { compressed: Buffer; manifest: BackupManifest } {
  const manifestFiles: BackupManifestFile[] = params.entries.map((entry) => ({
    archive_path: entry.archive_path,
    original_type: entry.original_type,
    size_bytes: entry.data.length,
    sha256: sha256Buffer(entry.data)
  }));

  const manifest: BackupManifest = {
    backup_id: params.backupId,
    account_id: params.accountId,
    timestamp: params.timestamp,
    app_version: params.appVersion,
    schema_version: params.schemaVersion,
    files: manifestFiles
  };

  const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
  const manifestLen = Buffer.alloc(4);
  manifestLen.writeUInt32BE(manifestBuf.length, 0);

  const chunks: Buffer[] = [ARCHIVE_MAGIC, manifestLen, manifestBuf];

  for (const entry of params.entries) {
    const pathBuf = Buffer.from(entry.archive_path, 'utf8');
    const pathLen = Buffer.alloc(2);
    pathLen.writeUInt16BE(pathBuf.length, 0);

    const dataLen = Buffer.alloc(4);
    dataLen.writeUInt32BE(entry.data.length, 0);

    chunks.push(pathLen, pathBuf, dataLen, entry.data);
  }

  const rawArchive = Buffer.concat(chunks);
  const compressed = zlib.gzipSync(rawArchive, { level: 9 });
  return { compressed, manifest };
}

/**
 * Gunzip and unpack a backup archive, verifying every file's SHA-256 checksum against the manifest.
 */
export function decompressAndUnpackBackup(compressed: Buffer): {
  manifest: BackupManifest;
  files: Map<string, Buffer>;
} {
  const raw = zlib.gunzipSync(compressed);
  if (raw.length < ARCHIVE_MAGIC.length + 4 || !raw.subarray(0, ARCHIVE_MAGIC.length).equals(ARCHIVE_MAGIC)) {
    throw new Error('Invalid backup archive header.');
  }

  let offset = ARCHIVE_MAGIC.length;
  const manifestLen = raw.readUInt32BE(offset);
  offset += 4;

  const manifest = JSON.parse(raw.subarray(offset, offset + manifestLen).toString('utf8')) as BackupManifest;
  offset += manifestLen;

  const files = new Map<string, Buffer>();
  while (offset < raw.length) {
    const pathLen = raw.readUInt16BE(offset);
    offset += 2;
    const archivePath = raw.subarray(offset, offset + pathLen).toString('utf8');
    offset += pathLen;

    const dataLen = raw.readUInt32BE(offset);
    offset += 4;
    const data = raw.subarray(offset, offset + dataLen);
    offset += dataLen;

    files.set(archivePath, data);
  }

  // Verify every file declared in the manifest matches its SHA-256 checksum and byte length
  for (const mf of manifest.files) {
    const fileBuf = files.get(mf.archive_path);
    if (!fileBuf) {
      throw new Error(`Corrupted backup: missing file "${mf.archive_path}".`);
    }
    if (fileBuf.length !== mf.size_bytes) {
      throw new Error(`Corrupted backup: size mismatch for "${mf.archive_path}".`);
    }
    if (sha256Buffer(fileBuf) !== mf.sha256) {
      throw new Error(`Corrupted backup: checksum mismatch for "${mf.archive_path}".`);
    }
  }

  return { manifest, files };
}

/**
 * Encrypt a compressed backup buffer with AES-256-GCM and bind manifest metadata via AAD.
 */
export function encryptBackupPayload(params: {
  compressedPayload: Buffer;
  manifest: BackupManifest;
  recoveryKey: string;
}): Buffer {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKeyFromRecoverySecret(params.recoveryKey, salt);

  const aadObj = {
    backup_id: params.manifest.backup_id,
    account_id: params.manifest.account_id,
    timestamp: params.manifest.timestamp,
    app_version: params.manifest.app_version,
    schema_version: params.manifest.schema_version
  };
  const aadBuf = Buffer.from(JSON.stringify(aadObj), 'utf8');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aadBuf);
  const ciphertext = Buffer.concat([cipher.update(params.compressedPayload), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header: EncryptedBackupHeader = {
    version: 1,
    alg: 'aes-256-gcm',
    kdf: 'scrypt',
    salt_b64: salt.toString('base64'),
    iv_b64: iv.toString('base64'),
    tag_b64: tag.toString('base64'),
    aad: aadObj
  };

  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const headerLen = Buffer.alloc(4);
  headerLen.writeUInt32BE(headerBuf.length, 0);

  return Buffer.concat([MAGIC_HEADER, headerLen, headerBuf, ciphertext]);
}

/**
 * Decrypt an AES-256-GCM backup envelope using the Recovery Key.
 */
export function decryptBackupPayload(encrypted: Buffer, recoveryKey: string): {
  compressedPayload: Buffer;
  header: EncryptedBackupHeader;
} {
  if (
    encrypted.length < MAGIC_HEADER.length + 4 ||
    !encrypted.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)
  ) {
    throw new Error('Invalid encrypted backup file format.');
  }

  let offset = MAGIC_HEADER.length;
  const headerLen = encrypted.readUInt32BE(offset);
  offset += 4;

  const header = JSON.parse(encrypted.subarray(offset, offset + headerLen).toString('utf8')) as EncryptedBackupHeader;
  offset += headerLen;

  if (header.version !== 1 || header.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted backup version or cipher.');
  }

  const salt = Buffer.from(header.salt_b64, 'base64');
  const iv = Buffer.from(header.iv_b64, 'base64');
  const tag = Buffer.from(header.tag_b64, 'base64');
  const key = deriveKeyFromRecoverySecret(recoveryKey, salt);
  const ciphertext = encrypted.subarray(offset);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(JSON.stringify(header.aad), 'utf8'));
  decipher.setAuthTag(tag);

  try {
    const compressedPayload = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { compressedPayload, header };
  } catch {
    throw new Error('Decryption failed: invalid recovery key or corrupted backup.');
  }
}

export function validateBackupOwnershipAndCompatibility(params: {
  manifest: BackupManifest;
  expectedAccountId: string;
  currentSchemaVersion: number;
}): { needsMigration: boolean; fromSchema: number; toSchema: number } {
  const { manifest, expectedAccountId, currentSchemaVersion } = params;

  if (!expectedAccountId || expectedAccountId === 'UNLICENSED') {
    throw new Error('Active license is required to verify backup ownership.');
  }
  if (manifest.account_id !== expectedAccountId) {
    throw new Error(
      `Ownership mismatch: backup belongs to account "${manifest.account_id}", not "${expectedAccountId}".`
    );
  }
  if (manifest.schema_version > currentSchemaVersion) {
    throw new Error(
      `Incompatible backup: backup schema v${manifest.schema_version} is newer than this app supports (v${currentSchemaVersion}). Please update the app first.`
    );
  }

  return {
    needsMigration: manifest.schema_version < currentSchemaVersion,
    fromSchema: manifest.schema_version,
    toSchema: currentSchemaVersion
  };
}
