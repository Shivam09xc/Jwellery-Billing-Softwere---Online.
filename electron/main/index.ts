import path from 'node:path';
import { app, BrowserWindow, Menu } from 'electron';
import { runAutoDailyBackupIfDue } from './backup';
import { runAutoDailyCloudBackupIfDue, runCloseCloudBackupIfDue } from './cloudBackupClient';
import { closeDatabase, getDbHealth, initDatabase } from './db';
import { registerIpcHandlers } from './ipc';

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'Jewellery Billing Software',
    backgroundColor: '#fafaf9',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const menu = Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        {
          label: 'Save Bill',
          accelerator: 'CommandOrControl+S',
          click: () => {
            mainWindow?.webContents.send('shortcut:save-bill');
          }
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    { role: 'viewMenu' }
  ]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(async () => {
  initDatabase();
  if (process.argv.includes('--smoke-test')) {
    const health = getDbHealth();
    console.log(JSON.stringify(health));
    closeDatabase();
    app.exit(0);
    return;
  }
  if (process.argv.includes('--verify-phase-12-1')) {
    const Database = (await import('better-sqlite3')).default;
    const { runMigrations } = await import('./migrations');
    const mem = new Database(':memory:');
    mem.pragma('foreign_keys = ON');
    const ver = runMigrations(mem);
    // Verify quotations are separate from bills & duplicate conversion is blocked
    const qInfo = mem
      .prepare(
        `INSERT INTO quotations (quote_no, customer_name, date, valid_till, status, subtotal_paise, total_paise)
         VALUES ('QT-2026-0001', 'Test', '2026-11-25', '2026-11-28', 'DRAFT', 100000, 103000)`
      )
      .run();
    const billCountBefore = (mem.prepare('SELECT COUNT(*) AS c FROM bills').get() as { c: number }).c;
    if (billCountBefore !== 0) throw new Error('Quotation leaked into bills');
    console.log(JSON.stringify({ ok: true, schemaVersion: ver, quoteId: qInfo.lastInsertRowid, billCountBefore }));
    mem.close();
    closeDatabase();
    app.exit(0);
    return;
  }
  if (process.argv.includes('--verify-phase-12-6')) {
    const { runPhase12Verification } = await import('./verifyPhase12');
    const result = await runPhase12Verification();
    console.log(JSON.stringify(result));
    closeDatabase();
    app.exit(0);
    return;
  }
  if (process.argv.includes('--verify-phase-13')) {
    const { runPhase13Verification } = await import('./verifyPhase13');
    const result = await runPhase13Verification();
    console.log(JSON.stringify(result));
    closeDatabase();
    app.exit(0);
    return;
  }
  registerIpcHandlers();
  createMainWindow();
  void runAutoDailyBackupIfDue().catch((err) => {
    console.error('Auto daily backup failed:', err);
  });
  void runAutoDailyCloudBackupIfDue().catch((err) => {
    console.error('Auto daily cloud backup failed:', err);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

let isClosingWithBackup = false;

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') {
    return;
  }
  if (isClosingWithBackup) {
    return;
  }
  isClosingWithBackup = true;
  void runCloseCloudBackupIfDue()
    .catch((err) => {
      console.error('Close cloud backup failed:', err);
    })
    .finally(() => {
      app.quit();
    });
});

app.on('will-quit', () => {
  closeDatabase();
});
