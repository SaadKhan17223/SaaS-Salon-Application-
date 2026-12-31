/**
 * Text that starts like a formula would run when the file is opened in a spreadsheet, and customers
 * choose their own names. A leading apostrophe keeps it as text. Plain numbers are left alone.
 */
const cell = (v: string | number): string => {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** The byte order mark makes Excel read Urdu names correctly. */
export const toCsv = (rows: (string | number)[][]): string => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
