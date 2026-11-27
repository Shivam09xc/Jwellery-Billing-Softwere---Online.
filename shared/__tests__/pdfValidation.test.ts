import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hasPdfMagicHeader,
  isPathInsideDirectory,
  validatePdfFilePath
} from '../pdfValidation';

describe('PDF Viewer path & header security validation', () => {
  it('accepts valid .pdf paths and rejects non-pdf or null-byte paths', () => {
    const valid = validatePdfFilePath('invoices/INV-0001.PDF');
    expect(valid.toLowerCase().endsWith('.pdf')).toBe(true);

    expect(() => validatePdfFilePath('')).toThrow();
    expect(() => validatePdfFilePath('invoice.txt')).toThrow();
    expect(() => validatePdfFilePath('invoice.pdf\0.exe')).toThrow();
  });

  it('validates %PDF- magic header bytes', () => {
    const validBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const invalidBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]); // EXE header
    const shortBytes = new Uint8Array([0x25, 0x50]);

    expect(hasPdfMagicHeader(validBytes)).toBe(true);
    expect(hasPdfMagicHeader(invalidBytes)).toBe(false);
    expect(hasPdfMagicHeader(shortBytes)).toBe(false);
  });

  it('prevents directory traversal outside approved folder', () => {
    const baseDir = path.resolve('userData', 'shared-pdfs');
    const inside = path.join(baseDir, 'INV-0001.pdf');
    const traversal = path.join(baseDir, '..', 'data', 'jewellery-billing.db');

    expect(isPathInsideDirectory(inside, baseDir)).toBe(true);
    expect(isPathInsideDirectory(traversal, baseDir)).toBe(false);
    expect(isPathInsideDirectory(baseDir, baseDir)).toBe(false);
  });
});
