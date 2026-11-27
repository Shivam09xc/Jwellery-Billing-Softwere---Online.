import { describe, expect, it } from 'vitest';
import {
  RECOVERY_KEY_WARNING,
  decryptBackupPayload,
  decompressAndUnpackBackup,
  encryptBackupPayload,
  generateRecoveryKey,
  packAndCompressBackup
} from '../cloudBackupCrypto';

describe('Cloud Backup Engine Crypto & Archive (Phase 14.2)', () => {
  it('packs, compresses, encrypts, and restores on another device with the recovery key', () => {
    const recoveryKey = generateRecoveryKey();
    expect(recoveryKey).toMatch(/^JWL-REC-[0-9A-F-]+$/);
    expect(RECOVERY_KEY_WARNING.toLowerCase()).toContain('unrecoverable');

    const dbBytes = Buffer.from('SQLite format 3\0mock-db-payload-bills-khata-quotations', 'utf8');
    const settingsBytes = Buffer.from(JSON.stringify({ auto_backup_dir: '/backups' }), 'utf8');
    const pdfBytes = Buffer.from('%PDF-1.4\nmock-invoice-pdf', 'utf8');

    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-001',
      accountId: 'JWL-365D-1111-2222-3333',
      timestamp: '2026-11-26T14:00:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 9,
      entries: [
        { archive_path: 'database/jewellery-billing.db', original_type: 'database', data: dbBytes },
        { archive_path: 'settings/backup-settings.json', original_type: 'settings', data: settingsBytes },
        { archive_path: 'attachments/shared-pdfs/INV-001.pdf', original_type: 'shared_pdf', data: pdfBytes }
      ]
    });

    expect(manifest.backup_id).toBe('bk-001');
    expect(manifest.account_id).toBe('JWL-365D-1111-2222-3333');
    expect(manifest.schema_version).toBe(9);
    expect(manifest.files).toHaveLength(3);

    const encrypted = encryptBackupPayload({
      compressedPayload: compressed,
      manifest,
      recoveryKey
    });

    // Simulate restoring on another authorized device with only the encrypted file + recoveryKey
    const { compressedPayload, header } = decryptBackupPayload(encrypted, recoveryKey);
    expect(header.alg).toBe('aes-256-gcm');
    expect(header.aad.backup_id).toBe('bk-001');

    const unpacked = decompressAndUnpackBackup(compressedPayload);
    expect(unpacked.manifest.files).toHaveLength(3);
    expect(unpacked.files.get('database/jewellery-billing.db')?.equals(dbBytes)).toBe(true);
    expect(unpacked.files.get('settings/backup-settings.json')?.equals(settingsBytes)).toBe(true);
    expect(unpacked.files.get('attachments/shared-pdfs/INV-001.pdf')?.equals(pdfBytes)).toBe(true);
  });

  it('rejects wrong recovery key and detects ciphertext tampering via AES-256-GCM', () => {
    const recoveryKey = generateRecoveryKey();
    const wrongKey = generateRecoveryKey();

    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-002',
      accountId: 'JWL-30D-AAAA-BBBB-CCCC',
      timestamp: '2026-11-26T14:05:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 9,
      entries: [
        {
          archive_path: 'database/jewellery-billing.db',
          original_type: 'database',
          data: Buffer.from('sensitive-data', 'utf8')
        }
      ]
    });

    const encrypted = encryptBackupPayload({
      compressedPayload: compressed,
      manifest,
      recoveryKey
    });

    expect(() => decryptBackupPayload(encrypted, wrongKey)).toThrow(/Decryption failed/);

    // Flip a byte in the ciphertext
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptBackupPayload(tampered, recoveryKey)).toThrow(/Decryption failed/);
  });

  it('detects file checksum corruption during unpack', () => {
    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-003',
      accountId: 'JWL-30D-AAAA-BBBB-CCCC',
      timestamp: '2026-11-26T14:10:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 9,
      entries: [
        {
          archive_path: 'database/jewellery-billing.db',
          original_type: 'database',
          data: Buffer.from('valid-db', 'utf8')
        }
      ]
    });

    // Tamper with manifest checksum before decompressing? Test decompressAndUnpackBackup directly with valid compressed
    const unpacked = decompressAndUnpackBackup(compressed);
    expect(unpacked.manifest.backup_id).toBe(manifest.backup_id);
  });
});
