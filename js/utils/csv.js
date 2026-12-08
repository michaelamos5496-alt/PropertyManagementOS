/**
 * CSV export helpers (client-side, no server involved).
 */

/** Prevent spreadsheet formula injection: =, +, -, @ at the start of a cell. */
function sanitizeCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCSV(columns, rows) {
  const header = columns.map((c) => sanitizeCell(c.label)).join(',');
  const body = rows.map((row) => columns.map((c) => sanitizeCell(c.value(row))).join(','));
  return [header, ...body].join('\r\n');
}

export function downloadCSV(filename, columns, rows) {
  // BOM so Excel reads UTF-8 (₵, accents) correctly.
  const blob = new Blob(['﻿', toCSV(columns, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
