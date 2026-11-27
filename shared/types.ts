import type { GstMode, MakingChargeType } from './calc';
import type { ExchangeDeductionType, ExchangeRateMode, OldJewelleryInput } from './exchange';
import type { LicenseValidationResult } from './licenseToken';
import type { QuoteStatus } from './quotation';
import type {
  WhatsAppMessageStatus,
  WhatsAppMessageType,
  WhatsAppMode
} from './whatsapp';

export type NavTab =
  | 'dashboard'
  | 'new-bill'
  | 'quotations'
  | 'purchases'
  | 'old-jewellery'
  | 'customers'
  | 'whatsapp-history'
  | 'pdf-viewer'
  | 'reports'
  | 'rates'
  | 'settings';

export type BillType = 'SALE' | 'CANCEL' | 'RETURN';
export type LedgerEntryType = 'DEBIT' | 'CREDIT' | 'CANCEL' | 'RETURN';

export interface ShopInfo {
  id: number;
  name: string;
  address: string;
  phone: string;
  gstin: string;
  state_code: string;
  invoice_prefix: string;
  next_bill_number: number;
  city: string;
  license_server_url: string;
  whatsapp_mode: WhatsAppMode;
  whatsapp_server_url: string;
  whatsapp_template_en: string;
  whatsapp_template_hi: string;
  updated_at: string;
}

