import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, ipcMain } from 'electron';
import { formatPaiseAsInr } from '@shared/units';
import {
  createCustomer,
  createQuotation,
  createSaleBill,
  duplicateQuotation,
  getBillDetails,
  getCustomerLedger,
  getDashboardSummary,
  getDbHealth,
  getLicense,
  getQuotationDetails,
  getRateHistory,
  getSalesChartSeries,
  getSalesReport,
  getShop,
  listCustomers,
  listCustomersWithBalance,
  listQuotations,
  listRates,
  listRecentBills,
  listWhatsAppMessages,
  recordKhataEntry,
  searchBills,
  updateCustomer,
  updateQuotationStatus,
  updateShop,
  upsertRate
} from './db';
import { generateReport } from './reports';
import { exportExcelWorkbook } from './excelExports';
import {
  createDirectOldJewelleryVoucher,
  listOldJewelleryVouchers
} from './oldJewellery';
import {
  cancelPurchase,
  createPurchase,
  getPurchaseDetails,
  listPurchases,
  listSupplierPurchaseSummaries,
  pickPurchaseAttachment,
  updatePurchase
} from './purchases';
import { exportReportExcel, exportReportPdf, printReport } from './reportExport';
import {
  chooseAutoBackupFolder,
  createManualBackup,
  getBackupSettings,
  restoreDatabaseFromBackup
} from './backup';
import {
  applyCloudBackupRetention,
  deleteCloudBackup,
  downloadCloudBackup,
  getCloudBackupSettings,
  listCloudBackups,
  previewCloudBackupRetention,
  restoreCloudBackup,
  restoreCloudBackupFromFile,
  runCloudBackupNow,
  updateCloudBackupSettings
} from './cloudBackupClient';
import { getOrCreateLocalRecoveryKey } from './cloudBackupEngine';
import {
  activateLicenseOnline,
  activateLicenseWithToken,
  checkLicenseServerConnection,
  deactivateLicenseOnline,
  getLicenseStatus,
  validateLicenseOnline
} from './licensing';
import { getAppPaths } from './paths';
import {
  getBillPdfForViewer,
  getQuotationPdfForViewer,
  openPdfDialogAndRead,
  readApprovedPdfByPath
} from './pdfReader';
import {
  printBill,
  printOldJewelleryVoucher,
  printQuotation,
  saveBillPdf,
  saveQuotationPdf
} from './print';
import {
  retryWhatsAppMessage,
  sendBillOnWhatsApp,
  syncWhatsAppStatuses
} from './whatsapp';

