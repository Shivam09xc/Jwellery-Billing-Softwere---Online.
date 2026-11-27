import path from 'node:path';

export const MAX_PDF_BYTES = 100 * 1024 * 1024; // 100 MB guard

export function validatePdfFilePath(filePath: string): string {
  const trimmed = String(filePath ?? '').trim();
  if (!trimmed) {
    throw new Error('PDF file path is required.');
  }
  if (trimmed.includes('\0')) {
    throw new Error('Invalid characters in file path.');
  }
  const ext = path.extname(trimmed).toLowerCase();
  if (ext !== '.pdf') {
    throw new Error('Only .pdf files are allowed.');
  }
  return path.resolve(trimmed);
}

export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  // %PDF-
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function isPathInsideDirectory(targetPath: string, allowedDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedDir = path.resolve(allowedDir);
  const rel = path.relative(resolvedDir, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
