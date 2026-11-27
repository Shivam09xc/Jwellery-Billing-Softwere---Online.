export type WhatsAppMode = 'WEB' | 'CLOUD';

export type WhatsAppMessageType = 'INVOICE_PDF' | 'THANK_YOU' | 'WEB_HANDOFF';

export type WhatsAppMessageStatus =
  | 'PENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'MANUAL_HANDOFF';

export const DEFAULT_WHATSAPP_TEMPLATE_EN = `Namaste 🙏

Thank you for shopping with B.S Jewellers!

We truly appreciate your trust and support.

Bill Number: {{bill_no}}
Purchase Amount: {{total_amount}}

We look forward to serving you again.

B.S Jewellers ❤️`;

export const DEFAULT_WHATSAPP_TEMPLATE_HI = `नमस्ते 🙏

B.S Jewellers से खरीदारी करने के लिए धन्यवाद!

आपके विश्वास और सहयोग के लिए हम हृदय से आभारी हैं।

बिल नंबर: {{bill_no}}
कुल राशि: {{total_amount}}

हमें पुनः सेवा का अवसर अवश्य दें।

B.S Jewellers ❤️`;

/**
 * Validates and normalizes an Indian mobile number to +91XXXXXXXXXX.
 * Accepts 10-digit numbers starting with 6-9, with optional +91, 91, or leading 0.
 */
export function normalizeIndianWhatsApp(input: string): string {
  const cleaned = input.replace(/[\s\-()]/g, '');
  if (!cleaned) {
    throw new Error('WhatsApp number is required.');
  }

  let digits = cleaned;
  if (digits.startsWith('+91')) {
    digits = digits.slice(3);
  } else if (digits.startsWith('91') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    throw new Error(
      `Invalid Indian mobile number "${input}". Enter a valid 10-digit +91 mobile number.`
    );
  }
  return `+91${digits}`;
}

export function toWaMeDigits(normalizedPhone: string): string {
  const norm = normalizeIndianWhatsApp(normalizedPhone);
  return norm.slice(1); // 91XXXXXXXXXX
}

export function renderThankYouMessage(
  template: string,
  vars: { bill_no: string; total_amount: string }
): string {
  return template
    .replaceAll('{{bill_no}}', vars.bill_no)
    .replaceAll('{{total_amount}}', vars.total_amount);
}

export function buildWaMeUrl(normalizedPhone: string, message: string): string {
  const digits = toWaMeDigits(normalizedPhone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
