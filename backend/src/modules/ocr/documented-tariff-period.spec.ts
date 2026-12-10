import {documentedTariffPeriod,proportionalTariff,documentedSettlementEnabled,documentedLineAmount} from './documented-tariff-period';
const unit={organization_id:'org',distributor:'Test',tariff_group:'B',tariff_subgroup:'B3',tariff_modality:'CONVENTIONAL',consumption_class:'GENERAL'};
const lib=(id:string,start:string,end:string,rate='1'):any=>({id,version:1,organization_id:'org',profile:{distributor:'Test',group:'B',subgroup:'B3',modality:'CONVENTIONAL',category:'Geral',consumptionClass:'GENERAL',startDate:start,endDate:end,taxTreatment:'NET',source:'Official source '+id,notes:'',items:[{component:'TE',band:'ALL',measure:'BRL_KWH',value:rate,label:'TE'}]}});
const layout=(previous='31/03/2026',current='30/04/2026',days='30')=>({fields:[['previousReading',previous],['currentReading',current],['billingDays',days]].map(([name,text])=>({name,source:'invoice:'+name,value:{text,issues:[]}}))});
describe('Documented tariff periods — REN1000 art173§2',()=>{
 it('weights 23 old and 7 new days without distributing measured consumption',()=>{const rows=[lib('old','2026-01-01','2026-04-23'),lib('new','2026-04-24','2026-12-31','2')],before=JSON.stringify(rows),p=documentedTariffPeriod(rows,unit,'2026-04',layout())!;expect(p.segments.map(s=>s.days)).toEqual([23,7]);expect(p.days).toBe(30);expect(proportionalTariff(p,rows[0].profile.items[0],'100')).toMatchObject({amount:'123.33',displayRate:'1.233333',proof:{weightedMicroRateDays:'37000000',days:30}});expect(JSON.stringify(rows)).toBe(before);});
 it('handles leap day, exact boundaries and a single tariff',()=>{const r=lib('one','2024-02-01','2024-02-29','2'),p=documentedTariffPeriod([r],unit,'2024-02',layout('31/01/2024','29/02/2024','29'))!;expect(p.days).toBe(29);expect(proportionalTariff(p,r.profile.items[0],'100').amount).toBe('200.00');});
 it('converts MWh rates only at the final amount, without rounding daily cents',()=>{const r=lib('one','2026-01-01','2026-12-31','271.19');r.profile.items[0].measure='BRL_MWH';const p=documentedTariffPeriod([r],unit,'2026-04',layout())!;expect(proportionalTariff(p,r.profile.items[0],'93591.68').amount).toBe('25381.13');});
 it.each(['gap','overlap','unknown tax','wrong tenant','superseded net','missing source','changed unit','invalid day count','duplicate date','invalid date'])('blocks %s',kind=>{const a=lib('old','2026-01-01','2026-04-23'),b=lib('new','2026-04-24','2026-12-31','2'),rows=[a,b],l:any=layout();if(kind==='gap')b.profile.startDate='2026-04-25';if(kind==='overlap')b.profile.startDate='2026-04-23';if(kind==='unknown tax')b.profile.taxTreatment='UNKNOWN';if(kind==='wrong tenant')b.organization_id='other';if(kind==='superseded net')rows.push({...b,id:'revision',previous_id:b.id,version:2,profile:{...b.profile,taxTreatment:'UNKNOWN'}});if(kind==='missing source')b.profile.source='';if(kind==='invalid day count')l.fields[2].value.text='31';if(kind==='duplicate date')l.fields.push({...l.fields[0],value:{text:'30/03/2026',issues:[]}});if(kind==='invalid date')l.fields[0].value.text='31/02/2026';if(kind==='changed unit'){b.profile.items[0].measure='BRL_MWH';const p=documentedTariffPeriod(rows,unit,'2026-04',l)!;expect(()=>proportionalTariff(p,a.profile.items[0],'100')).toThrow();return;}expect(()=>documentedTariffPeriod(rows,unit,'2026-04',l)).toThrow();});
 it('does not fabricate a cycle if the invoice has no dates',()=>expect(documentedTariffPeriod([],unit,'2026-04',{})).toBeNull());
 it('is off by default',()=>{const old=process.env.EVA_DOCUMENTED_SETTLEMENTS_ENABLED;delete process.env.EVA_DOCUMENTED_SETTLEMENTS_ENABLED;expect(documentedSettlementEnabled()).toBe(false);if(old!==undefined)process.env.EVA_DOCUMENTED_SETTLEMENTS_ENABLED=old;});
});

