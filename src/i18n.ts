export type AppLang = 'en' | 'hi';

export const UI_LABELS: Record<
  AppLang,
  {
    nav: Record<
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
      | 'settings',
      string
    >;
    offlineBadge: string;
    sqliteConnected: string;
    sqliteError: string;
  }
> = {
  en: {
    nav: {
      dashboard: 'Dashboard',
      'new-bill': 'New Bill',
      quotations: 'Quotations',
      purchases: 'Purchases',
      'old-jewellery': 'Old Jewellery',
      customers: 'Customers',
      'whatsapp-history': 'WhatsApp',
      'pdf-viewer': 'PDF Viewer',
      reports: 'Reports',
      rates: 'Rates',
      settings: 'Settings'
    },
    offlineBadge: 'Offline-First Billing',
    sqliteConnected: 'SQLite Connected',
    sqliteError: 'Database Error'
  },
  hi: {
    nav: {
      dashboard: 'डैशबोर्ड',
      'new-bill': 'नया बिल',
      quotations: 'कोटेशन',
      purchases: 'खरीद रजिस्टर',
      'old-jewellery': 'पुराना सोना खरीद',
      customers: 'ग्राहक व खाता',
      'whatsapp-history': 'व्हाट्सएप',
      'pdf-viewer': 'PDF व्यूअर',
      reports: 'रिपोर्ट्स',
      rates: 'दैनिक भाव',
      settings: 'सेटिंग्स'
    },
    offlineBadge: 'ऑफलाइन आभूषण बिलिंग',
    sqliteConnected: 'डेटाबेस चालू',
    sqliteError: 'डेटाबेस त्रुटि'
  }
};

export function toPlainLanguageError(err: unknown, lang: AppLang = 'en'): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (lower.includes('immutable') || lower.includes('cannot be edited') || lower.includes('cannot be deleted')) {
    return lang === 'hi'
      ? 'सेव किया गया बिल बदला या हटाया नहीं जा सकता। कृपया Cancel या Return एंट्री बनाएं।'
      : 'Saved bills cannot be edited or deleted. Create a Cancel or Return entry instead.';
  }
  if (lower.includes('fetch') || lower.includes('econnrefused') || lower.includes('network')) {
    return lang === 'hi'
      ? 'लाइसेंस सर्वर से संपर्क नहीं हो सका। इंटरनेट जांचें या ऑफलाइन टोकन पेस्ट करें।'
      : 'Could not reach the license server. Check your connection or use an offline token.';
  }
  if (lower.includes('not a valid jewellery billing backup')) {
    return lang === 'hi'
      ? 'चुनी गई फ़ाइल सही बैकअप डेटाबेस नहीं है।'
      : 'The selected file is not a valid Jewellery Billing backup.';
  }
  if (lower.includes('stone weight cannot exceed')) {
    return lang === 'hi'
      ? 'स्टोन का वजन कुल वजन (Gross Weight) से अधिक नहीं हो सकता।'
      : 'Stone weight cannot be greater than gross weight.';
  }
  return raw || (lang === 'hi' ? 'कुछ गलत हो गया, कृपया पुनः प्रयास करें।' : 'Something went wrong. Please try again.');
}
