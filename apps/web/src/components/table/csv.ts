/** CSV export of what a table shows. Pure (unit tested); the download itself is in downloadCsv. */

export type CsvValue = string | number | boolean | null | undefined;

/** Quotes a field when it has a comma, quote, newline or edge space; doubles inner quotes. */
export function csvField(v: CsvValue): string {
  if (v == null) return "";
  const s = String(v);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows to CSV text with CRLF line ends (what Excel expects), no BOM. */
export function toCsv(header: string[], rows: CsvValue[][]): string {
  return [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** Local date as YYYY-MM-DD, for file names. */
export function isoDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Saves text as a file through a temporary link. A UTF-8 BOM makes Excel read accents and symbols correctly. */
export function downloadCsv(filename: string, text: string): void {
  const blob = new Blob(["﻿", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Spreadsheet programs run a leading = + - @ as a formula; keep text from doing that. Numbers are left alone. */
export function safeText(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}
