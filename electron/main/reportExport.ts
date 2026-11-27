import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import * as XLSX from 'xlsx';
import type { ReportFilter, ReportResult, ShopInfo } from '@shared/types';
import { getShop } from './db';
import { generateReport } from './reports';

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildReportFilename(report: ReportResult, ext: string): string {
  const slug = report.reportType.toLowerCase().replaceAll('_', '-');
  const range =
    report.startDate && report.endDate
      ? `${report.startDate}-to-${report.endDate}`
      : 'all-dates';
  return `${slug}-${range}.${ext}`;
}

export function renderReportHtml(report: ReportResult, shop: ShopInfo): string {
  const summaryHtml = report.summaryMetrics
    .map(
      (m) => `
      <div class="metric">
        <div class="metric-label">${escapeHtml(m.label)}</div>
        <div class="metric-value">${escapeHtml(m.value)}</div>
      </div>`
    )
    .join('');

  const headerCells = report.columns
    .map(
      (c) =>
        `<th class="${c.align === 'right' ? 'right' : 'left'}">${escapeHtml(c.label)}</th>`
    )
    .join('');

  const bodyRows =
    report.rows.length === 0
      ? `<tr><td colspan="${report.columns.length}" class="empty">No records found for selected filters.</td></tr>`
      : report.rows
          .map(
            (row) => `<tr>${report.columns
              .map(
                (c) =>
                  `<td class="${c.align === 'right' ? 'right' : 'left'}">${escapeHtml(
                    row[c.key] ?? '-'
                  )}</td>`
              )
              .join('')}</tr>`
          )
          .join('');

  const totalsHtml = report.totalsRow
    ? `<tfoot><tr>${report.columns
        .map(
          (c) =>
            `<td class="${c.align === 'right' ? 'right' : 'left'}">${escapeHtml(
              report.totalsRow?.[c.key] ?? ''
            )}</td>`
        )
        .join('')}</tr></tfoot>`
    : '';

  const noticeHtml = report.profitNotice
    ? `<div class="notice">${escapeHtml(report.profitNotice)}</div>`
    : '';

  const dateLabel =
    report.startDate || report.endDate
      ? `${report.startDate || 'Start'} to ${report.endDate || 'Present'}`
      : 'All Dates';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(report.title)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      color: #1c1917;
      margin: 0;
      padding: 16px;
      font-size: 11px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #d97706;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .shop-name { font-size: 16px; font-weight: 700; color: #1c1917; }
    .shop-meta { font-size: 10px; color: #57534e; margin-top: 2px; }
    .report-title { font-size: 15px; font-weight: 700; text-align: right; }
    .report-meta { font-size: 10px; color: #57534e; text-align: right; margin-top: 2px; }
    .metrics {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }
    .metric {
      border: 1px solid #e7e5e4;
      border-radius: 6px;
      padding: 6px 10px;
      min-width: 120px;
      background: #fafaf9;
    }
    .metric-label { font-size: 9px; text-transform: uppercase; color: #78716c; }
    .metric-value { font-size: 13px; font-weight: 700; margin-top: 2px; }
    .notice {
      border: 1px solid #fcd34d;
      background: #fffbeb;
      color: #78350f;
      padding: 7px 10px;
      border-radius: 6px;
      font-size: 10px;
      margin-bottom: 12px;
    }
    table { width: 100%; border-collapse: collapse; }
    th, td {
      border-bottom: 1px solid #e7e5e4;
      padding: 5px 6px;
      vertical-align: top;
    }
    th {
      background: #f5f5f4;
      font-size: 9px;
      text-transform: uppercase;
      color: #57534e;
      border-top: 1px solid #d6d3d1;
      border-bottom: 1px solid #d6d3d1;
    }
    tfoot td {
      font-weight: 700;
      background: #fafaf9;
      border-top: 2px solid #a8a29e;
      border-bottom: 2px solid #a8a29e;
    }
    .left { text-align: left; }
    .right { text-align: right; font-variant-numeric: tabular-nums; }
    .empty { text-align: center; color: #78716c; padding: 18px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="shop-name">${escapeHtml(shop.name)}</div>
      <div class="shop-meta">${escapeHtml(shop.address)} ${shop.phone ? `| Ph: ${escapeHtml(shop.phone)}` : ''}</div>
      ${shop.gstin ? `<div class="shop-meta">GSTIN: ${escapeHtml(shop.gstin)}</div>` : ''}
    </div>
    <div>
      <div class="report-title">${escapeHtml(report.title)}</div>
      <div class="report-meta">Period: ${escapeHtml(dateLabel)} | Records: ${report.transactionCount}</div>
    </div>
  </div>
  <div class="metrics">${summaryHtml}</div>
  ${noticeHtml}
  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
    ${totalsHtml}
  </table>
</body>
</html>`;
}

async function createHiddenReportWindow(html: string): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1100,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  return win;
}

export async function exportReportExcel(
  filter: ReportFilter
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
  const report = generateReport(filter);
  const saveResult = await dialog.showSaveDialog({
    title: `Export ${report.title} (Excel)`,
    defaultPath: path.join(app.getPath('documents'), buildReportFilename(report, 'xlsx')),
    filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  const aoa: Array<Array<string | number>> = [
    [report.title],
    [
      'Period',
      report.startDate || report.endDate
        ? `${report.startDate || 'Start'} to ${report.endDate || 'Present'}`
        : 'All Dates',
      'Transactions',
      report.transactionCount
    ],
    []
  ];

  if (report.summaryMetrics.length > 0) {
    aoa.push(report.summaryMetrics.map((m) => m.label));
    aoa.push(report.summaryMetrics.map((m) => m.value));
    aoa.push([]);
  }

  if (report.profitNotice) {
    aoa.push([report.profitNotice]);
    aoa.push([]);
  }

  aoa.push(report.columns.map((c) => c.label));
  for (const row of report.rows) {
    aoa.push(report.columns.map((c) => row[c.key] ?? ''));
  }

  if (report.totalsRow) {
    aoa.push(report.columns.map((c) => report.totalsRow?.[c.key] ?? ''));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = report.columns.map((c) => ({
    wch: Math.max(c.label.length + 4, 15)
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Report');
  XLSX.writeFile(wb, saveResult.filePath);

  return { ok: true, filePath: saveResult.filePath };
}

export async function exportReportPdf(
  filter: ReportFilter
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
  const report = generateReport(filter);
  const shop = getShop();
  const html = renderReportHtml(report, shop);

  const saveResult = await dialog.showSaveDialog({
    title: `Export ${report.title} (PDF)`,
    defaultPath: path.join(app.getPath('documents'), buildReportFilename(report, 'pdf')),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  const win = await createHiddenReportWindow(html);
  try {
    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      landscape: report.columns.length > 8,
      margins: { top: 0.35, bottom: 0.35, left: 0.35, right: 0.35 }
    });
    fs.writeFileSync(saveResult.filePath, pdfBuffer);
    return { ok: true, filePath: saveResult.filePath };
  } finally {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
}

export async function printReport(filter: ReportFilter): Promise<{ ok: boolean }> {
  const report = generateReport(filter);
  const shop = getShop();
  const html = renderReportHtml(report, shop);
  const win = await createHiddenReportWindow(html);
  try {
    const ok = await new Promise<boolean>((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success) =>
        resolve(success)
      );
    });
    return { ok };
  } finally {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
}
