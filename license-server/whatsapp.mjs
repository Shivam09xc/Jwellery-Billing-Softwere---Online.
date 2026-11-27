import fs from 'node:fs';
import path from 'node:path';

function readStore(storeFile) {
  if (!fs.existsSync(storeFile)) {
    return { idempotency: {}, statuses: {} };
  }
  return JSON.parse(fs.readFileSync(storeFile, 'utf8'));
}

function writeStore(storeFile, data) {
  fs.mkdirSync(path.dirname(storeFile), { recursive: true });
  fs.writeFileSync(storeFile, JSON.stringify(data, null, 2), 'utf8');
}

export function verifyMetaWebhook(url, verifyToken) {
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode === 'subscribe' && verifyToken && token === verifyToken) {
    return { ok: true, challenge: challenge || '' };
  }
  return { ok: false };
}

export function processMetaWebhookPayload(storeFile, body) {
  const store = readStore(storeFile);
  const updated = [];
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        const msgId = st?.id;
        if (!msgId) continue;
        const rawStatus = String(st.status || '').toUpperCase();
        const mappedStatus =
          rawStatus === 'SENT' ||
          rawStatus === 'DELIVERED' ||
          rawStatus === 'READ' ||
          rawStatus === 'FAILED'
            ? rawStatus
            : null;
        if (!mappedStatus) continue;
        const errMsg = Array.isArray(st.errors) && st.errors[0]?.message ? st.errors[0].message : '';
        store.statuses[msgId] = {
          provider_message_id: msgId,
          status: mappedStatus,
          error_details: errMsg,
          updated_at: new Date().toISOString()
        };
        updated.push(store.statuses[msgId]);
      }
    }
  }
  writeStore(storeFile, store);
  return updated;
}

export function getTrackedStatuses(storeFile) {
  const store = readStore(storeFile);
  return Object.values(store.statuses || {});
}

export async function sendInvoiceViaCloudApi({
  storeFile,
  payload,
  token = process.env.WHATSAPP_TOKEN || '',
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  fetchFn = fetch
}) {
  const {
    to,
    filename,
    pdf_base64,
    thank_you_message,
    template_name,
    template_language = 'en',
    template_params = [],
    idempotency_key
  } = payload || {};

  if (!to || !pdf_base64 || !idempotency_key) {
    return {
      ok: false,
      statusCode: 400,
      error: 'to, pdf_base64, and idempotency_key are required.'
    };
  }

  const store = readStore(storeFile);
  const existing = store.idempotency[idempotency_key];
  if (existing && existing.ok) {
    return { ok: true, statusCode: 200, deduplicated: true, ...existing };
  }

  if (!token || !phoneNumberId) {
    return {
      ok: false,
      statusCode: 503,
      error: 'WhatsApp Cloud API credentials (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID) are not configured on the server.'
    };
  }

  const graphBase = `https://graph.facebook.com/v21.0/${phoneNumberId}`;
  const toDigits = String(to).replace(/[^\d]/g, '');

  // 1. Upload PDF as media
  const pdfBuffer = Buffer.from(pdf_base64, 'base64');
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', 'application/pdf');
  form.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), filename || 'invoice.pdf');

  const mediaRes = await fetchFn(`${graphBase}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
  const mediaJson = await mediaRes.json();
  if (!mediaRes.ok || !mediaJson.id) {
    return {
      ok: false,
      statusCode: 502,
      error: mediaJson?.error?.message || `Media upload failed (HTTP ${mediaRes.status})`
    };
  }

  // 2. Send PDF document message
  const docRes = await fetchFn(`${graphBase}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: toDigits,
      type: 'document',
      document: {
        id: mediaJson.id,
        filename: filename || 'invoice.pdf',
        caption: thank_you_message || ''
      }
    })
  });
  const docJson = await docRes.json();
  if (!docRes.ok || !docJson.messages?.[0]?.id) {
    return {
      ok: false,
      statusCode: 502,
      error: docJson?.error?.message || `Document send failed (HTTP ${docRes.status})`
    };
  }

  const providerMessageId = docJson.messages[0].id;

  // 3. Optional approved utility template follow-up when configured
  if (template_name) {
    await fetchFn(`${graphBase}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'template',
        template: {
          name: template_name,
          language: { code: template_language },
          components:
            template_params.length > 0
              ? [
                  {
                    type: 'body',
                    parameters: template_params.map((text) => ({ type: 'text', text: String(text) }))
                  }
                ]
              : []
        }
      })
    });
  }

  const record = {
    ok: true,
    provider_message_id: providerMessageId,
    media_id: mediaJson.id,
    status: 'SENT'
  };
  store.idempotency[idempotency_key] = record;
  store.statuses[providerMessageId] = {
    provider_message_id: providerMessageId,
    status: 'SENT',
    error_details: '',
    updated_at: new Date().toISOString()
  };
  writeStore(storeFile, store);

  return { statusCode: 200, ...record };
}
