import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { AppPathsInfo } from '@shared/types';

export function getAppPaths(): AppPathsInfo {
  const userData = app.getPath('userData');
  const dataDir = path.join(userData, 'data');
  const backupsDir = path.join(userData, 'backups');
  const logsDir = path.join(userData, 'logs');
  const dbPath = path.join(dataDir, 'jewellery-billing.db');

  for (const dir of [userData, dataDir, backupsDir, logsDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  return {
    userData,
    dbPath,
    backupsDir,
    logsDir,
    platform: process.platform
  };
}
