const FORMULA_PREFIX_RE = /^(?:[\t\r\n]|\s*[=+\-@])/;

/**
 * Escapes a single CSV value using RFC-4180 quoting after prefixing
 * spreadsheet formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'`.
 */
export function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const MAX_FLEET_BYTES = 1024 * 1024;

// Parse strings only. Reject ambiguous columns before any leads are written.
export function parseCsvRows(input: string): Record<string, string>[] {
  if (input.length > MAX_FLEET_BYTES || input.includes('\0')) throw new Error('Use a UTF-8 CSV up to 1 MB.');
  const text = input.replace(/^\uFEFF/, '');
  let headers: string[] = [];
  const records: Record<string,string>[] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === ',' || ch === '\r' || ch === '\n') {
      row.push(field.trim());
      if (row.length > 64) throw new Error('Limit CSV to 64 columns.');
      closed = false;
      field = '';
      if (ch === ',') continue;
      if (ch === '\r' && text[i+1] === '\n') i++;
      const cells = row;
      row = [];
      if (!cells.some(Boolean)) continue;
      if (!headers.length) {
        const keys = cells.map(key=>key.toLowerCase());
        if (new Set(keys).size !== keys.length || keys.some(k=>!k || k.length > 128 ||
          ['__proto__','constructor','prototype'].includes(k))) throw new Error('Invalid or duplicate CSV header.');
        headers = cells;
      } else {
        if (cells.length !== headers.length) throw new Error('Check the number of columns in each CSV row.');
        if (records.length >= 1000) throw new Error('Import at most 1,000 rows at a time.');
        const record = Object.create(null);
        headers.forEach((key,j)=>{ record[key] = cells[j]; });
        records.push(record);
      }
    } else if (closed || (ch === '"' && field)) throw new Error('Invalid CSV quoting.');
    else if (ch === '"') quoted = true;
    else field += ch;
    if (field.length > 4096) throw new Error('CSV field too long.');
  }
  if (quoted || !records.length) throw new Error('Check CSV quotes, headers and data rows.');
  return records;
}

export async function readFleetCsv(file: File) {
  if (!/\.csv$/i.test(file.name) || file.size > MAX_FLEET_BYTES) throw new Error('Choose a CSV file up to 1 MB.');
  return parseCsvRows(new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer()));
}
