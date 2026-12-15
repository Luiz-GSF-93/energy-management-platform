import { backofficeFinanceComposition } from './backoffice-finance-composition';
import { consolidatePublishedComposition } from '../../portal-insights/portal-composition-summary';
import { cents } from './published-financial-summary';

it('groups billed and net distribution, ICMS and CCEE while keeping negative CCEE as credit', () => {
  const rows = [
    { key: 'distributor', label: 'Distribuidora líquida', amount: '70.00' },
    { key: 'distributorUnsegregated', label: 'Distribuidora bruta', amount: '30.00' },
    { key: 'icmsAmount', label: 'ICMS da distribuidora', amount: '10.00' },
    { key: 'icmsSupplierAmount', label: 'ICMS fornecedor', amount: '11.00' },
    { key: 'icmsAdditionalAmount', label: 'ICMS adicional', amount: '2.00' },
    { key: 'tax-published', label: 'Tributos adicionais publicados', amount: '4.00' },
    { key: 'ccee-estimated', label: 'Estimativa CCEE', amount: '4.00' },
    { key: 'ccee-published', label: 'Encargo CCEE', amount: '5.00' },
    { key: 'ccee-published-credit', label: 'Ajuste CCEE', amount: '-2.00' },
    { key: 'other-published', label: 'Outros custos publicados', amount: '3.00' },
  ];
  const original = consolidatePublishedComposition([{ composition: rows }]);
  const grouped = backofficeFinanceComposition(original)!;
  expect(grouped.map(({ label, amount }) => [label, amount])).toEqual([
    ['Distribuidora', '100.00'], ['ICMS', '23.00'], ['Outros tributos ACL', '4.00'],
    ['Custos CCEE', '9.00'], ['Crédito CCEE', '-2.00'], ['Outros custos ACL', '3.00'],
  ]);
  expect(grouped.reduce((total, part) => total + cents(part.amount, true), 0n))
    .toBe(rows.reduce((total, part) => total + cents(part.amount, true), 0n));
  expect(grouped.reduce((total, part) => total + cents(part.percent), 0n)).toBe(10000n);
});
