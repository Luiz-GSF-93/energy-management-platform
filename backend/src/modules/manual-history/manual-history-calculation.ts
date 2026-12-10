import {tariffProduct} from '../contracts/services/tariff-preview';
import type {LibraryProfileDto} from '../contracts/dto/tariff-library.dto';

export const historicalMonth = /^(2024|2025)-(0[1-9]|1[0-2])$/;
export const quantityFields = ['peakKwh','offPeakKwh','measuredKw','measuredPeakKw','measuredOffPeakKw',
  'contractedKw','contractedPeakKw','contractedOffPeakKw','usedKw','unusedKw',
  'usedPeakKw','unusedPeakKw','usedOffPeakKw','unusedOffPeakKw'] as const;
export const moneyFields = ['tusd','aclEnergy','ccee','icms','pis','cofins','fees','waste','acrTaxes'] as const;
export type ManualValues = Partial<Record<(typeof quantityFields|typeof moneyFields)[number],string>> & {
  aclTaxesIncluded: boolean;
  wasteIncluded: boolean;
  billedDays?: string;
};
export type ManualTariff = {id:string; root_id:string; version:number; profile:LibraryProfileDto};
export type TariffContext = {
  distributor:string; tariff_group:string; tariff_subgroup:string; tariff_modality:string; consumption_class:string;
};

const norm = (value:unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const distributor = (value:unknown) => norm(value) === 'ELEKTRO' ? 'NEOENERGIAELEKTRO' : norm(value);
const customerClass = (value:unknown) => norm(value) === 'COMERCIAL' ? 'COMMERCIAL' : norm(value);
const cents = (value:string) => {
  const [whole,fraction=''] = value.split('.');
  return BigInt(whole + fraction.padEnd(2,'0'));
};
const money = (value:bigint) => {
  const digits = (value < 0n ? -value : value).toString().padStart(3,'0');
  return `${value < 0n ? '-' : ''}${digits.slice(0,-2)}.${digits.slice(-2)}`;
};
const sum = (values:string[]) => values.reduce((total,value) => total + cents(value),0n);
function percent(part:bigint, total:bigint) {
  if (total <= 0n) return null;
  const magnitude = (part < 0n ? -part : part) * 10000n;
  const rounded = (magnitude + total / 2n) / total;
  return money(part < 0n ? -rounded : rounded);
}
const micro = (value:string) => {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6,'0'));
};
const fixedQuantity = (value:bigint) => {
  const digits = value.toString().padStart(7,'0');
  return digits.slice(0,-6) + '.' + digits.slice(-6);
};

export function matchingHistoricalTariffs(rows:ManualTariff[], unit:TariffContext, month:string) {
  const end = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
  const matches = rows.filter(({profile:p}) => p?.startDate <= month + '-01' && p.endDate >= end &&
    distributor(p.distributor) === distributor(unit.distributor) && norm(p.group) === norm(unit.tariff_group) &&
    norm(p.subgroup) === norm(unit.tariff_subgroup) && p.modality === unit.tariff_modality &&
    (p.consumptionClass === 'GENERAL' || customerClass(p.consumptionClass) === customerClass(unit.consumption_class)));
  return matches.sort((a,b) => b.version - a.version).filter((row,index) => matches.findIndex(other => other.root_id === row.root_id) === index);
}

