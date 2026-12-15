import { cpflAdjustmentContinuation } from './cpfl-adjustment-continuation';
import type { CpflOperation } from './cpfl-paulista-layout';
import { reconcileCpflOperations } from './cpfl-reconciliation';
import { invoiceFieldReviewInput } from './invoice-field-review';

function fixture() {
  let content = '';
  const append = (text: string, left: number, right: number, y: number) => {
    const offset = content.length;
    content += text + '\n';
    return {
      content: text,
      spans: [{ offset, length: text.length }],
      polygon: [left, y, right, y, right, y + 0.12, left, y + 0.12],
    };
  };
  const lines = [
    append('Desc Energia ACL Fora Ponta', 1, 3, 2),
    append('21.047,34-', 5, 5.7, 2),
    append('28.757,44', 6.2, 6.9, 2),
    append('Compl.TUSD Mês DEZ/25', 1, 3, 2.2),
    append('4.864,61', 5, 5.7, 2.2),
    append('Devolução', 1, 3, 2.4),
    append('19.409,22-', 5, 5.7, 2.4),
    append('Crédito Subvenção Tarifaria - TUSD', 1, 3, 2.6),
    append('2.356,04-', 5, 5.7, 2.6),
    append('Total a Pagar', 1, 3, 2.8),
    append('34.900,55', 5, 5.7, 2.8),
    append('Ajuste Subvenção', 1, 3, 3),
    append('4.864,61', 5, 5.7, 3),
  ];
  const row = (component: string, role: CpflOperation['role'], decimal: string, text = component) => ({
    source: component,
    component,
    role,
    issues: [],
    fields: { description: { text }, amount: { decimal, pages: [1] } },
  }) as unknown as CpflOperation;
  const rows = [
    row('TUSD_ENERGY', 'CHARGE', '56665.81'),
    row('SUBTOTAL', 'TOTAL', '56665.81'),
    row('TOTAL_DISTRIBUIDORA', 'TOTAL', '56665.81'),
    row('ACL_ENERGY_DISCOUNT', 'CREDIT', '-3226.49', 'Desc Energia ACL Ponta'),
    row('TOTAL_A_PAGAR', 'TOTAL', '34900.55'),
  ];
  return { raw: { content, pages: [{ pageNumber: 1 }, { pageNumber: 2, lines }] }, rows, lines };
}

describe('CPFL continuation of invoice adjustments', () => {
  it('reconciles the previous page with the printed credit subtotal and excludes adjacent taxes and informational repeats', () => {
    const { raw, rows } = fixture();
    const snapshot = JSON.stringify({ raw, rows });
    expect(reconcileCpflOperations(rows).state).not.toBe('MATCH');
    const reconciled = cpflAdjustmentContinuation(raw, rows, '2026-03', () => true);
    expect(reconciled.slice(4, 8).map(row => [row.component, row.fields.amount.decimal])).toEqual([
      ['ACL_ENERGY_DISCOUNT', '-21047.34'],
      ['TUSD_BILLING_ADJUSTMENT', '4864.61'],
      ['ADJUSTMENTS_SUBTOTAL', '-19409.22'],
      ['SUBSIDY_CREDIT', '-2356.04'],
    ]);
    expect(reconciled[4].fields.amount.pages).toEqual([2]);
    expect(reconcileCpflOperations(reconciled).state).toBe('MATCH');
    expect(cpflAdjustmentContinuation(raw, reconciled, '2026-03', () => true)).toBe(reconciled);
    expect(JSON.stringify({ raw, rows })).toBe(snapshot);
  });

  it.each(['missing', 'tampered', 'duplicate', 'wrong-total', 'unverified', 'same-competence'])(
    'leaves the original pending when the continuation is %s', state => {
      const { raw, rows, lines } = fixture();
      if (state === 'missing') lines.splice(6, 1);
      if (state === 'tampered') lines[1].content = '21.047,35-';
      if (state === 'duplicate') lines.push(lines[1]);
      if (state === 'wrong-total') rows[4].fields.amount.decimal = '34900.56';
      const verify = (field: { text: string }) => state !== 'unverified' || field.text !== '2.356,04-';
      expect(cpflAdjustmentContinuation(raw, rows, state === 'same-competence' ? '2025-12' : '2026-03', verify)).toBe(rows);
    },
  );

  it('points a negative tariff entry to the amount field and accepts the individually transcribed credit', () => {
    const patch = { source: 'page.row', field: 'grossRate', before: null, value: '-2356.04' };
    const input = {
      confirmed: true, documentId: 'document', sourceHash: 'a'.repeat(64),
      reason: 'Conferência da rubrica no documento da competência.', patches: [patch],
    };
    expect(() => invoiceFieldReviewInput(input)).toThrow('Valor da rubrica');
    patch.field = 'amount';
    expect(invoiceFieldReviewInput(input).patches[0].value).toBe('-2356.04');
  });
});