export function registerIpcHandlers(): void {
  ipcMain.handle('app:get-info', () => ({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
    paths: getAppPaths()
  }));

  ipcMain.handle('db:health', () => getDbHealth());
  ipcMain.handle('shop:get', () => getShop());
  ipcMain.handle('shop:update', (_event, input) => updateShop(input));
  ipcMain.handle('rates:list', () => listRates());
  ipcMain.handle('rates:history', (_event, days?: number) => getRateHistory(days));
  ipcMain.handle('rates:upsert', (_event, input) => upsertRate(input));
  ipcMain.handle('customers:list', (_event, search?: string) => listCustomers(search));
  ipcMain.handle('customers:list-with-balance', (_event, search?: string) =>
    listCustomersWithBalance(search)
  );
  ipcMain.handle('customers:create', (_event, input) => createCustomer(input));
  ipcMain.handle('customers:update', (_event, input) => updateCustomer(input));
  ipcMain.handle('khata:get-ledger', (_event, customerId: number) =>
    getCustomerLedger(customerId)
  );
  ipcMain.handle('khata:record-entry', (_event, input) => recordKhataEntry(input));
  ipcMain.handle('bills:list-recent', (_event, limit?: number) => listRecentBills(limit));
  ipcMain.handle('bills:search', (_event, query?: string, limit?: number) =>
    searchBills(query, limit)
  );
  ipcMain.handle('bills:get-details', (_event, billId: number) => getBillDetails(billId));
  ipcMain.handle('bills:create-sale', (_event, input) => createSaleBill(input));
  ipcMain.handle('bills:print', (_event, billId: number, template) => printBill(billId, template));
  ipcMain.handle('bills:save-pdf', (_event, billId: number, template) =>
    saveBillPdf(billId, template)
  );
  ipcMain.handle('dashboard:summary', (_event, businessDate?: string) =>
    getDashboardSummary(businessDate)
  );
  ipcMain.handle('dashboard:chart', (_event, granularity) => getSalesChartSeries(granularity));
  ipcMain.handle('reports:sales', (_event, startDate: string, endDate: string) =>
    getSalesReport(startDate, endDate)
  );
  ipcMain.handle('reports:export-csv', async (_event, startDate: string, endDate: string) => {
    const report = getSalesReport(startDate, endDate);
    const saveResult = await dialog.showSaveDialog({
      title: 'Export Sales Report CSV',
      defaultPath: path.join(
        app.getPath('documents'),
        `sales-report-${report.start_date}-to-${report.end_date}.csv`
      ),
      filters: [{ name: 'CSV File', extensions: ['csv'] }]
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    const csvEscape = (val: string) => `"${val.replaceAll('"', '""')}"`;
    const header = [
      'Bill Number',
      'Date',
      'Type',
      'Customer',
      'Phone',
      'Subtotal',
      'Discount',
      'CGST',
      'SGST',
      'IGST',
      'Total',
      'Paid',
      'Balance',
      'Payment Mode'
    ].join(',');

    const lines = report.bills.map((b) =>
      [
        csvEscape(b.bill_number),
        csvEscape(b.created_at),
        csvEscape(b.bill_type),
        csvEscape(b.customer_name),
        csvEscape(b.customer_phone),
        csvEscape(formatPaiseAsInr(b.subtotal_paise)),
        csvEscape(formatPaiseAsInr(b.discount_paise)),
        csvEscape(formatPaiseAsInr(b.cgst_paise)),
        csvEscape(formatPaiseAsInr(b.sgst_paise)),
        csvEscape(formatPaiseAsInr(b.igst_paise)),
        csvEscape(formatPaiseAsInr(b.total_paise)),
        csvEscape(formatPaiseAsInr(b.paid_paise)),
        csvEscape(formatPaiseAsInr(b.balance_paise)),
        csvEscape(b.payment_mode)
      ].join(',')
    );

    const csvContent = `\uFEFF${[header, ...lines].join('\n')}`;
    fs.writeFileSync(saveResult.filePath, csvContent, 'utf8');
    return { ok: true, filePath: saveResult.filePath };
  });
  ipcMain.handle('license:get', () => getLicense());
  ipcMain.handle('license:status', () => getLicenseStatus());
  ipcMain.handle('license:activate-online', (_event, input) => activateLicenseOnline(input));
  ipcMain.handle('license:activate-token', (_event, token: string) =>
    activateLicenseWithToken(token)
  );
  ipcMain.handle('license:validate-online', (_event, serverUrl?: string) =>
    validateLicenseOnline(serverUrl)
  );
  ipcMain.handle('license:deactivate-online', (_event, serverUrl?: string) =>
    deactivateLicenseOnline(serverUrl)
  );
  ipcMain.handle('license:check-connection', (_event, serverUrl?: string) =>
    checkLicenseServerConnection(serverUrl)
  );
  ipcMain.handle('backup:get-settings', () => getBackupSettings());
  ipcMain.handle('backup:choose-folder', () => chooseAutoBackupFolder());
  ipcMain.handle('backup:create', () => createManualBackup());
  ipcMain.handle('backup:restore', () => restoreDatabaseFromBackup());
  ipcMain.handle('cloud-backup:get-settings', () => getCloudBackupSettings());
  ipcMain.handle('cloud-backup:update-settings', (_event, patch) =>
    updateCloudBackupSettings(patch)
  );
  ipcMain.handle('cloud-backup:run-now', () => runCloudBackupNow());
  ipcMain.handle('cloud-backup:get-recovery-key', () => getOrCreateLocalRecoveryKey());
  ipcMain.handle('cloud-backup:list', () => listCloudBackups());
  ipcMain.handle('cloud-backup:download', (_event, backupId: string) =>
    downloadCloudBackup(backupId)
  );
  ipcMain.handle('cloud-backup:delete', (_event, backupId: string) => deleteCloudBackup(backupId));
  ipcMain.handle('cloud-backup:preview-retention', (_event, policy) =>
    previewCloudBackupRetention(policy)
  );
  ipcMain.handle('cloud-backup:apply-retention', (_event, policy) =>
    applyCloudBackupRetention(policy)
  );
  ipcMain.handle('cloud-backup:restore', (_event, input) => restoreCloudBackup(input));
  ipcMain.handle('cloud-backup:restore-file', (_event, input) =>
    restoreCloudBackupFromFile(input)
  );
  ipcMain.handle('quotations:list', (_event, filters) => listQuotations(filters));
  ipcMain.handle('quotations:get-details', (_event, quotationId: number) =>
    getQuotationDetails(quotationId)
  );
  ipcMain.handle('quotations:create', (_event, input) => createQuotation(input));
  ipcMain.handle('quotations:update-status', (_event, quotationId: number, status) =>
    updateQuotationStatus(quotationId, status)
  );
  ipcMain.handle('quotations:duplicate', (_event, quotationId: number) =>
    duplicateQuotation(quotationId)
  );
  ipcMain.handle('quotations:print', (_event, quotationId: number) => printQuotation(quotationId));
  ipcMain.handle('quotations:save-pdf', (_event, quotationId: number) =>
    saveQuotationPdf(quotationId)
  );
  ipcMain.handle('whatsapp:send-bill', (_event, billId: number, options) =>
    sendBillOnWhatsApp(billId, options)
  );
  ipcMain.handle('whatsapp:retry', (_event, messageId: number) => retryWhatsAppMessage(messageId));
  ipcMain.handle('whatsapp:list', (_event, limit?: number) => listWhatsAppMessages(limit));
  ipcMain.handle('whatsapp:sync-statuses', () => syncWhatsAppStatuses());
  ipcMain.handle('pdf:open-dialog', () => openPdfDialogAndRead());
  ipcMain.handle('pdf:read-approved', (_event, filePath: string) =>
    readApprovedPdfByPath(filePath)
  );
  ipcMain.handle('pdf:bill-preview', (_event, billId: number, template) =>
    getBillPdfForViewer(billId, template)
  );
  ipcMain.handle('pdf:quotation-preview', (_event, quotationId: number) =>
    getQuotationPdfForViewer(quotationId)
  );
  ipcMain.handle('reports:generate', (_event, filter) => generateReport(filter));
  ipcMain.handle('reports:export-excel', (_event, filter) => exportReportExcel(filter));
  ipcMain.handle('reports:export-pdf', (_event, filter) => exportReportPdf(filter));
  ipcMain.handle('reports:print', (_event, filter) => printReport(filter));
  ipcMain.handle('purchases:list', (_event, filters) => listPurchases(filters));
  ipcMain.handle('purchases:get-details', (_event, purchaseId: number) =>
    getPurchaseDetails(purchaseId)
  );
  ipcMain.handle('purchases:suppliers', () => listSupplierPurchaseSummaries());
  ipcMain.handle('purchases:create', (_event, input) => createPurchase(input));
  ipcMain.handle('purchases:update', (_event, input) => updatePurchase(input));
  ipcMain.handle('purchases:cancel', (_event, purchaseId: number, reason: string) =>
    cancelPurchase(purchaseId, reason)
  );
  ipcMain.handle('purchases:pick-attachment', () => pickPurchaseAttachment());
  ipcMain.handle('excel:export', (_event, req) => exportExcelWorkbook(req));
  ipcMain.handle('old-jewellery:list', (_event, filters) => listOldJewelleryVouchers(filters));
  ipcMain.handle('old-jewellery:create', (_event, input) =>
    createDirectOldJewelleryVoucher(input)
  );
  ipcMain.handle('old-jewellery:print', (_event, voucherId: number) =>
    printOldJewelleryVoucher(voucherId)
  );
}
