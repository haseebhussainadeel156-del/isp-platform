/**
 * Pure RFC-4180 CSV parser & formula-safe serializer (F6 / §10.7).
 * Strips UTF-8 BOM, handles quoted fields/escaped quotes/CRLF/LF, and protects
 * exported spreadsheets against CSV formula injection (=, +, -, @).
 */

export interface ParsedCsv {
  readonly headers: string[];
  readonly rows: Array<Record<string, string>>;
}

export function parseCsv(content: string): ParsedCsv {
  const input = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) records.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.length > 0)) records.push(row);

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < records.length; r++) {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = (records[r][c] ?? '').trim();
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Neutralize spreadsheet formula injection on export.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function serializeCsv(headers: readonly string[], rows: ReadonlyArray<Readonly<Record<string, unknown>>>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export const SUBSCRIBER_IMPORT_TEMPLATE_VERSION = 'v1';

export const SUBSCRIBER_IMPORT_HEADERS = [
  'display_name',
  'type',
  'phone',
  'email',
  'identity_type',
  'identity_number',
  'username',
  'area_code',
  'branch_code',
  'tags',
  'billing_type',
] as const;

export const SUBSCRIBER_IMPORT_FIELD_DICTIONARY = [
  { column: 'display_name', required: true, description: 'Full subscriber or business display name (min 2 chars).' },
  { column: 'type', required: false, description: 'INDIVIDUAL (default) or BUSINESS.' },
  { column: 'phone', required: true, description: 'Primary phone number (normalized for duplicate checks).' },
  { column: 'email', required: false, description: 'Optional email address (validated & normalized).' },
  { column: 'identity_type', required: false, description: 'Optional ID document type (e.g. CNIC, PASSPORT).' },
  { column: 'identity_number', required: false, description: 'Optional ID number (normalized for duplicate checks).' },
  { column: 'username', required: false, description: 'Optional service username (unique per tenant if provided).' },
  { column: 'area_code', required: false, description: 'Optional existing area code in this workspace.' },
  { column: 'branch_code', required: false, description: 'Optional existing branch code in this workspace.' },
  { column: 'tags', required: false, description: 'Optional pipe-separated tags (e.g. vip|fiber).' },
  { column: 'billing_type', required: false, description: 'PREPAID (default) or POSTPAID.' },
] as const;
