import { contractingMonth, contractingTotals, energyVolume, type OfferTax } from './breakeven.model';

const tax: OfferTax = { mode: 'INCLUDED', basisPoints: 0n, source: 'Oferta com tributos' };
const basis = {
  acr: '250000.00', otherAcl: '100000.00',
  tariffAcr: '240000.00', tariffOtherAcl: '40000.00',
  source: 'Fechamento aprovado',
};

describe('motor de breakeven', () => {
  it('calcula os três indicadores e distingue economia e competitividade', () => {
    const month = contractingMonth('2026-11', [], '500', '240', tax, basis);
    expect(contractingTotals([month], 1500n, tax)).toMatchObject({
      volume: 500, tariff: 400, economic: 300, target: 225, acl: 220000,
      savings: 30000, savingsPercent: 12, competitiveness: 20,
    });
  });

  it('consolida custos e volumes antes de calcular o preço e aplica tributo por dentro', () => {
    const taxed: OfferTax = { mode: 'GROSS_UP', basisPoints: 1000n, source: 'Oferta com incidência de 10%' };
    const first = contractingMonth('2026-11', [], '500', '200', taxed, basis);
    expect(contractingTotals([first], 1500n, taxed)).toMatchObject({ quotedEconomic: 270, quotedTarget: 202.5 });
    const second = contractingMonth('2026-11', [], '1000', '', null, basis);
    expect(contractingTotals([first, second], 1500n, taxed)).toMatchObject({
      volume: 1500, acr: 500000, economic: 200, target: 150, acl: null,
    });
  });

  it('exige volume positivo e base comparável para cada mês', () => {
    expect(energyVolume('0')).toBeNull();
    expect(contractingTotals([contractingMonth('2026-11', [], '500', '', null)], 1500n, null)).toBeNull();
    const infeasible = contractingMonth('2026-11', [], '500', '', null, {...basis, otherAcl:'270000.00'});
    expect(contractingTotals([infeasible], 1500n, null)).toMatchObject({economic:-40,target:-115});
  });
});
