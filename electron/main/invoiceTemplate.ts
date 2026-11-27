import { summarizeExchangeByMetal } from '@shared/exchange';
import type {
  Bill,
  BillItem,
  OldJewelleryItem,
  OldJewelleryVoucher,
  PrintTemplate,
  Quotation,
  QuotationItem,
  ShopInfo
} from '@shared/types';
import { formatMgAsGrams, formatPaiseAsInr } from '@shared/units';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderA4Html(
  bill: Bill,
  items: BillItem[],
  shop: ShopInfo,
  oldJewelleryItems: OldJewelleryItem[] = []
): string {
  const exchangeCreditPaise = bill.exchange_credit_paise ?? 0;
  const advanceCreditPaise = bill.advance_credit_paise ?? 0;
  const netPayablePaise =
    exchangeCreditPaise > 0 || advanceCreditPaise > 0
      ? (bill.net_payable_paise ?? bill.total_paise)
      : bill.total_paise;
  const metalSummary = summarizeExchangeByMetal(oldJewelleryItems);
  const oldRowsHtml = oldJewelleryItems
    .map((ex, idx) => {
      const effRate = ex.effective_rate_per_gram_paise || ex.rate_per_gram_paise;
      const grossVal = ex.gross_value_paise || ex.credit_paise + ex.deduction_paise;
      const dedLabel =
        ex.deduction_type === 'PERCENT'
          ? `${(ex.deduction_value / 100).toFixed(2)}% (-${formatPaiseAsInr(ex.deduction_paise)})`
          : `-${formatPaiseAsInr(ex.deduction_paise)}`;
      return `
      <tr>
        <td>${idx + 1}</td>
        <td>
          <strong>${escapeHtml(ex.description)}</strong>
          ${ex.notes ? `<div class="sub">${escapeHtml(ex.notes)}</div>` : ''}
        </td>
        <td>${escapeHtml(ex.metal_type)}</td>
        <td>${escapeHtml(ex.purity)}</td>
        <td class="num mono">${formatMgAsGrams(ex.gross_weight_mg, false)}</td>
        <td class="num mono">${formatMgAsGrams(ex.stone_weight_mg, false)}</td>
        <td class="num mono"><strong>${formatMgAsGrams(ex.net_weight_mg, false)}</strong></td>
        <td class="num mono">${formatPaiseAsInr(effRate)}</td>
        <td class="num mono">${formatPaiseAsInr(grossVal)}</td>
        <td class="num mono">${dedLabel}</td>
        <td class="num mono"><strong>${formatPaiseAsInr(ex.credit_paise)}</strong></td>
      </tr>`;
    })
    .join('');
  const rowsHtml = items
    .map(
      (item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>
          <strong>${escapeHtml(item.item_name)}</strong>
          <div class="sub">${escapeHtml(item.metal_type)} ${escapeHtml(item.purity)}${
            item.huid ? ` • HUID: ${escapeHtml(item.huid)}` : ''
          }</div>
        </td>
        <td class="mono">${escapeHtml(item.hsn_code)}</td>
        <td class="num mono">${formatMgAsGrams(item.gross_weight_mg, false)}</td>
        <td class="num mono">${formatMgAsGrams(item.stone_weight_mg, false)}</td>
        <td class="num mono"><strong>${formatMgAsGrams(item.net_weight_mg, false)}</strong></td>
        <td class="num mono">${formatPaiseAsInr(item.rate_per_gram_paise * 10)}</td>
        <td class="num mono">${formatPaiseAsInr(item.making_charge_paise)}</td>
        <td class="num mono"><strong>${formatPaiseAsInr(item.line_total_paise)}</strong></td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(bill.bill_number)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif;
      color: #1c1917;
      font-size: 12px;
      margin: 0;
      padding: 0;
    }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #1c1917; padding-bottom: 10px; margin-bottom: 12px; }
    .shop-name { font-size: 20px; font-weight: 700; margin: 0 0 4px 0; }
    .muted { color: #57534e; font-size: 11px; }
    .meta { text-align: right; }
    .bill-title { font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .customer-box { background: #fafaf9; border: 1px solid #e7e5e4; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; display: flex; justify-content: space-between; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th { background: #f5f5f4; border-top: 1px solid #d6d3d1; border-bottom: 1px solid #d6d3d1; padding: 6px 5px; font-size: 10px; text-transform: uppercase; text-align: left; }
    td { border-bottom: 1px solid #e7e5e4; padding: 7px 5px; vertical-align: top; }
    th.num, td.num { text-align: right; }
    .mono { font-variant-numeric: tabular-nums; }
    .sub { font-size: 10px; color: #57534e; margin-top: 2px; }
    .summary-wrap { display: flex; justify-content: flex-end; }
    .summary { width: 280px; border: 1px solid #d6d3d1; border-radius: 6px; padding: 10px 12px; }
    .summary-row { display: flex; justify-content: space-between; padding: 3px 0; }
    .summary-total { border-top: 1px solid #1c1917; margin-top: 6px; padding-top: 6px; font-size: 14px; font-weight: 700; }
    .footer { margin-top: 24px; border-top: 1px dashed #d6d3d1; padding-top: 10px; display: flex; justify-content: space-between; font-size: 11px; color: #57534e; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="shop-name">${escapeHtml(shop.name)}</h1>
      <div class="muted">${escapeHtml(shop.address || '')}</div>
      <div class="muted">Phone: ${escapeHtml(shop.phone || '—')}${shop.gstin ? ` • GSTIN: ${escapeHtml(shop.gstin)}` : ''}</div>
    </div>
    <div class="meta">
      <div class="bill-title">Tax Invoice (${escapeHtml(bill.bill_type)})</div>
      <div>Bill No: <strong>${escapeHtml(bill.bill_number)}</strong></div>
      <div class="muted">Date: ${escapeHtml(bill.created_at)}</div>
    </div>
  </div>

  <div class="customer-box">
    <div>
      <div class="muted">Billed To</div>
      <strong>${escapeHtml(bill.customer_name)}</strong>
      <div class="muted">${escapeHtml(bill.customer_phone || '')}</div>
    </div>
    <div class="meta">
      <div class="muted">Payment Mode</div>
      <strong>${escapeHtml(bill.payment_mode)}</strong>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Particulars</th>
        <th>HSN</th>
        <th class="num">Gross (g)</th>
        <th class="num">Stone (g)</th>
        <th class="num">Net (g)</th>
        <th class="num">Rate/10g</th>
        <th class="num">Making</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="summary-wrap">
    <div class="summary">
      <div class="summary-row"><span>Subtotal</span><span class="mono">${formatPaiseAsInr(bill.subtotal_paise)}</span></div>
      <div class="summary-row"><span>Discount</span><span class="mono">-${formatPaiseAsInr(bill.discount_paise)}</span></div>
      ${
        bill.igst_paise > 0
          ? `<div class="summary-row"><span>IGST</span><span class="mono">${formatPaiseAsInr(bill.igst_paise)}</span></div>`
          : `<div class="summary-row"><span>CGST</span><span class="mono">${formatPaiseAsInr(bill.cgst_paise)}</span></div>
             <div class="summary-row"><span>SGST</span><span class="mono">${formatPaiseAsInr(bill.sgst_paise)}</span></div>`
      }
      <div class="summary-row summary-total"><span>New Jewellery Total</span><span class="mono">${formatPaiseAsInr(bill.total_paise)}</span></div>
      ${
        exchangeCreditPaise > 0
          ? `<div class="summary-row"><span>Total Exchange Credit</span><span class="mono">-${formatPaiseAsInr(exchangeCreditPaise)}</span></div>`
          : ''
      }
      ${
        advanceCreditPaise > 0
          ? `<div class="summary-row"><span>Other Credits</span><span class="mono">-${formatPaiseAsInr(advanceCreditPaise)}</span></div>`
          : ''
      }
      ${
        exchangeCreditPaise > 0 || advanceCreditPaise > 0
          ? `<div class="summary-row summary-total"><span>Final Amount Payable</span><span class="mono">${formatPaiseAsInr(netPayablePaise)}</span></div>`
          : ''
      }
      ${
        metalSummary.length > 0
          ? `<div style="margin-top:6px; font-size:10px; color:#57534e;">
               ${metalSummary
                 .map(
                   (m) =>
                     `<div>${escapeHtml(m.metal_type)} Exchange (${m.count}, ${formatMgAsGrams(m.total_net_weight_mg)}): -${formatPaiseAsInr(m.total_credit_paise)}</div>`
                 )
                 .join('')}
             </div>`
          : ''
      }
      <div class="summary-row"><span>Amount Paid</span><span class="mono">${formatPaiseAsInr(bill.paid_paise)}</span></div>
      <div class="summary-row"><span>Balance Due</span><span class="mono">${formatPaiseAsInr(bill.balance_paise)}</span></div>
    </div>
  </div>

  ${
    oldJewelleryItems.length > 0
      ? `<div style="margin-top: 14px;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; margin-bottom: 6px;">Old Jewellery Exchange</div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Description</th>
                <th>Metal</th>
                <th>Purity</th>
                <th class="num">Gross (g)</th>
                <th class="num">Stone (g)</th>
                <th class="num">Net (g)</th>
                <th class="num">Exch. Rate</th>
                <th class="num">Gross Value</th>
                <th class="num">Deduction</th>
                <th class="num">Final Credit</th>
              </tr>
            </thead>
            <tbody>${oldRowsHtml}</tbody>
          </table>
        </div>`
      : ''
  }

  <div class="footer">
    <span>धन्यवाद • Thank you for your business!</span>
    <span>Authorised Signatory</span>
  </div>
</body>
</html>`;
}

function renderThermal80mmHtml(
  bill: Bill,
  items: BillItem[],
  shop: ShopInfo,
  oldJewelleryItems: OldJewelleryItem[] = []
): string {
  const exchangeCreditPaise = bill.exchange_credit_paise ?? 0;
  const advanceCreditPaise = bill.advance_credit_paise ?? 0;
  const netPayablePaise =
    exchangeCreditPaise > 0 || advanceCreditPaise > 0
      ? (bill.net_payable_paise ?? bill.total_paise)
      : bill.total_paise;
  const metalSummary = summarizeExchangeByMetal(oldJewelleryItems);
  const rowsHtml = items
    .map(
      (item) => `
      <div class="item">
        <div class="row"><strong>${escapeHtml(item.item_name)}</strong><span>${formatPaiseAsInr(item.line_total_paise)}</span></div>
        <div class="sub">${escapeHtml(item.metal_type)} ${escapeHtml(item.purity)} • Net ${formatMgAsGrams(item.net_weight_mg)} • Mk ${formatPaiseAsInr(item.making_charge_paise)}</div>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(bill.bill_number)}</title>
  <style>
    @page { size: 80mm auto; margin: 3mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif;
      width: 72mm;
      margin: 0 auto;
      font-size: 11px;
      color: #000;
    }
    .center { text-align: center; }
    .shop { font-size: 14px; font-weight: 700; }
    .sub { font-size: 9.5px; color: #333; }
    .hr { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
    .item { margin-bottom: 5px; }
    .total { font-size: 13px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="center">
    <div class="shop">${escapeHtml(shop.name)}</div>
    ${shop.address ? `<div class="sub">${escapeHtml(shop.address)}</div>` : ''}
    ${shop.phone ? `<div class="sub">Ph: ${escapeHtml(shop.phone)}</div>` : ''}
    ${shop.gstin ? `<div class="sub">GSTIN: ${escapeHtml(shop.gstin)}</div>` : ''}
  </div>
  <div class="hr"></div>
  <div class="row"><span>Bill: <strong>${escapeHtml(bill.bill_number)}</strong></span><span>${escapeHtml(bill.created_at.slice(0, 10))}</span></div>
  <div>Cust: <strong>${escapeHtml(bill.customer_name)}</strong> ${bill.customer_phone ? `(${escapeHtml(bill.customer_phone)})` : ''}</div>
  <div class="hr"></div>
  ${rowsHtml}
  <div class="hr"></div>
  <div class="row"><span>Subtotal</span><span>${formatPaiseAsInr(bill.subtotal_paise)}</span></div>
  ${bill.discount_paise > 0 ? `<div class="row"><span>Discount</span><span>-${formatPaiseAsInr(bill.discount_paise)}</span></div>` : ''}
  <div class="row"><span>GST</span><span>${formatPaiseAsInr(bill.cgst_paise + bill.sgst_paise + bill.igst_paise)}</span></div>
  <div class="row total"><span>TOTAL</span><span>${formatPaiseAsInr(bill.total_paise)}</span></div>
  ${
    exchangeCreditPaise > 0
      ? `<div class="row"><span>Old Exchange (${oldJewelleryItems.length})</span><span>-${formatPaiseAsInr(exchangeCreditPaise)}</span></div>
         ${metalSummary
           .map(
             (m) =>
               `<div class="row sub"><span>${escapeHtml(m.metal_type)} (${m.count}, ${formatMgAsGrams(m.total_net_weight_mg)})</span><span>-${formatPaiseAsInr(m.total_credit_paise)}</span></div>`
           )
           .join('')}`
      : ''
  }
  ${
    advanceCreditPaise > 0
      ? `<div class="row"><span>Advance Credit</span><span>-${formatPaiseAsInr(advanceCreditPaise)}</span></div>`
      : ''
  }
  ${
    exchangeCreditPaise > 0 || advanceCreditPaise > 0
      ? `<div class="row total"><span>FINAL PAYABLE</span><span>${formatPaiseAsInr(netPayablePaise)}</span></div>`
      : ''
  }
  <div class="row"><span>Paid (${escapeHtml(bill.payment_mode)})</span><span>${formatPaiseAsInr(bill.paid_paise)}</span></div>
  <div class="row"><span>Balance</span><span>${formatPaiseAsInr(bill.balance_paise)}</span></div>
  <div class="hr"></div>
  <div class="center sub">धन्यवाद • Thank You!</div>
</body>
</html>`;
}

export function renderInvoiceHtml(
  bill: Bill,
  items: BillItem[],
  shop: ShopInfo,
  template: PrintTemplate,
  oldJewelleryItems: OldJewelleryItem[] = []
): string {
  return template === 'A4'
    ? renderA4Html(bill, items, shop, oldJewelleryItems)
    : renderThermal80mmHtml(bill, items, shop, oldJewelleryItems);
}

export function renderQuotationA4Html(
  quotation: Quotation,
  items: QuotationItem[],
  shop: ShopInfo
): string {
  const rowsHtml = items
    .map(
      (item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>
          <strong>${escapeHtml(item.description)}</strong>
          <div class="sub">${escapeHtml(item.metal)} ${escapeHtml(item.purity)}</div>
        </td>
        <td class="num mono">${formatMgAsGrams(item.est_weight_mg, false)}</td>
        <td class="num mono">${formatPaiseAsInr(item.rate_per_10g_paise)}</td>
        <td class="num mono">${formatPaiseAsInr(item.making_paise)}</td>
        <td class="num mono"><strong>${formatPaiseAsInr(item.amount_paise)}</strong></td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(quotation.quote_no)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif; color: #1c1917; font-size: 12px; margin: 0; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #1c1917; padding-bottom: 10px; margin-bottom: 12px; }
    .shop-name { font-size: 20px; font-weight: 700; margin: 0 0 4px 0; }
    .muted { color: #57534e; font-size: 11px; }
    .meta { text-align: right; }
    .bill-title { font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #b45309; }
    .customer-box { background: #fafaf9; border: 1px solid #e7e5e4; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; display: flex; justify-content: space-between; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th { background: #f5f5f4; border-top: 1px solid #d6d3d1; border-bottom: 1px solid #d6d3d1; padding: 6px 5px; font-size: 10px; text-transform: uppercase; text-align: left; }
    td { border-bottom: 1px solid #e7e5e4; padding: 7px 5px; vertical-align: top; }
    th.num, td.num { text-align: right; }
    .mono { font-variant-numeric: tabular-nums; }
    .sub { font-size: 10px; color: #57534e; margin-top: 2px; }
    .bottom-grid { display: flex; justify-content: space-between; gap: 16px; }
    .terms { flex: 1; border: 1px solid #e7e5e4; border-radius: 6px; padding: 10px 12px; font-size: 11px; color: #44403c; }
    .summary { width: 280px; border: 1px solid #d6d3d1; border-radius: 6px; padding: 10px 12px; }
    .summary-row { display: flex; justify-content: space-between; padding: 3px 0; }
    .summary-total { border-top: 1px solid #1c1917; margin-top: 6px; padding-top: 6px; font-size: 14px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="shop-name">${escapeHtml(shop.name)}</h1>
      <div class="muted">${escapeHtml(shop.address || '')}</div>
      <div class="muted">Phone: ${escapeHtml(shop.phone || '—')}${shop.gstin ? ` • GSTIN: ${escapeHtml(shop.gstin)}` : ''}</div>
    </div>
    <div class="meta">
      <div class="bill-title">QUOTATION</div>
      <div>Quote No: <strong>${escapeHtml(quotation.quote_no)}</strong></div>
      <div class="muted">Date: ${escapeHtml(quotation.date)} • Valid Till: <strong>${escapeHtml(quotation.valid_till)}</strong></div>
    </div>
  </div>

  <div class="customer-box">
    <div>
      <div class="muted">Prepared For</div>
      <strong>${escapeHtml(quotation.customer_name)}</strong>
      <div class="muted">${escapeHtml(quotation.customer_phone || '')}</div>
    </div>
    <div class="meta">
      <div class="muted">Status</div>
      <strong>${escapeHtml(quotation.status)}</strong>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Description</th>
        <th class="num">Est. Wt (g)</th>
        <th class="num">Rate/10g</th>
        <th class="num">Making</th>
        <th class="num">Est. Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="bottom-grid">
    <div class="terms">
      <strong>Terms &amp; Conditions:</strong>
      <div style="margin-top:4px; white-space: pre-line;">${escapeHtml(
        quotation.terms ||
          '1. Metal rates are subject to market change after validity date.\n2. Final weight and making charges will be calculated on actuals at billing.\n3. Advance booking amount is adjustable against the final bill.'
      )}</div>
    </div>
    <div class="summary">
      <div class="summary-row"><span>Subtotal</span><span class="mono">${formatPaiseAsInr(quotation.subtotal_paise)}</span></div>
      <div class="summary-row"><span>Discount</span><span class="mono">-${formatPaiseAsInr(quotation.discount_paise)}</span></div>
      ${
        quotation.igst_paise > 0
          ? `<div class="summary-row"><span>IGST</span><span class="mono">${formatPaiseAsInr(quotation.igst_paise)}</span></div>`
          : `<div class="summary-row"><span>CGST</span><span class="mono">${formatPaiseAsInr(quotation.cgst_paise)}</span></div>
             <div class="summary-row"><span>SGST</span><span class="mono">${formatPaiseAsInr(quotation.sgst_paise)}</span></div>`
      }
      <div class="summary-row summary-total"><span>Est. Total</span><span class="mono">${formatPaiseAsInr(quotation.total_paise)}</span></div>
      ${
        quotation.advance_paise > 0
          ? `<div class="summary-row"><span>Booking Advance</span><span class="mono">${formatPaiseAsInr(quotation.advance_paise)}</span></div>`
          : ''
      }
    </div>
  </div>
</body>
</html>`;
}

export function renderOldJewelleryVoucherHtml(
  v: OldJewelleryVoucher,
  shop: ShopInfo
): string {
  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(v.voucher_no)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif; color: #1c1917; font-size: 12px; margin: 0; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #d97706; padding-bottom: 10px; margin-bottom: 14px; }
    .shop-name { font-size: 18px; font-weight: 700; }
    .muted { color: #57534e; font-size: 11px; }
    .box { border: 1px solid #e7e5e4; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; background: #fafaf9; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th, td { border-bottom: 1px solid #e7e5e4; padding: 7px 6px; text-align: left; }
    th { background: #f5f5f4; font-size: 10px; text-transform: uppercase; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .summary { width: 280px; margin-left: auto; border: 1px solid #d6d3d1; border-radius: 6px; padding: 10px 12px; }
    .row { display: flex; justify-content: space-between; padding: 3px 0; }
    .total { border-top: 1px solid #1c1917; margin-top: 5px; padding-top: 5px; font-weight: 700; font-size: 13px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="shop-name">${escapeHtml(shop.name)}</div>
      <div class="muted">${escapeHtml(shop.address || '')} ${shop.phone ? `• ${escapeHtml(shop.phone)}` : ''}</div>
    </div>
    <div style="text-align:right">
      <div style="font-weight:700; text-transform:uppercase;">Old Jewellery Purchase Voucher (${escapeHtml(v.voucher_type)})</div>
      <div>Voucher No: <strong>${escapeHtml(v.voucher_no)}</strong></div>
      <div class="muted">Date: ${escapeHtml(v.voucher_date)}</div>
    </div>
  </div>
  <div class="box">
    <strong>Customer:</strong> ${escapeHtml(v.customer_name)} ${v.customer_phone ? `(${escapeHtml(v.customer_phone)})` : ''}
    ${v.notes ? `<div class="muted" style="margin-top:4px;">Notes: ${escapeHtml(v.notes)}</div>` : ''}
  </div>
  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th>Metal / Purity</th>
        <th class="num">Gross (g)</th>
        <th class="num">Stone + Ded (g)</th>
        <th class="num">Net (g)</th>
        <th class="num">Eff. Rate/g</th>
        <th class="num">Deduction</th>
        <th class="num">Final Value</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escapeHtml(v.description)}</td>
        <td>${escapeHtml(v.metal_type)} ${escapeHtml(v.purity)}</td>
        <td class="num">${formatMgAsGrams(v.gross_weight_mg, false)}</td>
        <td class="num">${formatMgAsGrams(v.stone_weight_mg + v.other_deduction_weight_mg, false)}</td>
        <td class="num"><strong>${formatMgAsGrams(v.net_weight_mg, false)}</strong></td>
        <td class="num">${formatPaiseAsInr(v.effective_rate_per_gram_paise)}</td>
        <td class="num">-${formatPaiseAsInr(v.deduction_paise)}</td>
        <td class="num"><strong>${formatPaiseAsInr(v.final_value_paise)}</strong></td>
      </tr>
    </tbody>
  </table>
  <div class="summary">
    <div class="row"><span>Payment Mode</span><span>${escapeHtml(v.payment_mode)}</span></div>
    <div class="row total"><span>Final Purchase Value</span><span>${formatPaiseAsInr(v.final_value_paise)}</span></div>
    <div class="row"><span>Paid Amount</span><span>${formatPaiseAsInr(v.paid_paise)}</span></div>
    <div class="row"><span>Pending Amount</span><span>${formatPaiseAsInr(v.pending_paise)}</span></div>
  </div>
</body>
</html>`;
}
