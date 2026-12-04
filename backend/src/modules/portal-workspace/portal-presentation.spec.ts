import {invoiceDueDate,PortalPresentationService,publishedUsage} from './portal-presentation.service';
import {reportEvidence} from '../bot-reports/report-evidence';
import {PortalPreparedService} from '../portal-prepared/portal-prepared.service';
const source=(month='2026-03',unitId='unit',measured='80',contracted='100')=>({month,unitId,publicationId:'publication',sourceHash:'a'.repeat(64),usageFields:[{key:'consumptionPeak',value:'100'},{key:'consumptionOffPeak',value:'900'},{key:'demandSingle',value:measured},{key:'unit:contracted_demand',value:contracted}]});
describe('Published customer consumption and demand',()=>{
 it('serves 100 unit views from one prepared annual selection without starting new jobs',async()=>{
  const from='2026-01',to='2026-12',units=Array.from({length:100},(_,index)=>({id:`unit-${index}`})),ids=units.map(({id})=>id);
  const t={organizationId:'org',role:'consulta',roleId:'reader',userId:'actor',portalCustomerScope:{customerId:'client',units}} as any;
  const publications=ids.map((id,index)=>source('2026-03',id,String(index+1),'100'));
  const payload={organizationId:'org',customerId:'client',from,to,unitId:null,...publishedUsage(publications,'org',ids,from,to)};
  const rpc=jest.fn().mockResolvedValue({data:{state:'READY',format:'portal-prepared/1',payload,revision:4}});
  const db={getClient:()=>({rpc})} as any,prepared=new PortalPreparedService(db);
  jest.spyOn(prepared,'enabled').mockReturnValue(true);
  const enabled=jest.replaceProperty(process,'env',{...process.env,PORTAL_CLIENT_WORKSPACE_ENABLED:'true'});
  try{
   const service=new PortalPresentationService(db,prepared);
   const results=await Promise.all(ids.map(unitId=>service.usage(t,{from:'2026-03',to:'2026-04',unitIds:unitId})));
   expect(results.map(value=>value.months[0].demand)).toEqual(ids.map((_,index)=>index+1));
   expect(results[0]).toMatchObject({unitId:ids[0],preparedView:{revision:4},sources:[{unitId:ids[0]}]});
   expect(results.every(value=>value.sources.length===1&&value.months[1].demand===null)).toBe(true);
   expect(rpc).toHaveBeenCalledTimes(100);
   expect(rpc.mock.calls.every(([name,args])=>name==='portal_prepared_view'&&JSON.stringify(args.p_query)===JSON.stringify({from,to}))).toBe(true);
   await expect(service.usage(t,{from,to,unitIds:'foreign'})).rejects.toMatchObject({status:403});
   expect(rpc).toHaveBeenCalledTimes(100);
   rpc.mockResolvedValue({error:{code:'42501'}});
   await expect(service.usage(t,{from,to,unitIds:ids[0]})).rejects.toMatchObject({status:403});
  }finally{enabled.restore();}
 });
 it('preserves missing months and computes weighted utilization from matching historical months',()=>{const r=publishedUsage([source(),source('2026-04','unit','180','200')],'org',['unit'],'2026-03','2026-05');expect(r.cards[0]).toMatchObject({contracted:200,contractedMonth:'2026-04',months:2,totalMonths:3});expect(r.cards[0].utilization).toBeCloseTo(260/300*100);expect(r.months[2].peak).toBeNull();expect(r.months[0].peak).toBe(100);expect(r.months[0].demand).toBe(80);});
 it('never presents partial unit totals as consolidated demand or consumption',()=>{const r=publishedUsage([source()],'org',['unit','other'],'2026-03','2026-03');expect(r.months[0]).toMatchObject({coveredUnits:1,expectedUnits:2,peak:null,demand:null});expect(r.cards).toEqual([]);});
 it('preserves proven zero without dividing by zero',()=>{const r=publishedUsage([source('2026-03','unit','0','0')],'org',['unit'],'2026-03','2026-03');expect(r.months[0].demand).toBe(0);expect(r.cards[0]).toMatchObject({contracted:0,utilization:null,months:0});});
 it('rejects repeated sources and foreign units, and does not sum blue bands into one demand',()=>{expect(()=>publishedUsage([source(),source()],'org',['unit'],'2026-03','2026-03')).toThrow();expect(()=>publishedUsage([source()],'org',['other'],'2026-03','2026-03')).toThrow();const row=source();row.usageFields=row.usageFields.filter(f=>!f.key.includes('demand'));row.usageFields.push({key:'demandPeak',value:'50'},{key:'demandOffPeak',value:'80'},{key:'unit:contracted_demand_peak',value:'100'},{key:'unit:contracted_demand_off_peak',value:'200'});const r=publishedUsage([row],'org',['unit'],'2026-03','2026-03');expect(r.months[0]).toMatchObject({demand:null,demandPeak:50,demandOffPeak:80});expect(r.cards.map(c=>c.utilization)).toEqual([50,40]);});
 it('rejects tampered legacy sources before projecting any private measurements',()=>{expect(()=>publishedUsage([{...source(),legacyPayload:{},legacyHash:'a'.repeat(64)}],'org',['unit'],'2026-03','2026-03')).toThrow();});
 it('rejects missing and malformed source months instead of leaking unmatched sources',()=>{for(const month of [undefined,'2026-13','2025-01'])expect(()=>publishedUsage([{...source(),month}],'org',['unit'],'2026-03','2026-03')).toThrow();});
});
describe('Existing invoice due date evidence',()=>{
 const raw=(date:string)=>({documents:[{fields:{VendorName:{content:'CPFL Paulista'},DueDate:{content:date,confidence:.99}}}],keyValuePairs:[{key:{content:'Classifica\u00e7\u00e3o'},value:{content:'Tarifa Verde Livre-A4 Industrial'}}],tables:[]});
 it('uses a due date independently from the month and rejects invalid dates',()=>{expect(invoiceDueDate(raw('15/05/2026'))).toBe('2026-05-15');expect(invoiceDueDate(raw('31/02/2026'))).toBeNull();expect(invoiceDueDate({})).toBeNull();});
 it('does not resolve a contradictory due date by confidence',()=>{const r:any=raw('15/05/2026');r.tables=[{rowCount:2,columnCount:1,cells:[{rowIndex:0,columnIndex:0,content:'Vencimento'},{rowIndex:1,columnIndex:0,content:'16/05/2026'}]}];expect(invoiceDueDate(r)).toBeNull();});
});
describe('EVA payment evidence boundary',()=>{
 it('only includes scoped customer declarations with an explicit non-bank basis',()=>{const row={id:'receipt',unitId:'unit',month:'2026-03',state:'PAID',actorId:'actor',declaredAt:'2026-10-21',revision:1,basis:'CLIENT_DECLARATION_NOT_BANK_CONFIRMATION'};const e=reportEvidence({period:{from:'2026-03',to:'2026-04'},clientPaymentDeclarations:[row,{...row,id:'foreign',unitId:'other'}]},{unitId:'unit',unitName:'Unit',audience:'client'});const payments=e.filter(x=>x.id.startsWith('client-payment'));expect(payments).toHaveLength(1);expect(payments[0].value).toContain('nunca afirmar quitação bancária');expect(payments[0].value).toContain('actor');});
});

it('exposes partial published subtotals separately while complete consolidation remains null',()=>{const r=publishedUsage([source()],'org',['unit','other'],'2026-03','2026-04');expect(r.months[0]).toMatchObject({peak:null,demand:null,available:{peak:100,offPeak:900,demand:80},coverage:{peak:1,demand:1},coveredUnits:1,expectedUnits:2});expect(r.months[1].available.peak).toBeNull();expect(r.cards).toEqual([]);});
