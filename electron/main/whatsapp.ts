import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import type { SendBillWhatsAppResult, WhatsAppMessageRecord } from '@shared/types';
import { formatPaiseAsInr } from '@shared/units';
import {
  buildWaMeUrl,
  DEFAULT_WHATSAPP_TEMPLATE_EN,
  DEFAULT_WHATSAPP_TEMPLATE_HI,
  normalizeIndianWhatsApp,
  renderThankYouMessage
} from '@shared/whatsapp';
import {
  applyWebhookStatusUpdates,
  createWhatsAppMessageLog,
  getBillDetails,
  getCustomerById,
  getShop,
  getWhatsAppMessageById,
  listWhatsAppMessages,
  updateWhatsAppMessageLog
} from './db';
import { exportBillPdfToPath } from './print';

function getSharedPdfPath(billNumber: string): string {
  return path.join(app.getPath('userData'), 'shared-pdfs', `${billNumber}.pdf`);
}

function buildMessageForBill(
  billNumber: string,
  totalPaise: number,
  lang: 'en' | 'hi'
): string {
  const shop = getShop();
  const template =
    lang === 'hi'
      ? shop.whatsapp_template_hi || DEFAULT_WHATSAPP_TEMPLATE_HI
      : shop.whatsapp_template_en || DEFAULT_WHATSAPP_TEMPLATE_EN;

  return renderThankYouMessage(template, {
    bill_no: billNumber,
    total_amount: formatPaiseAsInr(totalPaise)
  });
}