it('retains exact rational precision when editing another field of an existing study',()=>{const a=lib('a','2026-01-01','2026-04-23'),b=lib('b','2026-04-24','2026-12-31','2'),p=documentedTariffPeriod([a,b],unit,'2026-04',layout())!,item=a.profile.items[0],w=proportionalTariff(p,item,'100000'),line={...item,value:w.displayRate,proportional:w.proof};expect(w.amount).toBe('123333.33');expect(documentedLineAmount(line,'100000')).toBe('123333.33');expect(documentedLineAmount(line,'100000','1')).toBe('100000.00');line.proportional.days++;expect(()=>documentedLineAmount(line,'100000')).toThrow();});

it('coalesces matching verified key/value and table dates and day counts without losing their sources',()=>{const l=layout();l.fields.push(...l.fields.map(f=>({...f,source:'table:'+f.name})));const p=documentedTariffPeriod([lib('one','2026-01-01','2026-12-31')],unit,'2026-04',l)!;expect(p.days).toBe(30);expect(p.readingSources).toHaveLength(6);expect(proportionalTariff(p,lib('one','2026-01-01','2026-12-31').profile.items[0],'100').amount).toBe('100.00');});
it.each(['UNVERIFIED_SOURCE','CONFIDENCE_REQUIRES_REVIEW'])('does not waive the proof of a corroborating source with %s',issue=>{const l:any=layout();l.fields.push({...l.fields[0],source:'unverified table',value:{...l.fields[0].value,issues:[issue]}});expect(()=>documentedTariffPeriod([lib('one','2026-01-01','2026-12-31')],unit,'2026-04',l)).toThrow('fonte íntegra');});
it('rejects different printed day counts even when both dates agree',()=>{const l=layout();l.fields.push({name:'billingDays',source:'another table',value:{text:'31',issues:[]}});expect(()=>documentedTariffPeriod([],unit,'2026-04',l)).toThrow('Dias impressos');});

describe('Documented full-month CPFL ACL cycle',()=>{
 const billed={...layout('01/10/2026','31/10/2026','31'),layoutId:'cpfl-paulista-a'};
 const acl={...unit,free_market:true};
 const tariffs=[lib('first','2026-10-01','2026-10-01'),lib('rest','2026-10-02','2026-10-31','2')];
 it('includes the printed first day even when the corrected invoice was issued later',()=>{
  const issued={...billed,fields:[...billed.fields,{name:'issueDate',source:'invoice:issue',value:{text:'02/12/2026',issues:[]}}]};
  expect(documentedTariffPeriod(tariffs,acl,'2026-10',issued)).toMatchObject({start:'2026-10-01',end:'2026-10-31',days:31,inclusiveMonth:true,segments:[{days:1},{days:30}]});
 });
 it.each(['non-ACL','other layout','partial month','wrong printed count'])('rejects an unexplained inclusive count for %s',kind=>{
  const source=structuredClone(billed);
  if(kind==='other layout')source.layoutId='other';
  if(kind==='partial month'){source.fields[0].value.text='02/10/2026';source.fields[2].value.text='30';}
  if(kind==='wrong printed count')source.fields[2].value.text='32';
  expect(()=>documentedTariffPeriod(tariffs,kind==='non-ACL'?unit:acl,'2026-10',source)).toThrow('Dias impressos');
 });
});
