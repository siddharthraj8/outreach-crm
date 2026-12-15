import { CsvError, parse } from 'csv-parse/sync';
import { validationError } from './errors.js';

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export function parseCsvContent(rawCsv: string): ParsedCsv {
  const cleaned = rawCsv.replace(/^\uFEFF/, '');
  if (cleaned.trim().length === 0) {
    throw validationError('CSV file is empty');
  }

  let records: string[][];
  try {
    records = parse(cleaned, {
      bom: true,
      skip_empty_lines: true,
      relax_quotes: false,
      relax_column_count: false,
    }) as string[][];
  } catch (error) {
    if (error instanceof CsvError) {
      throw validationError(`Malformed CSV file: ${error.message}`);
    }
    const message = error instanceof Error ? error.message : 'Unable to parse CSV';
    throw validationError(`Malformed CSV file: ${message}`);
  }

  const headerRow = records[0];
  if (!headerRow || headerRow.length === 0) {
    throw validationError('CSV file has no header row');
  }

  return {
    headers: headerRow,
    rows: records.slice(1),
  };
}

function escapeCsvCell(value: string | null | undefined): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | null | undefined)[])[],
): string {
  const lines: string[] = [headers.map((header) => escapeCsvCell(header)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
