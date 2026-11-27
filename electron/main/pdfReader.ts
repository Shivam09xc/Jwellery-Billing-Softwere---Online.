import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import {
  hasPdfMagicHeader,
  isPathInsideDirectory,
  MAX_PDF_BYTES,
  validatePdfFilePath
} from '@shared/pdfValidation';
import type { PdfDocumentPayload, PrintTemplate } from '@shared/types';
import { getBillDetails, getQuotationDetails, getShop } from './db';
import { renderInvoiceHtml, renderQuotationA4Html } from './invoiceTemplate';

const approvedUserPdfPaths = new Set<string>();

function readValidatedPdfFromDisk(resolvedPath: string): PdfDocumentPayload {
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    throw new Error('Selected path is not a file.');
  }
  if (stat.size > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds 100 MB size limit.');
  }
  const buffer = fs.readFileSync(resolvedPath);
  const bytes = new Uint8Array(buffer);
  if (!hasPdfMagicHeader(bytes)) {
    throw new Error('File is not a valid PDF document (missing %PDF- header).');
  }
  return {
    fileName: path.basename(resolvedPath),
    filePath: resolvedPath,
    data: bytes
  };
}

export async function openPdfDialogAndRead(): Promise<
  { canceled: true } | ({ canceled: false } & PdfDocumentPayload)
> {
  const parentWin = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const dialogOpts: Electron.OpenDialogOptions = {
    title: 'Open PDF Document',
    properties: ['openFile'],
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
  };
  const result = parentWin
    ? await dialog.showOpenDialog(parentWin, dialogOpts)
    : await dialog.showOpenDialog(dialogOpts);

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const resolved = validatePdfFilePath(result.filePaths[0]);
  approvedUserPdfPaths.add(resolved);
  const doc = readValidatedPdfFromDisk(resolved);
  return { canceled: false, ...doc };
}

export function readApprovedPdfByPath(filePath: string): PdfDocumentPayload {
  const resolved = validatePdfFilePath(filePath);
  const sharedPdfsDir = path.join(app.getPath('userData'), 'shared-pdfs');
  const isApproved =
    approvedUserPdfPaths.has(resolved) || isPathInsideDirectory(resolved, sharedPdfsDir);

  if (!isApproved) {
    throw new Error('Access denied: PDF path was not opened via the file picker.');
  }

  return readValidatedPdfFromDisk(resolved);
}

async function renderHtmlToPdfBytes(html: string, template: PrintTemplate): Promise<Uint8Array> {
  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 1100,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const buf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: template === 'A4' ? 'A4' : { width: 3.15, height: 11.69 },
      margins:
        template === 'A4'
          ? { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
          : { top: 0.1, bottom: 0.1, left: 0.1, right: 0.1 }
    });
    return new Uint8Array(buf);
  } finally {
    if (!win.isDestroyed()) {
      win.close();
    }
  }
}

export async function getBillPdfForViewer(
  billId: number,
  template: PrintTemplate = 'A4'
): Promise<PdfDocumentPayload> {
  const { bill, items, oldJewelleryItems } = getBillDetails(billId);
  const shop = getShop();
  const html = renderInvoiceHtml(bill, items, shop, template, oldJewelleryItems ?? []);
  const data = await renderHtmlToPdfBytes(html, template);
  return {
    fileName: `${bill.bill_number}-${template === 'A4' ? 'A4' : '80mm'}.pdf`,
    data
  };
}

export async function getQuotationPdfForViewer(
  quotationId: number
): Promise<PdfDocumentPayload> {
  const { quotation, items } = getQuotationDetails(quotationId);
  const shop = getShop();
  const html = renderQuotationA4Html(quotation, items, shop);
  const data = await renderHtmlToPdfBytes(html, 'A4');
  return {
    fileName: `${quotation.quote_no}.pdf`,
    data
  };
}
