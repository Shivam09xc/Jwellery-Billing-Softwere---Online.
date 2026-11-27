import { describe, expect, it } from 'vitest';
import {
  type BackupManifest,
  validateBackupOwnershipAndCompatibility
} from '../cloudBackupCrypto';

const baseManifest: BackupManifest = {
  backup_id: 'bk-restore-1',
  account_id: 'JWL-365D-1111-2222-3333',
  timestamp: '2026-11-26T14:00:00.000Z',
  app_version: '0.1.0',
  schema_version: 9,
  files: []
};

describe('Cloud Backup Restore Validation (Phase 14.5)', () => {
  it('accepts matching account and current schema without migration', () => {
    const res = validateBackupOwnershipAndCompatibility({
      manifest: baseManifest,
      expectedAccountId: 'JWL-365D-1111-2222-3333',
      currentSchemaVersion: 9
    });
    expect(res).toEqual({ needsMigration: false, fromSchema: 9, toSchema: 9 });
  });

  it('flags older schema versions for safe staging migration', () => {
    const res = validateBackupOwnershipAndCompatibility({
      manifest: { ...baseManifest, schema_version: 6 },
      expectedAccountId: 'JWL-365D-1111-2222-3333',
      currentSchemaVersion: 9
    });
    expect(res).toEqual({ needsMigration: true, fromSchema: 6, toSchema: 9 });
  });

  it('rejects backups belonging to another licensed account or unlicensed device', () => {
    expect(() =>
      validateBackupOwnershipAndCompatibility({
        manifest: baseManifest,
        expectedAccountId: 'JWL-30D-OTHER-ACCOUNT',
        currentSchemaVersion: 9
      })
    ).toThrow(/Ownership mismatch/);

    expect(() =>
      validateBackupOwnershipAndCompatibility({
        manifest: baseManifest,
        expectedAccountId: 'UNLICENSED',
        currentSchemaVersion: 9
      })
    ).toThrow(/Active license is required/);
  });

  it('rejects backups from a newer incompatible schema version', () => {
    expect(() =>
      validateBackupOwnershipAndCompatibility({
        manifest: { ...baseManifest, schema_version: 12 },
        expectedAccountId: 'JWL-365D-1111-2222-3333',
        currentSchemaVersion: 9
      })
    ).toThrow(/newer than this app supports/);
  });
});
