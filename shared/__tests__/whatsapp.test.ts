import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildWaMeUrl,
  DEFAULT_WHATSAPP_TEMPLATE_EN,
  DEFAULT_WHATSAPP_TEMPLATE_HI,
  normalizeIndianWhatsApp,
  renderThankYouMessage
} from '../whatsapp';
import {
  getTrackedStatuses,
  processMetaWebhookPayload,
  sendInvoiceViaCloudApi,
  verifyMetaWebhook
  // @ts-expect-error ESM JS server module tested directly
} from '../../license-server/whatsapp.mjs';

const tempDirs: string[] = [];

function makeTempStoreFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwl-wa-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'wa-store.json');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('WhatsApp +91 validation, templates & wa.me links', () => {
  it('validates and normalizes Indian mobile numbers to +91XXXXXXXXXX', () => {
    expect(normalizeIndianWhatsApp('9876543210')).toBe('+919876543210');
    expect(normalizeIndianWhatsApp('+91 98765-43210')).toBe('+919876543210');
    expect(normalizeIndianWhatsApp('09876543210')).toBe('+919876543210');
    expect(normalizeIndianWhatsApp('919876543210')).toBe('+919876543210');

    expect(() => normalizeIndianWhatsApp('1234567890')).toThrow();
    expect(() => normalizeIndianWhatsApp('98765')).toThrow();
  });

  it('renders English and Hindi thank-you templates and wa.me URL', () => {
    const enMsg = renderThankYouMessage(DEFAULT_WHATSAPP_TEMPLATE_EN, {
      bill_no: 'INV-0001',
      total_amount: '₹1,00,186.04'
    });
    expect(enMsg).toContain('B.S Jewellers');
    expect(enMsg).toContain('Bill Number: INV-0001');
    expect(enMsg).toContain('Purchase Amount: ₹1,00,186.04');

    const hiMsg = renderThankYouMessage(DEFAULT_WHATSAPP_TEMPLATE_HI, {
      bill_no: 'INV-0001',
      total_amount: '₹1,00,186.04'
    });
    expect(hiMsg).toContain('बिल नंबर: INV-0001');

    const url = buildWaMeUrl('+919876543210', enMsg);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
  });
});

describe('WhatsApp Cloud API backend: media upload, idempotency & webhooks', () => {
  it('uploads PDF, sends document, deduplicates retries, and processes webhook statuses', async () => {
    const storeFile = makeTempStoreFile();
    let apiCalls = 0;

    const mockFetch = async (url: string) => {
      apiCalls++;
      if (url.endsWith('/media')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'media-123' })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: 'wamid.ABC123' }] })
      };
    };

    const payload = {
      to: '+919876543210',
      filename: 'INV-0001.pdf',
      pdf_base64: Buffer.from('%PDF-1.4 test').toString('base64'),
      thank_you_message: 'Thank you!',
      idempotency_key: 'wa-INV-0001-key1'
    };

    const first = await sendInvoiceViaCloudApi({
      storeFile,
      payload,
      token: 'test-token',
      phoneNumberId: '123456',
      fetchFn: mockFetch
    });
    expect(first.ok).toBe(true);
    expect(first.provider_message_id).toBe('wamid.ABC123');
    expect(apiCalls).toBe(2); // 1 media upload + 1 document send

    // Safe retry with same idempotency_key must NOT call Meta API again
    const retry = await sendInvoiceViaCloudApi({
      storeFile,
      payload,
      token: 'test-token',
      phoneNumberId: '123456',
      fetchFn: mockFetch
    });
    expect(retry.ok).toBe(true);
    expect(retry.deduplicated).toBe(true);
    expect(apiCalls).toBe(2);

    // Webhook verification
    const verifyOk = verifyMetaWebhook(
      new URL('http://localhost/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=sec&hub.challenge=999'),
      'sec'
    );
    expect(verifyOk).toEqual({ ok: true, challenge: '999' });

    // Webhook delivery & read updates
    processMetaWebhookPayload(storeFile, {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'wamid.ABC123', status: 'delivered' }]
              }
            }
          ]
        }
      ]
    });
    let tracked = getTrackedStatuses(storeFile);
    expect(tracked[0].status).toBe('DELIVERED');

    processMetaWebhookPayload(storeFile, {
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: 'wamid.ABC123', status: 'read' }]
              }
            }
          ]
        }
      ]
    });
    tracked = getTrackedStatuses(storeFile);
    expect(tracked[0].status).toBe('READ');
  });
});