async function dispatchCloudSend(
  record: WhatsAppMessageRecord,
  pdfPath: string,
  thankYouMessage: string
): Promise<SendBillWhatsAppResult> {
  const shop = getShop();
  const serverUrl = (shop.whatsapp_server_url || shop.license_server_url || 'http://localhost:4100').replace(
    /\/+$/,
    ''
  );
  const pdfBase64 = fs.readFileSync(pdfPath).toString('base64');

  try {
    const res = await fetch(`${serverUrl}/whatsapp/send-invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: record.whatsapp_number,
        filename: `${record.bill_number}.pdf`,
        pdf_base64: pdfBase64,
        thank_you_message: thankYouMessage,
        idempotency_key: record.idempotency_key
      })
    });
    const json = (await res.json()) as {
      ok?: boolean;
      provider_message_id?: string;
      error?: string;
    };

    if (!res.ok || !json.ok) {
      const errMsg = json.error || `Cloud API failed (HTTP ${res.status})`;
      const updated = updateWhatsAppMessageLog(record.id, {
        status: 'FAILED',
        error_details: errMsg
      });
      return {
        ok: false,
        mode: 'CLOUD',
        status: 'FAILED',
        message: errMsg,
        pdfPath,
        record: updated
      };
    }

    const updated = updateWhatsAppMessageLog(record.id, {
      status: 'SENT',
      provider_message_id: json.provider_message_id ?? null,
      error_details: ''
    });
    return {
      ok: true,
      mode: 'CLOUD',
      status: 'SENT',
      message: `Sent invoice PDF & thank-you message via WhatsApp Cloud API.`,
      pdfPath,
      record: updated
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error sending via Cloud API';
    const updated = updateWhatsAppMessageLog(record.id, {
      status: 'FAILED',
      error_details: errMsg
    });
    return {
      ok: false,
      mode: 'CLOUD',
      status: 'FAILED',
      message: errMsg,
      pdfPath,
      record: updated
    };
  }
}

export async function sendBillOnWhatsApp(
  billId: number,
  options?: { lang?: 'en' | 'hi'; overrideNumber?: string; overrideOptIn?: boolean }
): Promise<SendBillWhatsAppResult> {
  const { bill } = getBillDetails(billId);
  const shop = getShop();
  const customer = bill.customer_id ? getCustomerById(bill.customer_id) : null;

  const rawNumber = (
    options?.overrideNumber ||
    customer?.whatsapp_number ||
    bill.customer_phone ||
    ''
  ).trim();
  const normalizedPhone = normalizeIndianWhatsApp(rawNumber);

  const optedIn =
    Boolean(options?.overrideOptIn) || (customer ? customer.whatsapp_opt_in === 1 : true);
  if (!optedIn) {
    throw new Error(
      `Customer "${bill.customer_name}" has not opted in to WhatsApp messages. Enable WhatsApp consent in Customers first.`
    );
  }

  const pdfPath = getSharedPdfPath(bill.bill_number);
  await exportBillPdfToPath(bill.id, 'A4', pdfPath);

  const messageText = buildMessageForBill(bill.bill_number, bill.total_paise, options?.lang ?? 'en');
  const idempotencyKey = `wa-${bill.bill_number}-${crypto.randomUUID()}`;

  if (shop.whatsapp_mode === 'CLOUD') {
    const log = createWhatsAppMessageLog({
      bill_id: bill.id,
      customer_id: bill.customer_id,
      customer_name: bill.customer_name,
      whatsapp_number: normalizedPhone,
      bill_number: bill.bill_number,
      message_type: 'INVOICE_PDF',
      mode: 'CLOUD',
      idempotency_key: idempotencyKey,
      status: 'PENDING',
      pdf_path: pdfPath
    });
    return dispatchCloudSend(log, pdfPath, messageText);
  }

  // Free Mode: WhatsApp Web click-to-chat
  const waUrl = buildWaMeUrl(normalizedPhone, messageText);
  await shell.openExternal(waUrl);
  shell.showItemInFolder(pdfPath);

  const log = createWhatsAppMessageLog({
    bill_id: bill.id,
    customer_id: bill.customer_id,
    customer_name: bill.customer_name,
    whatsapp_number: normalizedPhone,
    bill_number: bill.bill_number,
    message_type: 'WEB_HANDOFF',
    mode: 'WEB',
    idempotency_key: idempotencyKey,
    status: 'MANUAL_HANDOFF',
    pdf_path: pdfPath
  });

  return {
    ok: true,
    mode: 'WEB',
    status: 'MANUAL_HANDOFF',
    message: `WhatsApp Web opened with prefilled message. Please attach the PDF from "${pdfPath}" and press Send manually.`,
    pdfPath,
    record: log
  };
}

export async function retryWhatsAppMessage(messageId: number): Promise<SendBillWhatsAppResult> {
  const existing = getWhatsAppMessageById(messageId);
  if (!existing.bill_id) {
    throw new Error('Cannot retry message without a linked bill.');
  }
  const { bill } = getBillDetails(existing.bill_id);
  const pdfPath = existing.pdf_path || getSharedPdfPath(bill.bill_number);
  if (!fs.existsSync(pdfPath)) {
    await exportBillPdfToPath(bill.id, 'A4', pdfPath);
  }

  const messageText = buildMessageForBill(bill.bill_number, bill.total_paise, 'en');
  if (existing.mode === 'WEB') {
    const waUrl = buildWaMeUrl(existing.whatsapp_number, messageText);
    await shell.openExternal(waUrl);
    shell.showItemInFolder(pdfPath);
    return {
      ok: true,
      mode: 'WEB',
      status: 'MANUAL_HANDOFF',
      message: `WhatsApp Web reopened. Attach "${pdfPath}" and press Send manually.`,
      pdfPath,
      record: existing
    };
  }

  return dispatchCloudSend(existing, pdfPath, messageText);
}

export async function syncWhatsAppStatuses() {
  const shop = getShop();
  const serverUrl = (shop.whatsapp_server_url || shop.license_server_url || 'http://localhost:4100').replace(
    /\/+$/,
    ''
  );
  try {
    const res = await fetch(`${serverUrl}/whatsapp/statuses`);
    if (res.ok) {
      const json = (await res.json()) as {
        statuses?: Array<{
          provider_message_id: string;
          status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
          error_details?: string;
        }>;
      };
      if (Array.isArray(json.statuses) && json.statuses.length > 0) {
        applyWebhookStatusUpdates(json.statuses);
      }
    }
  } catch {
    // Offline or server unreachable; return local DB rows as-is
  }
  return listWhatsAppMessages(100);
}
