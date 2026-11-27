/**
 * Integer-only unit conversion and formatting helpers.
 * All weights are stored in INTEGER milligrams (1 g = 1000 mg).
 * All money values are stored in INTEGER paise (1 INR = 100 paise).
 */

export function assertSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer, received: ${value}`);
  }
  return value;
}

/**
 * Parses a decimal gram string (e.g. "12.345") into integer milligrams
 * without floating-point multiplication.
 */
export function parseGramsToMg(input: string): number {
  const trimmed = input.trim();
  if (!/^-?\d+(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error(`Invalid gram value "${input}". Up to 3 decimal places allowed.`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(3, '0');
  const mg = Number(wholePart) * 1000 + Number(paddedFrac);
  return assertSafeInteger(negative ? -mg : mg, 'milligrams');
}

/**
 * Formats integer milligrams as a fixed 3-decimal gram string (e.g. "12.345 g").
 */
export function formatMgAsGrams(mg: number, withUnit = true): string {
  assertSafeInteger(mg, 'milligrams');
  const negative = mg < 0;
  const abs = Math.abs(mg);
  const whole = Math.trunc(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0');
  const sign = negative ? '-' : '';
  return `${sign}${whole}.${frac}${withUnit ? ' g' : ''}`;
}

/**
 * Parses a decimal rupee string (e.g. "1500.50") into integer paise
 * without floating-point multiplication.
 */
export function parseRupeesToPaise(input: string): number {
  const trimmed = input.trim().replaceAll(',', '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(trimmed)) {
    throw new Error(`Invalid rupee value "${input}". Up to 2 decimal places allowed.`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(2, '0');
  const paise = Number(wholePart) * 100 + Number(paddedFrac);
  return assertSafeInteger(negative ? -paise : paise, 'paise');
}

/**
 * Formats integer paise as Indian Rupee currency (e.g. "₹1,23,456.78").
 * Uses integer division and modulo so there is zero floating-point drift.
 */
export function formatPaiseAsInr(paise: number): string {
  assertSafeInteger(paise, 'paise');
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const wholeRupees = Math.trunc(abs / 100);
  const remainderPaise = String(abs % 100).padStart(2, '0');
  const formattedWhole = new Intl.NumberFormat('en-IN').format(wholeRupees);
  return `${negative ? '-' : ''}₹${formattedWhole}.${remainderPaise}`;
}
