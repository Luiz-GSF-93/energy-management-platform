import { ForbiddenException } from '@nestjs/common';
import { BreakevenService } from './breakeven.service';

const organizationId = 'org-a';
const customerId = '71469023-f0db-46cb-b00d-16408d853c86';
const unitId = 'e0342d59-0c50-4717-8891-3c6678a84646';
const tenant = {organizationId, role: 'operacional', accessMode: 'member', permissions: []} as any;
const scenario = {
  customerId, savingsGoal: '15', rows: [{
    unitId, month: '2026-11', volumeMwh: '500', offerPrice: '',
    basis: {acr: '250000', otherAcl: '100000', source: 'Fechamento comprovado'},
  }],
};

function setup(enabled: boolean, allowedUnit: boolean) {
  const license = {select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({data: {enabled, starts_on: '2024-01-01'}, error: null})};
  const units = {select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({data: allowedUnit ? [{id: unitId}] : [], error: null})};
  const from = jest.fn((table) => table === 'tariff_intelligence_entitlements' ? license : units);
  const published = jest.fn();
  const rpc = jest.fn();
  const service = new BreakevenService({published} as any, {getClient: () => ({from, rpc})} as any,
    {resolveEffectiveLicense: jest.fn().mockResolvedValue({free_market_management: false})} as any);
  return {service, from, units, license, published, rpc};
}

describe('isolamento da Inteligência Tarifária', () => {
  it('bloqueia o Portal antes de consultar o banco', async () => {
    const {service, from} = setup(true, true);
    await expect(service.simulate(scenario, {...tenant, role: 'cliente'})).rejects.toBeInstanceOf(ForbiddenException);
    expect(from).not.toHaveBeenCalled();
  });

  it('bloqueia a simulação sem licença vigente', async () => {
    const {service, from, license} = setup(false, true);
    await expect(service.simulate(scenario, tenant)).rejects.toBeInstanceOf(ForbiddenException);
    expect(license.eq).toHaveBeenCalledWith('organization_id', organizationId);
    expect(from).not.toHaveBeenCalledWith('consumer_units');
  });

  it('confere organização, cliente e unidade antes de acessar publicações', async () => {
    const {service, units, published} = setup(true, false);
    await expect(service.simulate(scenario, tenant)).rejects.toBeInstanceOf(ForbiddenException);
    expect(units.eq).toHaveBeenCalledWith('organization_id', organizationId);
    expect(units.eq).toHaveBeenCalledWith('customer_id', customerId);
    expect(units.in).toHaveBeenCalledWith('id', [unitId]);
    expect(published).not.toHaveBeenCalled();
  });

  it('calcula com base documentada e bloqueia edição comercial pelo operador', async () => {
    const {service, published, rpc} = setup(true, true);
    await expect(service.simulate(scenario, tenant)).resolves.toMatchObject({total: {economic: 300, target: 225}});
    await expect(service.saveEntitlement({}, tenant)).rejects.toBeInstanceOf(ForbiddenException);
    expect(rpc).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
  });
});