export function calculateManualHistory(values:ManualValues, modality:string, tariff?:ManualTariff) {
  const issues:string[] = [];
  const amount = (key:(typeof moneyFields)[number]) => values[key] ?? '0';
  const aclBeforeFees = sum([amount('tusd'),amount('aclEnergy'),amount('ccee'),
    ...(values.aclTaxesIncluded ? [] : [amount('icms'),amount('pis'),amount('cofins')]),
    ...(values.wasteIncluded ? [] : [amount('waste')])]);
  const aclAfterFees = aclBeforeFees + cents(amount('fees'));
  const utilization = (measured?:string, contracted?:string) => measured !== undefined && contracted !== undefined
    ? percent(micro(measured),micro(contracted)) : null;
  const lines:{label:string;component:string;band:string;quantity:string;unit:string;rate:string;amount:string}[] = [];

  if (!tariff) issues.push('Selecione uma tabela ACR do enquadramento que cubra toda a competência.');
  if (tariff) {
    const p = tariff.profile;
    const peak = values.peakKwh!, offPeak = values.offPeakKwh!;
    const energy = p.modality === 'CONVENTIONAL' ? {ALL:fixedQuantity(micro(peak) + micro(offPeak))}
      : {PEAK:peak,OFF_PEAK:offPeak};
    const line = (component:string,band:string,quantity:string|undefined,measures:string[]) => {
      const matches = p.items.filter(i => i.component === component && i.band === band && measures.includes(i.measure));
      if (matches.length !== 1 || quantity === undefined) {
        issues.push(`Quantidade ou tarifa ACR indisponível para ${component} · ${band}.`);
        return;
      }
      const item = matches[0];
      lines.push({label:item.label,component,band,quantity,unit:item.measure,rate:item.value,
        amount:tariffProduct(quantity,item.value,item.measure === 'BRL_MWH').rounded});
    };
    for (const [band,quantity] of Object.entries(energy)) {
      line('TE',band,quantity,['BRL_KWH','BRL_MWH']);
      line('TUSD_ENERGY',band,quantity,['BRL_KWH','BRL_MWH']);
    }
    const demand = (band:string,contracted?:string,used?:string,unused?:string,measured?:string) => {
      if (contracted === undefined || used === undefined || unused === undefined ||
          micro(used) + micro(unused) !== micro(contracted) || (measured !== undefined && micro(measured) > micro(contracted))) {
        issues.push(`Demanda ACR ${band}: informe as duas parcelas faturáveis conciliadas com o contrato. Ultrapassagem exige apuração própria.`);
        return;
      }
      line('TUSD_DEMAND_USED',band,used,['BRL_KW']);
      if (micro(unused) > 0n) line('TUSD_DEMAND_UNUSED',band,unused,['BRL_KW']);
    };
    if (p.modality === 'GREEN') {
      demand('ALL',values.contractedKw,values.usedKw,values.unusedKw,values.measuredKw);
    } else if (p.modality === 'BLUE') {
      demand('PEAK',values.contractedPeakKw,values.usedPeakKw,values.unusedPeakKw,values.measuredPeakKw);
      demand('OFF_PEAK',values.contractedOffPeakKw,values.usedOffPeakKw,values.unusedOffPeakKw,values.measuredOffPeakKw);
    } else if (p.modality !== 'CONVENTIONAL') {
      issues.push('O enquadramento informado não possui cálculo ACR implementado neste fluxo.');
    }
    if (p.taxTreatment === 'NET' && values.acrTaxes === undefined) issues.push('Informe os tributos documentados do cenário ACR para comparar valores na mesma base.');
    if (p.taxTreatment !== 'NET' && p.taxTreatment !== 'GROSS') issues.push('A biblioteca precisa identificar se as tarifas ACR incluem tributos.');
    if (p.taxTreatment === 'GROSS' && values.acrTaxes !== undefined && cents(values.acrTaxes) > 0n) issues.push('Tarifa ACR bruta já inclui tributos. Remova a parcela adicional para evitar duplicidade.');
  }
  const acr = issues.length ? null : sum(lines.map(line => line.amount)) + (tariff?.profile.taxTreatment === 'NET' ? cents(amount('acrTaxes')) : 0n);
  const savings = acr === null ? null : acr - aclAfterFees;
  return {formula:'manual-history/1',modality,acr:acr === null ? null : money(acr),aclBeforeFees:money(aclBeforeFees),
    aclAfterFees:money(aclAfterFees),savings:savings === null ? null : money(savings),
    savingsPercent:acr === null || savings === null ? null : percent(savings,acr),
    waste:values.waste ?? null, utilization:utilization(values.measuredKw,values.contractedKw),
    utilizationPeak:utilization(values.measuredPeakKw,values.contractedPeakKw),
    utilizationOffPeak:utilization(values.measuredOffPeakKw,values.contractedOffPeakKw),
    tariff:tariff ? {id:tariff.id,version:tariff.version,source:tariff.profile.source} : null,lines,issues};
}
