import { spreadsheetCell } from '@examai/contracts/spreadsheet';

export function toCsv(headings: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    const safe = String(spreadsheetCell(value) ?? '');
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [headings, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

export function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