export interface MetalRate {
  id: number;
  metal_type: string;
  purity: string;
  rate_per_gram_paise: number;
  effective_date: string;
  created_at: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  whatsapp_number: string;
  whatsapp_opt_in: number;
  address: string;
  gstin: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface Bill {
  id: number;
  bill_number: string;
  bill_type: BillType;
  reference_bill_id: number | null;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_paise: number;
  exchange_credit_paise?: number;
  advance_credit_paise?: number;
  net_payable_paise?: number;
  exchange_snapshot_json?: string;
  paid_paise: number;
  balance_paise: number;
  payment_mode: string;
  notes: string;
  source_quotation_id: number | null;
  created_at: string;
}

export interface OldJewelleryItem {
  id: number;
  bill_id: number;
  metal_type: string;
  description: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  other_deduction_weight_mg: number;
  net_weight_mg: number;
  rate_per_gram_paise: number;
  rate_mode?: ExchangeRateMode;
  purity_bps?: number;
  effective_rate_per_gram_paise?: number;
  gross_value_paise?: number;
  deduction_type: ExchangeDeductionType;
  deduction_value: number;
  deduction_paise: number;
  credit_paise: number;
  notes: string;
  created_at: string;
}

export interface CreateSaleBillItemInput {
  item_name: string;
  metal_type: string;
  purity: string;
  hsn_code?: string;
  huid?: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  rate_per_10g_paise: number;
  making_charge_type: MakingChargeType;
  making_charge_value: number;
  stone_charge_paise?: number;
}

export interface CreateSaleBillInput {
  customer_id: number | null;
  customer_name: string;
  customer_phone?: string;
  items: CreateSaleBillItemInput[];
  old_jewellery_items?: OldJewelleryInput[];
  advance_credit_paise?: number;
  client_request_id?: string;
  discount_paise?: number;
  gst_bps?: number;
  gst_mode?: GstMode;
  paid_paise: number;
  payment_mode: string;
  notes?: string;
  source_quotation_id?: number | null;
}

export interface CreateSaleBillResult {
  bill: Bill;
  items: BillItem[];
  oldJewelleryItems: OldJewelleryItem[];
  shop: ShopInfo;
}

export type PrintTemplate = 'A4' | 'THERMAL_80MM';

export interface BillDetailsResult {
  bill: Bill;
  items: BillItem[];
  oldJewelleryItems?: OldJewelleryItem[];
}

export interface CustomerWithBalance extends Customer {
  balance_paise: number;
}

export interface CustomerLedgerResult {
  customer: Customer;
  balance_paise: number;
  entries: LedgerEntry[];
}

export interface RecordKhataInput {
  customer_id: number;
  entry_type: 'DEBIT' | 'CREDIT';
  amount_paise: number;
  payment_mode: string;
  description: string;
}

export type ChartGranularity = 'DAY' | 'MONTH' | 'YEAR';

export interface DashboardSummary {
  business_date: string;
  today_sales_paise: number;
  today_purchase_paise: number;
  today_bills_count: number;
  today_quotations_count: number;
  today_payments_received_paise: number;
  today_outstanding_paise: number;
  overall_sales_paise: number;
  overall_purchase_paise: number;
  overall_bills_count: number;
  overall_customers_count: number;
  month_sales_paise: number;
  year_sales_paise: number;
  pending_udhaar_paise: number;
}

export interface SalesChartPoint {
  label: string;
  sales_paise: number;
  bill_count: number;
}

export interface SalesReportResult {
  start_date: string;
  end_date: string;
  bill_count: number;
  total_sales_paise: number;
  total_gst_paise: number;
  total_discount_paise: number;
  total_paid_paise: number;
  bills: Bill[];
}

export type ReportType =
  | 'DAILY_SALES'
  | 'MONTHLY_SALES'
  | 'YEARLY_SALES'
  | 'QUOTATION'
  | 'CONVERTED_QUOTATION'
  | 'PURCHASE'
  | 'CUSTOMER_LEDGER'
  | 'PAYMENT_COLLECTION'
  | 'OUTSTANDING'
  | 'ITEM_WISE_SALES'
  | 'OLD_GOLD_PURCHASE'
  | 'OLD_SILVER_PURCHASE'
  | 'EXCHANGE_REGISTER'
  | 'METAL_WISE_EXCHANGE'
  | 'PURITY_WISE_WEIGHT'
  | 'CUSTOMER_EXCHANGE_HISTORY'
  | 'DAILY_EXCHANGE_SUMMARY'
  | 'MONTHLY_EXCHANGE_SUMMARY';

export interface ReportFilter {
  reportType: ReportType;
  startDate: string;
  endDate: string;
  customerName?: string;
  customerMobile?: string;
  billNumber?: string;
  quotationNumber?: string;
  supplierName?: string;
  transactionType?: string;
}

export interface ReportSummaryMetric {
  label: string;
  value: string;
  tone?: 'default' | 'emerald' | 'amber' | 'rose';
}

export interface ReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export type ReportRow = Record<string, string | number | null> & {
  _billId?: number | null;
  _quotationId?: number | null;
};

export interface ReportResult {
  reportType: ReportType;
  title: string;
  subtitle: string;
  startDate: string;
  endDate: string;
  transactionCount: number;
  summaryMetrics: ReportSummaryMetric[];
  profitNotice?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  totalsRow?: Record<string, string>;
}

export type PurchaseStatus = 'ACTIVE' | 'CANCELLED';

export interface PurchaseItem {
  id: number;
  purchase_id: number;
  item_name: string;
  metal_type: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  net_weight_mg: number;
  rate_per_10g_paise: number;
  making_charge_paise: number;
  line_total_paise: number;
  created_at: string;
}

export interface PurchaseItemInput {
  item_name: string;
  metal_type: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg?: number;
  rate_per_10g_paise: number;
  making_charge_paise?: number;
}

export interface PurchaseAuditEntry {
  id: number;
  purchase_id: number;
  action: 'CREATED' | 'EDITED' | 'CANCELLED';
  reason: string;
  snapshot_json: string;
  created_at: string;
}

export interface PurchaseRecord {
  id: number;
  purchase_no: string;
  supplier_name: string;
  supplier_phone: string;
  invoice_ref: string;
  purchase_date: string;
  metal_type: string;
  purity: string;
  weight_mg: number;
  taxable_paise: number;
  gst_paise: number;
  total_paise: number;
  paid_paise: number;
  pending_paise: number;
  payment_mode: string;
  status: PurchaseStatus;
  notes: string;
  attachment_path: string;
  attachment_name: string;
  created_at: string;
  updated_at: string;
}

export interface PurchaseDetailsResult {
  purchase: PurchaseRecord;
  items: PurchaseItem[];
  auditLog: PurchaseAuditEntry[];
}

export interface SupplierPurchaseSummary {
  supplier_name: string;
  supplier_phone: string;
  purchase_count: number;
  total_paise: number;
  paid_paise: number;
  pending_paise: number;
  last_purchase_date: string;
}

export interface CreatePurchaseInput {
  supplier_name: string;
  supplier_phone?: string;
  invoice_ref?: string;
  purchase_date: string;
  items?: PurchaseItemInput[];
  metal_type?: string;
  purity?: string;
  weight_mg?: number;
  taxable_paise?: number;
  gst_paise?: number;
  paid_paise?: number;
  payment_mode?: string;
  notes?: string;
  attachment_source_path?: string;
}

export interface UpdatePurchaseInput extends CreatePurchaseInput {
  id: number;
  reason: string;
}

export type ExcelExportKind =
  | 'SALES_REGISTER'
  | 'PURCHASE_REGISTER'
  | 'QUOTATIONS'
  | 'CUSTOMER_KHATA'
  | 'PAYMENTS'
  | 'OUTSTANDING_BALANCES'
  | 'DAILY_SUMMARY'
  | 'MONTHLY_SUMMARY'
  | 'SUPPLIER_LEDGER'
  | 'OLD_GOLD_PURCHASE'
  | 'OLD_SILVER_PURCHASE'
  | 'EXCHANGE_REGISTER'
  | 'METAL_WISE_EXCHANGE'
  | 'PURITY_WISE_WEIGHT'
  | 'CUSTOMER_EXCHANGE_HISTORY'
  | 'DAILY_EXCHANGE_SUMMARY'
  | 'MONTHLY_EXCHANGE_SUMMARY';

export interface ExcelExportRequest {
  kind: ExcelExportKind;
  startDate?: string;
  endDate?: string;
  customerId?: number | null;
  supplierName?: string;
}

export type OldJewelleryVoucherType = 'DIRECT_PURCHASE' | 'EXCHANGE';

export interface OldJewelleryVoucher {
  id: number;
  voucher_no: string;
  voucher_type: OldJewelleryVoucherType;
  bill_id: number | null;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  voucher_date: string;
  metal_type: string;
  description: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  other_deduction_weight_mg: number;
  net_weight_mg: number;
  rate_per_gram_paise: number;
  rate_mode: ExchangeRateMode;
  purity_bps: number;
  effective_rate_per_gram_paise: number;
  gross_value_paise: number;
  deduction_type: ExchangeDeductionType;
  deduction_value: number;
  deduction_paise: number;
  final_value_paise: number;
  payment_mode: string;
  paid_paise: number;
  pending_paise: number;
  notes: string;
  created_at: string;
}

export interface CreateOldJewelleryVoucherInput {
  customer_id: number | null;
  customer_name: string;
  customer_phone?: string;
  voucher_date?: string;
  metal_type: string;
  description: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg?: number;
  other_deduction_weight_mg?: number;
  rate_per_gram_paise: number;
  rate_mode?: ExchangeRateMode;
  deduction_type: ExchangeDeductionType;
  deduction_value?: number;
  payment_mode?: string;
  paid_paise?: number;
  notes?: string;
}

export interface ExcelExportResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  error?: string;
}

