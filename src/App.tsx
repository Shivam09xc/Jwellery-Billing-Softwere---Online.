import { useCallback, useEffect, useState } from 'react';
import type { LicenseValidationResult } from '@shared/licenseToken';
import type {
  Bill,
  BillPrefillFromQuote,
  CustomerWithBalance,
  DashboardSummary,
  DbHealthStatus,
  MetalRate,
  NavTab,
  PdfDocumentPayload,
  ShopInfo
} from '@shared/types';
import { Sidebar } from './components/Sidebar';
import { toPlainLanguageError, type AppLang } from './i18n';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { LicenseLockScreen } from './pages/LicenseLockScreen';
import { NewBillPage } from './pages/NewBillPage';
import { OldJewelleryPage } from './pages/OldJewelleryPage';
import { PdfViewerPage } from './pages/PdfViewerPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { QuotationsPage } from './pages/QuotationsPage';
import { RatesPage } from './pages/RatesPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { WhatsAppHistoryPage } from './pages/WhatsAppHistoryPage';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [lang, setLang] = useState<AppLang>(() => {
    const saved = localStorage.getItem('app_lang');
    return saved === 'hi' ? 'hi' : 'en';
  });
  const [health, setHealth] = useState<DbHealthStatus | null>(null);
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [rates, setRates] = useState<MetalRate[]>([]);
  const [customers, setCustomers] = useState<CustomerWithBalance[]>([]);
  const [recentBills, setRecentBills] = useState<Bill[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [licenseStatus, setLicenseStatus] = useState<LicenseValidationResult | null>(null);
  const [billPrefill, setBillPrefill] = useState<BillPrefillFromQuote | null>(null);
  const [viewerPdf, setViewerPdf] = useState<PdfDocumentPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    try {
      const [dbHealth, shopRow, rateRows, customerRows, billRows, summaryRow, licStatus] =
        await Promise.all([
          window.billingApi.getDbHealth(),
          window.billingApi.getShop(),
          window.billingApi.listRates(),
          window.billingApi.listCustomersWithBalance(),
          window.billingApi.listRecentBills(25),
          window.billingApi.getDashboardSummary(),
          window.billingApi.getLicenseStatus()
        ]);
      setHealth(dbHealth);
      setShop(shopRow);
      setRates(rateRows);
      setCustomers(customerRows);
      setRecentBills(billRows);
      setSummary(summaryRow);
      setLicenseStatus(licStatus);
      setLoadError(null);

      if (
        licStatus.status === 'ACTIVE' ||
        licStatus.status === 'OFFLINE_GRACE_EXPIRED' ||
        licStatus.status === 'EXPIRED'
      ) {
        void window.billingApi.validateLicenseOnline().then((onlineStatus) => {
          setLicenseStatus(onlineStatus);
        });
      }
    } catch (err) {
      setLoadError(toPlainLanguageError(err, lang));
    }
  }, [lang]);

  function handleChangeLang(next: AppLang) {
    setLang(next);
    localStorage.setItem('app_lang', next);
  }

  const openBillInViewer = useCallback(async (billId: number) => {
    const payload = await window.billingApi.getBillPdfForViewer(billId, 'A4');
    setViewerPdf(payload);
    setActiveTab('pdf-viewer');
  }, []);

  const openQuotationInViewer = useCallback(async (quotationId: number) => {
    const payload = await window.billingApi.getQuotationPdfForViewer(quotationId);
    setViewerPdf(payload);
    setActiveTab('pdf-viewer');
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  useEffect(() => {
    const handleOnline = () => {
      void window.billingApi.validateLicenseOnline().then((onlineStatus) => {
        setLicenseStatus(onlineStatus);
      });
    };
    window.addEventListener('online', handleOnline);
    const interval = setInterval(handleOnline, 15 * 60 * 1000);
    return () => {
      window.removeEventListener('online', handleOnline);
      clearInterval(interval);
    };
  }, []);

  if (licenseStatus && licenseStatus.status !== 'ACTIVE') {
    return (
      <LicenseLockScreen
        licenseStatus={licenseStatus}
        onActivated={(next) => setLicenseStatus(next)}
        onRecheck={refreshData}
      />
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-stone-50 text-stone-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        shopName={shop?.name ?? 'Jewellery Billing'}
        dbOk={Boolean(health?.ok)}
        platform={health?.paths.platform ?? ''}
        lang={lang}
        onToggleLang={() => handleChangeLang(lang === 'en' ? 'hi' : 'en')}
      />

      <div className="flex flex-1 flex-col overflow-hidden">
        <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        {loadError && (
          <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            IPC / Database Error: {loadError}
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardPage
            health={health}
            summary={summary}
            recentBills={recentBills}
            onPreviewBillPdf={openBillInViewer}
          />
        )}

        {activeTab === 'new-bill' && (
          <NewBillPage
            shop={shop}
            rates={rates}
            customers={customers}
            prefill={billPrefill}
            onClearPrefill={() => setBillPrefill(null)}
            onBillSaved={refreshData}
            onCustomerCreated={refreshData}
            onPreviewBillPdf={openBillInViewer}
          />
        )}

        {activeTab === 'quotations' && (
          <QuotationsPage
            rates={rates}
            customers={customers}
            onPreviewQuotationPdf={openQuotationInViewer}
            onPreviewBillPdf={openBillInViewer}
            onConvertToBill={(prefill) => {
              setBillPrefill(prefill);
              setActiveTab('new-bill');
            }}
          />
        )}

        {activeTab === 'purchases' && (
          <PurchasesPage onPurchaseChanged={refreshData} />
        )}

        {activeTab === 'old-jewellery' && (
          <OldJewelleryPage rates={rates} customers={customers} />
        )}

        {activeTab === 'customers' && (
          <CustomersPage customers={customers} onCustomerUpdated={refreshData} />
        )}

        {activeTab === 'whatsapp-history' && <WhatsAppHistoryPage />}

        {activeTab === 'pdf-viewer' && (
          <PdfViewerPage initialPdf={viewerPdf} onClearInitialPdf={() => setViewerPdf(null)} />
        )}

        {activeTab === 'reports' && (
          <ReportsPage
            onPreviewBillPdf={openBillInViewer}
            onPreviewQuotationPdf={openQuotationInViewer}
          />
        )}

        {activeTab === 'rates' && (
          <RatesPage rates={rates} onRateSaved={refreshData} />
        )}

        {activeTab === 'settings' && (
          <SettingsPage
            shop={shop}
            licenseStatus={licenseStatus}
            lang={lang}
            onChangeLang={handleChangeLang}
            onShopUpdated={refreshData}
            onLicenseChanged={refreshData}
          />
        )}
      </main>
      </div>
    </div>
  );
}
