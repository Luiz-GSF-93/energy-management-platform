import { consolidatePublishedComposition } from '../../portal-insights/portal-composition-summary';

type Composition = NonNullable<ReturnType<typeof consolidatePublishedComposition>>;

/** Group display slices without changing any published accounting amount. */
export function backofficeFinanceComposition(composition: Composition | null): Composition | null {
  if (!composition) return null;
  const parts = composition.map(part => {
    if (['distributor', 'distributorUnsegregated'].includes(part.key)) {
      return { ...part, key: 'distributor', label: 'Distribuidora' };
    }
    if (['icmsAmount', 'icmsSupplierAmount', 'icmsAdditionalAmount'].includes(part.key)) {
      return { ...part, key: 'icmsAmount', label: 'ICMS' };
    }
    if (/^ccee(?:-|$)/i.test(part.key) || part.key === 'cceeAmount') {
      return part.amount.startsWith('-')
        ? { ...part, key: 'ccee-published-credit', label: 'Crédito CCEE' }
        : { ...part, key: 'ccee-published', label: 'Custos CCEE' };
    }
    if (/^other-published(?:-credit)?$/.test(part.key)) {
      return { ...part, label: part.amount.startsWith('-') ? 'Outros créditos ACL' : 'Outros custos ACL' };
    }
    if (/^tax-published(?:-credit)?$/.test(part.key)) {
      return { ...part, label: part.amount.startsWith('-') ? 'Créditos de outros tributos ACL' : 'Outros tributos ACL' };
    }
    return part;
  });
  return consolidatePublishedComposition([{ composition: parts }]) ?? composition;
}