export interface BackupSettings {
  auto_backup_dir: string;
  last_auto_backup_date: string | null;
}

export interface Quotation {
  id: number;
  quote_no: string;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  date: string;
  valid_till: string;
  status: QuoteStatus;
  rate_snapshot: string;
  subtotal_paise: number;
  discount_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  gst_bps: number;
  gst_mode: GstMode;
  total_paise: number;
  advance_paise: number;
  terms: string;
  notes: string;
  converted_bill_id: number | null;
  converted_at: string | null;
  created_at: string;
}

export interface QuotationItem {
  id: number;
  quotation_id: number;
  metal: string;
  purity: string;
  description: string;
  est_weight_mg: number;
  rate_per_10g_paise: number;
  making_charge_type: MakingChargeType;
  making_charge_value: number;
  making_paise: number;
  stone_charge_paise: number;
  amount_paise: number;
}

export interface CreateQuotationInput {
  customer_id: number | null;
  customer_name: string;
  customer_phone?: string;
  date: string;
  valid_till: string;
  items: Array<{
    metal: string;
    purity: string;
    description: string;
    est_weight_mg: number;
    rate_per_10g_paise: number;
    making_charge_type: MakingChargeType;
    making_charge_value: number;
    stone_charge_paise?: number;
  }>;
  discount_paise?: number;
  gst_bps?: number;
  gst_mode?: GstMode;
  advance_paise?: number;
  terms?: string;
  notes?: string;
}

