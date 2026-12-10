import {calculateManualHistory,matchingHistoricalTariffs} from './manual-history-calculation';
import type {ManualTariff,ManualValues} from './manual-history-calculation';

const profile:ManualTariff['profile']={
  distributor:'CPFL Paulista',group:'A',subgroup:'A4',modality:'GREEN',category:'Grupo A',consumptionClass:'GENERAL',
  startDate:'2024-01-01',endDate:'2025-12-31',source:'Resolução de teste',notes:'',taxTreatment:'GROSS',
  items:[
    {component:'TE',band:'PEAK',measure:'BRL_MWH',label:'TE Ponta',value:'500'},
    {component:'TE',band:'OFF_PEAK',measure:'BRL_MWH',label:'TE Fora ponta',value:'400'},
    {component:'TUSD_ENERGY',band:'PEAK',measure:'BRL_MWH',label:'TUSD Ponta',value:'300'},
    {component:'TUSD_ENERGY',band:'OFF_PEAK',measure:'BRL_MWH',label:'TUSD Fora ponta',value:'200'},
    {component:'TUSD_DEMAND_USED',band:'ALL',measure:'BRL_KW',label:'Parcela utilizada',value:'20'},
    {component:'TUSD_DEMAND_UNUSED',band:'ALL',measure:'BRL_KW',label:'Parcela não utilizada',value:'15'},
  ],
};
const tariff={id:'tariff',root_id:'root',version:1,profile};
const values:ManualValues={peakKwh:'1000',offPeakKwh:'2000',measuredKw:'80',contractedKw:'100',usedKw:'80',unusedKw:'20',
  tusd:'1000',aclEnergy:'1000',ccee:'125.50',icms:'200',pis:'30',cofins:'70',fees:'100',waste:'40',aclTaxesIncluded:true,wasteIncluded:true};

it('includes the reported CCEE exactly once and separates measured from billed demand',()=>{
  expect(calculateManualHistory({...values,measuredKw:'75'},'GREEN',tariff)).toMatchObject({
    acr:'3900.00',aclBeforeFees:'2125.50',aclAfterFees:'2225.50',savings:'1674.50',savingsPercent:'42.94',waste:'40',utilization:'75.00',
  });
});

it('preserves missing measured demand without inferring it and adds excluded taxes and waste',()=>{
  const result=calculateManualHistory({...values,measuredKw:undefined,aclTaxesIncluded:false,wasteIncluded:false},'GREEN',tariff);
  expect(result.utilization).toBeNull();
  expect(result.aclAfterFees).toBe('2565.50');
});

it('withholds noncomparable savings and rejects a tariff without full coverage',()=>{
  expect(calculateManualHistory(values,'GREEN',{...tariff,profile:{...profile,taxTreatment:'NET'}}).savings).toBeNull();
  const unit={distributor:'CPFL Paulista',tariff_group:'A',tariff_subgroup:'A4',tariff_modality:'GREEN',consumption_class:'industrial'};
  expect(matchingHistoricalTariffs([tariff,{...tariff,id:'partial',version:2,profile:{...profile,endDate:'2025-02-27'}}],unit,'2025-02')).toEqual([tariff]);
});
