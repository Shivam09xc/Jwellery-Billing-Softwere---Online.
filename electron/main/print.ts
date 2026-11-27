import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import type { PrintTemplate } from '@shared/types';
import { getBillDetails, getQuotationDetails, getShop } from './db';
import {
  renderInvoiceHtml,
  renderOldJewelleryVoucherHtml,
  renderQuotationA4Html
} from './invoiceTemplate';
import { getOldJewelleryVoucher } from './oldJewellery';

async function createHiddenPrintWindow(html: string): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 1100,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  await win.loadURL(dataUrl);
  return win;
}

export async function printBill(billId: number, template: PrintTemplate): Promise<{ ok: boolean }> {
  const { bill, items, oldJewelleryItems } = getBillDetails(billId);
  const shop = getShop();
  const html = renderInvoiceHtml(bill, items, shop, template, oldJewelleryItems ?? []);
  const printWin = await createHiddenPrintWindow(html);

  try {
    const ok = await new Promise<boolean>((resolve) => {
      printWin.webContents.print(
        {
          silent: false,
          printBackground: true
        },
        (success) => resolve(success)
      );
    });
    return { ok };
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function printQuotation(quotationId: number): Promise<{ ok: boolean }> {
  const { quotation, items } = getQuotationDetails(quotationId);
  const shop = getShop();
  const html = renderQuotationA4Html(quotation, items, shop);
  const printWin = await createHiddenPrintWindow(html);

  try {
    const ok = await new Promise<boolean>((resolve) => {
      printWin.webContents.print({ silent: false, printBackground: true }, (success) =>
        resolve(success)
      );
    });
    return { ok };
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function printOldJewelleryVoucher(voucherId: number): Promise<{ ok: boolean }> {
  const voucher = getOldJewelleryVoucher(voucherId);
  const shop = getShop();
  const html = renderOldJewelleryVoucherHtml(voucher, shop);
  const printWin = await createHiddenPrintWindow(html);

  try {
    const ok = await new Promise<boolean>((resolve) => {
      printWin.webContents.print({ silent: false, printBackground: true }, (success) =>
        resolve(success)
      );
    });
    return { ok };
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function saveQuotationPdf(
  quotationId: number
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
  const { quotation, items } = getQuotationDetails(quotationId);
  const shop = getShop();
  const html = renderQuotationA4Html(quotation, items, shop);

  const saveResult = await dialog.showSaveDialog({
    title: 'Save Quotation as PDF',
    defaultPath: path.join(app.getPath('documents'), `${quotation.quote_no}.pdf`),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  const printWin = await createHiddenPrintWindow(html);
  try {
    const pdfBuffer = await printWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    fs.writeFileSync(saveResult.filePath, pdfBuffer);
    return { ok: true, filePath: saveResult.filePath };
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function exportBillPdfToPath(
  billId: number,
  template: PrintTemplate,
  destPath: string
): Promise<string> {
  const { bill, items, oldJewelleryItems } = getBillDetails(billId);
  const shop = getShop();
  const html = renderInvoiceHtml(bill, items, shop, template, oldJewelleryItems ?? []);

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const printWin = await createHiddenPrintWindow(html);
  try {
    const pdfBuffer = await printWin.webContents.printToPDF({
      printBackground: true,
      pageSize: template === 'A4' ? 'A4' : { width: 3.15, height: 11.69 },
      margins:
        template === 'A4'
          ? { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
          : { top: 0.1, bottom: 0.1, left: 0.1, right: 0.1 }
    });
    fs.writeFileSync(destPath, pdfBuffer);
    return destPath;
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.close();
    }
  }
}

export async function saveBillPdf(
  billId: number,
  template: PrintTemplate
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
  const { bill } = getBillDetails(billId);
  const defaultDir = app.getPath('documents');
  const defaultFileName = `${bill.bill_number}-${template === 'A4' ? 'A4' : '80mm'}.pdf`;

  const saveResult = await dialog.showSaveDialog({
    title: 'Save Invoice as PDF',
    defaultPath: path.join(defaultDir, defaultFileName),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  });

  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }

  await exportBillPdfToPath(billId, template, saveResult.filePath);
  return { ok: true, filePath: saveResult.filePath };
}