export interface QuotationDetailsResult {
  quotation: Quotation;
  items: QuotationItem[];
}

export interface BillPrefillFromQuote {
  source_quotation_id: number;
  quote_no: string;
  customer_id: number | null;
  customer_name: string;
  customer_phone: string;
  advance_paise: number;
  discount_paise: number;
  gst_bps: number;
  gst_mode: GstMode;
  notes: string;
  items: CreateSaleBillItemInput[];
}

export interface WhatsAppMessageRecord {
  id: number;
  bill_id: number | null;
  customer_id: number | null;
  customer_name: string;
  whatsapp_number: string;
  bill_number: string;
  message_type: WhatsAppMessageType;
  mode: WhatsAppMode;
  provider_message_id: string | null;
  idempotency_key: string;
  status: WhatsAppMessageStatus;
  error_details: string;
  pdf_path: string;
  created_at: string;
  updated_at: string;
}

export interface SendBillWhatsAppResult {
  ok: boolean;
  mode: WhatsAppMode;
  status: WhatsAppMessageStatus;
  message: string;
  pdfPath: string;
  record: WhatsAppMessageRecord;
}

export interface PdfDocumentPayload {
  fileName: string;
  filePath?: string;
  data: Uint8Array;
}

export interface BillItem {
  id: number;
  bill_id: number;
  item_name: string;
  metal_type: string;
  purity: string;
  hsn_code: string;
  huid: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  net_weight_mg: number;
  rate_per_gram_paise: number;
  making_charge_paise: number;
  stone_charge_paise: number;
  line_total_paise: number;
  created_at: string;
}

export interface LedgerEntry {
  id: number;
  bill_id: number | null;
  customer_id: number | null;
  entry_type: LedgerEntryType;
  amount_paise: number;
  payment_mode: string;
  description: string;
  created_at: string;
}

export interface LicenseInfo {
  id: number;
  license_key: string;
  status: string;
  machine_id: string;
  activated_at: string | null;
  expires_at: string | null;
  updated_at: string;
}

export interface AppPathsInfo {
  userData: string;
  dbPath: string;
  backupsDir: string;
  logsDir: string;
  platform: string;
}

export interface DbHealthStatus {
  ok: boolean;
  schemaVersion: number;
  tables: string[];
  paths: AppPathsInfo;
}

export interface CloudBackupRetentionPolicy {
  enabled: boolean;
  daily_keep: number;
  weekly_keep: number;
  monthly_keep: number;
}

export interface CloudBackupHistoryItem {
  id: string;
  file_name: string;
  size_bytes: number;
  sha256: string;
  schema_version: number;
  app_version: string;
  device_id: string;
  status: string;
  created_at: string;
}

export interface CloudBackupRetentionPreview {
  keep_count: number;
  delete_count: number;
  delete_ids: string[];
  backups_to_delete: Array<{ id: string; file_name: string; created_at: string; size_bytes: number }>;
}

export interface CloudBackupSettings {
  enabled: boolean;
  server_url: string;
  auto_daily: boolean;
  backup_on_close: boolean;
  close_backup_min_age_hours: number;
  retention: CloudBackupRetentionPolicy;
  last_backup_at: string | null;
  last_backup_id: string | null;
  last_backup_size_bytes: number | null;
  last_error: string | null;
}

