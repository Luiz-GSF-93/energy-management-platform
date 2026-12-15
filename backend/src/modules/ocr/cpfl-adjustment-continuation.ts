import type { CpflOperation } from './cpfl-paulista-layout';
import { reconcileCpflOperations } from './cpfl-reconciliation';
import { decimalFromInvoice, electricalField, type ElectricalField } from './electrical-evidence';

type OcrLine = {
  content: string;
  spans?: { offset: number; length: number }[];
  polygon?: number[];
};
type PositionedText = { field: ElectricalField; left: number; right: number; y: number; height: number };

const printedAmount = /^(?:R\$\s*)?-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}-?$/;
const months = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const labels = [
  /^DESC ENERGIA ACL FORA (?:DE )?PONTA$/,
  /^COMPL(?:EMENTO)? (?:DE )?TUSD (?:MES )?(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ) (\d{2}|20\d{2})$/,
  /^DEVOLUCAO$/,
  /^CREDITO SUBVENCAO TARIFARIA TUSD$/,
  /^TOTAL A PAGAR$/,
];
const components = ['ACL_ENERGY_DISCOUNT', 'TUSD_BILLING_ADJUSTMENT', 'ADJUSTMENTS_SUBTOTAL', 'SUBSIDY_CREDIT', 'TOTAL_A_PAGAR'];
const roles: CpflOperation['role'][] = ['CREDIT', 'CHARGE', 'TOTAL', 'CREDIT', 'TOTAL'];

function normalize(text: string) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

function printedDecimal(text: string) {
  if (!printedAmount.test(text) || (text.endsWith('-') && text.includes('-') && text.indexOf('-') !== text.length - 1)) return null;
  return decimalFromInvoice(text.endsWith('-') ? '-' + text.slice(0, -1).replace(/^R\$\s*/, '') : text);
}

function positioned(raw: Record<string, any>, pageNumber: number, line: OcrLine): PositionedText | null {
  const polygon = line.polygon;
  if (!polygon || polygon.length !== 8 || !polygon.every(Number.isFinite) || typeof line.content !== 'string') return null;
  const ys = [polygon[1], polygon[3], polygon[5], polygon[7]];
  const xs = [polygon[0], polygon[2], polygon[4], polygon[6]];
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  if (bottom <= top) return null;
  const field = electricalField(raw, { content: line.content, spans: line.spans, boundingRegions: [{ pageNumber }] });
  if (field.issues.includes('UNVERIFIED_SOURCE')) return null;
  return { field, left: Math.min(...xs), right: Math.max(...xs), y: (top + bottom) / 2, height: bottom - top };
}

/** Recover a complete, printed CPFL statement continuation only when all totals agree. */
export function cpflAdjustmentContinuation(
  raw: Record<string, any>, rows: CpflOperation[], month: string, verified: (field: ElectricalField) => boolean,
) {
  const payable = rows.filter(row => row.component === 'TOTAL_A_PAGAR');
  const distributor = rows.filter(row => row.component === 'TOTAL_DISTRIBUIDORA');
  const basePage = distributor[0]?.fields.amount?.pages;
  if (payable.length !== 1 || distributor.length !== 1 || basePage?.length !== 1 ||
      rows.indexOf(distributor[0]) >= rows.indexOf(payable[0]) ||
      !verified(payable[0].fields.amount) || !verified(distributor[0].fields.amount) ||
      reconcileCpflOperations(rows).state === 'MATCH') return rows;

  const pageNumber = basePage[0] + 1;
  const page = Array.isArray(raw.pages) && raw.pages.find((entry: any) => entry.pageNumber === pageNumber);
  if (!page || !Array.isArray(page.lines) || page.lines.length > 1000) return rows;
  const lines: PositionedText[] = page.lines.flatMap((line: OcrLine) => positioned(raw, pageNumber, line) ?? []);
  const located = labels.map(pattern => lines.filter(line => pattern.test(normalize(line.field.text))));
  if (located.some(matches => matches.length !== 1)) return rows;
  const headings = located.map(([line]) => line);
  if (headings.some((heading, index) => !verified(heading.field) || (index > 0 && heading.y <= headings[index - 1].y))) return rows;

  const adjustment = labels[1].exec(normalize(headings[1].field.text))!;
  const year = adjustment[2].length === 2 ? '20' + adjustment[2] : adjustment[2];
  const priorMonth = year + '-' + String(months.indexOf(adjustment[1]) + 1).padStart(2, '0');
  if (priorMonth >= month) return rows;

  const money = lines.flatMap(line => {
    const decimal = printedDecimal(line.field.text.trim());
    return decimal === null ? [] : [{ ...line, field: { ...line.field, decimal } }];
  });
  const onRow = (label: PositionedText, amount: PositionedText) =>
    amount.left > label.right && Math.abs(amount.y - label.y) <= Math.min(label.height, amount.height) / 2;
  const totalAmounts = money.filter(amount => onRow(headings[4], amount) &&
    Number(amount.field.decimal) === Number(payable[0].fields.amount.decimal));
  if (totalAmounts.length !== 1 || !verified(totalAmounts[0].field)) return rows;
  const total = totalAmounts[0];
  const amounts = headings.slice(0, 4).map(heading =>
    money.filter(amount => onRow(heading, amount) && Math.abs(amount.right - total.right) <= total.height));
  if (amounts.some(matches => matches.length !== 1)) return rows;
  const continuation = amounts.map(([amount], index) => {
    const description = headings[index].field;
    return {
      source: 'pages[' + pageNumber + '].adjustment[' + description.spans[0].offset + ']',
      row: -1,
      component: components[index],
      period: index === 0 ? 'OFF_PEAK' : 'UNSPECIFIED',
      role: roles[index],
      fields: { description, amount: amount.field },
      issues: ['DOCUMENTED_CPFL_CONTINUATION'],
      arithmetic: { state: 'NOT_VERIFIABLE', differenceCents: null },
    };
  });
  if (continuation.some((row, index) => !verified(row.fields.amount) ||
      row.fields.amount.decimal!.startsWith('-') === (index === 1))) return rows;

  // A second OCR projection of a row is not a second financial entry.
  const existingLabels = new Set(rows.map(row => normalize(row.fields.description?.text ?? '')));
  if (continuation.some((row, index) => existingLabels.has(normalize(row.fields.description.text)) ||
      (index === 2 && rows.some(item => item.component === 'ADJUSTMENTS_SUBTOTAL')))) return rows;
  const final = rows.indexOf(payable[0]);
  const candidate = [...rows.slice(0, final), ...continuation, ...rows.slice(final)];
  return reconcileCpflOperations(candidate).state === 'MATCH' ? candidate : rows;
}
