import { contextBridge, ipcRenderer } from 'electron';
import type { BillingApi } from '@shared/types';

const billingApi: BillingApi = {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  getDbHealth: () => ipcRenderer.invoke('db:health'),
  getShop: () => ipcRenderer.invoke('shop:get'),
  updateShop: (input) => ipcRenderer.invoke('shop:update', input),
  listRates: () => ipcRenderer.invoke('rates:list'),
  getRateHistory: (days) => ipcRenderer.invoke('rates:history', days),
  upsertRate: (input) => ipcRenderer.invoke('rates:upsert', input),
  listCustomers: (search) => ipcRenderer.invoke('customers:list', search),
  listCustomersWithBalance: (search) =>
    ipcRenderer.invoke('customers:list-with-balance', search),
  createCustomer: (input) => ipcRenderer.invoke('customers:create', input),
  updateCustomer: (input) => ipcRenderer.invoke('customers:update', input),
  getCustomerLedger: (customerId) => ipcRenderer.invoke('khata:get-ledger', customerId),
  recordKhataEntry: (input) => ipcRenderer.invoke('khata:record-entry', input),
  listRecentBills: (limit) => ipcRenderer.invoke('bills:list-recent', limit),
  searchBills: (query, limit) => ipcRenderer.invoke('bills:search', query, limit),
  getBillDetails: (billId) => ipcRenderer.invoke('bills:get-details', billId),
  createSaleBill: (input) => ipcRenderer.invoke('bills:create-sale', input),
  printBill: (billId, template) => ipcRenderer.invoke('bills:print', billId, template),
  saveBillPdf: (billId, template) => ipcRenderer.invoke('bills:save-pdf', billId, template),
  getDashboardSummary: (businessDate) => ipcRenderer.invoke('dashboard:summary', businessDate),
  getSalesChartSeries: (granularity) => ipcRenderer.invoke('dashboard:chart', granularity),
  getSalesReport: (startDate, endDate) =>
    ipcRenderer.invoke('reports:sales', startDate, endDate),
  exportSalesReportCsv: (startDate, endDate) =>
    ipcRenderer.invoke('reports:export-csv', startDate, endDate),
  generateReport: (filter) => ipcRenderer.invoke('reports:generate', filter),
  exportReportExcel: (filter) => ipcRenderer.invoke('reports:export-excel', filter),
  exportReportPdf: (filter) => ipcRenderer.invoke('reports:export-pdf', filter),
  printReport: (filter) => ipcRenderer.invoke('reports:print', filter),
  listPurchases: (filters) => ipcRenderer.invoke('purchases:list', filters),
  getPurchaseDetails: (purchaseId) => ipcRenderer.invoke('purchases:get-details', purchaseId),
  listSupplierPurchaseSummaries: () => ipcRenderer.invoke('purchases:suppliers'),
  createPurchase: (input) => ipcRenderer.invoke('purchases:create', input),
  updatePurchase: (input) => ipcRenderer.invoke('purchases:update', input),
  cancelPurchase: (purchaseId, reason) =>
    ipcRenderer.invoke('purchases:cancel', purchaseId, reason),
  pickPurchaseAttachment: () => ipcRenderer.invoke('purchases:pick-attachment'),
  exportExcelWorkbook: (req) => ipcRenderer.invoke('excel:export', req),
  listOldJewelleryVouchers: (filters) => ipcRenderer.invoke('old-jewellery:list', filters),
  createOldJewelleryVoucher: (input) => ipcRenderer.invoke('old-jewellery:create', input),
  printOldJewelleryVoucher: (voucherId) => ipcRenderer.invoke('old-jewellery:print', voucherId),
  getLicense: () => ipcRenderer.invoke('license:get'),
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicenseOnline: (input) => ipcRenderer.invoke('license:activate-online', input),
  activateLicenseWithToken: (token) => ipcRenderer.invoke('license:activate-token', token),
  validateLicenseOnline: (serverUrl) => ipcRenderer.invoke('license:validate-online', serverUrl),
  deactivateLicenseOnline: (serverUrl) =>
    ipcRenderer.invoke('license:deactivate-online', serverUrl),
  checkLicenseServerConnection: (serverUrl) =>
    ipcRenderer.invoke('license:check-connection', serverUrl),
  getBackupSettings: () => ipcRenderer.invoke('backup:get-settings'),
  chooseAutoBackupFolder: () => ipcRenderer.invoke('backup:choose-folder'),
  createManualBackup: () => ipcRenderer.invoke('backup:create'),
  restoreDatabaseFromBackup: () => ipcRenderer.invoke('backup:restore'),
  getCloudBackupSettings: () => ipcRenderer.invoke('cloud-backup:get-settings'),
  updateCloudBackupSettings: (patch) => ipcRenderer.invoke('cloud-backup:update-settings', patch),
  runCloudBackupNow: () => ipcRenderer.invoke('cloud-backup:run-now'),
  getCloudBackupRecoveryKey: () => ipcRenderer.invoke('cloud-backup:get-recovery-key'),
  listCloudBackups: () => ipcRenderer.invoke('cloud-backup:list'),
  downloadCloudBackup: (backupId) => ipcRenderer.invoke('cloud-backup:download', backupId),
  deleteCloudBackup: (backupId) => ipcRenderer.invoke('cloud-backup:delete', backupId),
  previewCloudBackupRetention: (policy) =>
    ipcRenderer.invoke('cloud-backup:preview-retention', policy),
  applyCloudBackupRetention: (policy) => ipcRenderer.invoke('cloud-backup:apply-retention', policy),
  restoreCloudBackup: (input) => ipcRenderer.invoke('cloud-backup:restore', input),
  restoreCloudBackupFromFile: (input) => ipcRenderer.invoke('cloud-backup:restore-file', input),
  onCloudBackupProgress: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof callback>[0]) =>
      callback(payload);
    ipcRenderer.on('cloud-backup:progress', listener);
    return () => {
      ipcRenderer.removeListener('cloud-backup:progress', listener);
    };
  },
  listQuotations: (filters) => ipcRenderer.invoke('quotations:list', filters),
  getQuotationDetails: (quotationId) => ipcRenderer.invoke('quotations:get-details', quotationId),
  createQuotation: (input) => ipcRenderer.invoke('quotations:create', input),
  updateQuotationStatus: (quotationId, status) =>
    ipcRenderer.invoke('quotations:update-status', quotationId, status),
  duplicateQuotation: (quotationId) => ipcRenderer.invoke('quotations:duplicate', quotationId),
  printQuotation: (quotationId) => ipcRenderer.invoke('quotations:print', quotationId),
  saveQuotationPdf: (quotationId) => ipcRenderer.invoke('quotations:save-pdf', quotationId),
  sendBillOnWhatsApp: (billId, options) =>
    ipcRenderer.invoke('whatsapp:send-bill', billId, options),
  retryWhatsAppMessage: (messageId) => ipcRenderer.invoke('whatsapp:retry', messageId),
  listWhatsAppMessages: (limit) => ipcRenderer.invoke('whatsapp:list', limit),
  syncWhatsAppStatuses: () => ipcRenderer.invoke('whatsapp:sync-statuses'),
  openPdfDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  readApprovedPdf: (filePath) => ipcRenderer.invoke('pdf:read-approved', filePath),
  getBillPdfForViewer: (billId, template) =>
    ipcRenderer.invoke('pdf:bill-preview', billId, template),
  getQuotationPdfForViewer: (quotationId) =>
    ipcRenderer.invoke('pdf:quotation-preview', quotationId),
  onSaveShortcut: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('shortcut:save-bill', listener);
    return () => {
      ipcRenderer.removeListener('shortcut:save-bill', listener);
    };
  }
};

contextBridge.exposeInMainWorld('billingApi', billingApi);
