// Values written to the Sheet. A string starting with = + - @ would be run as a formula,
// and a formula such as IMPORTXML could send Sheet data to an outside URL. Store such text literally.
export function safeCell(v: string): string {
  const s = String(v ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}