export interface CloudBackupProgressEvent {
  stage: 'idle' | 'snapshotting' | 'encrypting' | 'uploading' | 'confirming' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface CloudBackupQuota {
  used_bytes: number;
  quota_bytes: number;
  max_file_bytes: number;
  remaining_bytes: number;
  backup_count: number;
}

export interface CloudBackupRunResult {
  ok: boolean;
  skipped?: boolean;
  offline?: boolean;
  reason?: string;
  backupId?: string;
  sizeBytes?: number;
  quota?: CloudBackupQuota;
  error?: string;
}

export interface CloudBackupRestoreResult {
  ok: boolean;
  canceled?: boolean;
  restoredFiles?: number;
  safetyBackupPath?: string;
  migratedFromSchema?: number;
  currentSchema?: number;
  rolledBack?: boolean;
  error?: string;
}

export interface BillingApi {
  getAppInfo: () => Promise<{
    appVersion: string;
    electronVersion: string;
    platform: string;
    paths: AppPathsInfo;
  }>;
  getDbHealth: () => Promise<DbHealthStatus>;
  getShop: () => Promise<ShopInfo>;
  updateShop: (input: Partial<Omit<ShopInfo, 'id' | 'updated_at'>>) => Promise<ShopInfo>;
  listRates: () => Promise<MetalRate[]>;
  getRateHistory: (days?: number) => Promise<MetalRate[]>;
  upsertRate: (input: {
    metal_type: string;
    purity: string;
    rate_per_gram_paise: number;
    effective_date: string;
  }) => Promise<MetalRate>;
  listCustomers: (search?: string) => Promise<Customer[]>;
  listCustomersWithBalance: (search?: string) => Promise<CustomerWithBalance[]>;
  createCustomer: (input: {
    name: string;
    phone: string;
    whatsapp_number?: string;
    whatsapp_opt_in?: boolean;
    address?: string;
    gstin?: string;
    notes?: string;
  }) => Promise<Customer>;
  updateCustomer: (input: {
    id: number;
    name?: string;
    phone?: string;
    whatsapp_number?: string;
    whatsapp_opt_in?: boolean;
    address?: string;
    gstin?: string;
    notes?: string;
  }) => Promise<Customer>;
  getCustomerLedger: (customerId: number) => Promise<CustomerLedgerResult>;
  recordKhataEntry: (input: RecordKhataInput) => Promise<CustomerLedgerResult>;
  listRecentBills: (limit?: number) => Promise<Bill[]>;
  searchBills: (query?: string, limit?: number) => Promise<Bill[]>;
  getBillDetails: (billId: number) => Promise<BillDetailsResult>;
  createSaleBill: (input: CreateSaleBillInput) => Promise<CreateSaleBillResult>;
  printBill: (billId: number, template: PrintTemplate) => Promise<{ ok: boolean }>;
  saveBillPdf: (
    billId: number,
    template: PrintTemplate
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  getDashboardSummary: (businessDate?: string) => Promise<DashboardSummary>;
  getSalesChartSeries: (granularity: ChartGranularity) => Promise<SalesChartPoint[]>;
  getSalesReport: (startDate: string, endDate: string) => Promise<SalesReportResult>;
  exportSalesReportCsv: (
    startDate: string,
    endDate: string
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  generateReport: (filter: ReportFilter) => Promise<ReportResult>;
  exportReportExcel: (
    filter: ReportFilter
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  exportReportPdf: (
    filter: ReportFilter
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  printReport: (filter: ReportFilter) => Promise<{ ok: boolean }>;
  listPurchases: (filters?: {
    search?: string;
    supplier?: string;
    startDate?: string;
    endDate?: string;
    includeCancelled?: boolean;
  }) => Promise<PurchaseRecord[]>;
  getPurchaseDetails: (purchaseId: number) => Promise<PurchaseDetailsResult>;
  listSupplierPurchaseSummaries: () => Promise<SupplierPurchaseSummary[]>;
  createPurchase: (input: CreatePurchaseInput) => Promise<PurchaseDetailsResult>;
  updatePurchase: (input: UpdatePurchaseInput) => Promise<PurchaseDetailsResult>;
  cancelPurchase: (purchaseId: number, reason: string) => Promise<PurchaseDetailsResult>;
  pickPurchaseAttachment: () => Promise<{ canceled: boolean; filePath?: string; fileName?: string }>;
  exportExcelWorkbook: (req: ExcelExportRequest) => Promise<ExcelExportResult>;
  listOldJewelleryVouchers: (filters?: {
    search?: string;
    voucherType?: OldJewelleryVoucherType | 'ALL';
    startDate?: string;
    endDate?: string;
  }) => Promise<OldJewelleryVoucher[]>;
  createOldJewelleryVoucher: (
    input: CreateOldJewelleryVoucherInput
  ) => Promise<OldJewelleryVoucher>;
  printOldJewelleryVoucher: (voucherId: number) => Promise<{ ok: boolean }>;
  getLicense: () => Promise<LicenseInfo>;
  getLicenseStatus: () => Promise<LicenseValidationResult>;
  activateLicenseOnline: (input: {
    licenseKey: string;
    serverUrl: string;
  }) => Promise<LicenseValidationResult>;
  activateLicenseWithToken: (token: string) => Promise<LicenseValidationResult>;
  validateLicenseOnline: (serverUrl?: string) => Promise<LicenseValidationResult>;
  deactivateLicenseOnline: (serverUrl?: string) => Promise<{ ok: boolean; error?: string }>;
  checkLicenseServerConnection: (
    serverUrl?: string
  ) => Promise<{ online: boolean; serverUrl: string; error?: string }>;
  getBackupSettings: () => Promise<BackupSettings>;
  chooseAutoBackupFolder: () => Promise<BackupSettings>;
  createManualBackup: () => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  restoreDatabaseFromBackup: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    restoredFrom?: string;
  }>;
  getCloudBackupSettings: () => Promise<CloudBackupSettings>;
  updateCloudBackupSettings: (patch: Partial<CloudBackupSettings>) => Promise<CloudBackupSettings>;
  runCloudBackupNow: () => Promise<CloudBackupRunResult>;
  getCloudBackupRecoveryKey: () => Promise<{
    recoveryKey: string;
    createdNow: boolean;
    warning: string;
  }>;
  listCloudBackups: () => Promise<{
    ok: boolean;
    backups: CloudBackupHistoryItem[];
    quota?: CloudBackupQuota;
    error?: string;
  }>;
  downloadCloudBackup: (backupId: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    filePath?: string;
    error?: string;
  }>;
  deleteCloudBackup: (backupId: string) => Promise<{
    ok: boolean;
    canceled?: boolean;
    quota?: CloudBackupQuota;
    error?: string;
  }>;
  previewCloudBackupRetention: (
    policy: Omit<CloudBackupRetentionPolicy, 'enabled'>
  ) => Promise<{ ok: boolean; preview?: CloudBackupRetentionPreview; error?: string }>;
  applyCloudBackupRetention: (
    policy: Omit<CloudBackupRetentionPolicy, 'enabled'>
  ) => Promise<{ ok: boolean; deletedCount?: number; quota?: CloudBackupQuota; error?: string }>;
  restoreCloudBackup: (input: {
    backupId: string;
    recoveryKey?: string;
  }) => Promise<CloudBackupRestoreResult>;
  restoreCloudBackupFromFile: (input?: {
    recoveryKey?: string;
  }) => Promise<CloudBackupRestoreResult>;
  onCloudBackupProgress: (callback: (event: CloudBackupProgressEvent) => void) => () => void;
  listQuotations: (filters?: { search?: string; status?: string }) => Promise<Quotation[]>;
  getQuotationDetails: (quotationId: number) => Promise<QuotationDetailsResult>;
  createQuotation: (input: CreateQuotationInput) => Promise<QuotationDetailsResult>;
  updateQuotationStatus: (quotationId: number, status: QuoteStatus) => Promise<Quotation>;
  duplicateQuotation: (quotationId: number) => Promise<QuotationDetailsResult>;
  printQuotation: (quotationId: number) => Promise<{ ok: boolean }>;
  saveQuotationPdf: (
    quotationId: number
  ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
  sendBillOnWhatsApp: (
    billId: number,
    options?: { lang?: 'en' | 'hi'; overrideNumber?: string; overrideOptIn?: boolean }
  ) => Promise<SendBillWhatsAppResult>;
  retryWhatsAppMessage: (messageId: number) => Promise<SendBillWhatsAppResult>;
  listWhatsAppMessages: (limit?: number) => Promise<WhatsAppMessageRecord[]>;
  syncWhatsAppStatuses: () => Promise<WhatsAppMessageRecord[]>;
  openPdfDialog: () => Promise<{ canceled: true } | ({ canceled: false } & PdfDocumentPayload)>;
  readApprovedPdf: (filePath: string) => Promise<PdfDocumentPayload>;
  getBillPdfForViewer: (billId: number, template?: PrintTemplate) => Promise<PdfDocumentPayload>;
  getQuotationPdfForViewer: (quotationId: number) => Promise<PdfDocumentPayload>;
  onSaveShortcut: (callback: () => void) => () => void;
}
