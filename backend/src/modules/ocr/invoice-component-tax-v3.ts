import {validatedFlagReference} from './aneel-tariff-flags.model';
import {supplementalTariffFlagReference} from './supplemental-tariff-flag-reference';
import {invoiceComparisonV2} from './invoice-comparison-v2';
import {globalModelLayout} from './eva-global-model';
import type {InvoiceComparison} from './eva-tariff-workbench.model';

const S=1000000n,R=100000000n;
const norm=(s:unknown)=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const dec=(s:unknown)=>{if(typeof s!=='string'||!/^\d{1,12}(\.\d{1,6})?$/.test(s))throw Error('Quantidade ou tarifa sem fonte decimal.');const [a,b='']=s.split('.');return BigInt(a)*S+BigInt(b.padEnd(6,'0'));};
const cents=(s:string)=>{if(!/^-?\d{1,12}\.\d{2}$/.test(s))throw Error('Valor sem conciliação.');return BigInt(s.replace('.',''));};
const fixed=(n:bigint,p=2)=>{const s=(n<0n?-n:n).toString().padStart(p+1,'0');return (n<0n?'-':'')+s.slice(0,-p)+'.'+s.slice(-p);};
const round=(n:bigint,d:bigint)=>{if(d<=0n)throw Error('Base tributária inválida.');return (n<0n?-1n:1n)*(((n<0n?-n:n)+d/2n)/d);};
export function demandConsumptionRule(contracted:string,measured:string){
 const c=dec(contracted),m=dec(measured);if(c<=0n)throw Error('Demanda contratada sem valor positivo.');
 return {contracted,measured,unused:fixed(c>m?c-m:0n,6),limit:fixed(c*105n/100n,6),tolerancePercent:'5.00',exceedsTolerance:m*100n>c*105n,excess:fixed(m*100n>c*105n?m-c:0n,6),method:'REN1000_ART301_CONSUMPTION_5_PERCENT'};
}
/** A common rational gross-up, independent of distributor name and without binary money arithmetic. */
export function componentGross(n:bigint,d:bigint,rates:{icms:string;pis:string;cofins:string},icms=true){
 const i=icms?dec(rates.icms):0n,p=dec(rates.pis),c=dec(rates.cofins);if(i>=R||p+c>=R)throw Error('Alíquota incompatível com cálculo por dentro.');
 const gn=n*R*R,gd=d*(R-i)*(R-p-c),gross=round(gn*100n,gd),net=round(n*100n,d),icmsValue=round(gn*i*100n,gd*R),pis=round(gn*(R-i)*p*100n,gd*R*R),cofins=gross-net-icmsValue-pis;
 return {amount:fixed(gross),netAmount:fixed(net),taxes:{icmsAmount:fixed(icmsValue),pisAmount:fixed(pis),cofinsAmount:fixed(cofins)},roundingAdjustment:fixed(cofins-round(gn*(R-i)*c*100n,gd*R*R)),proof:{netNumerator:n.toString(),netDenominator:d.toString(),grossNumerator:gn.toString(),grossDenominator:gd.toString(),rates:{...rates,icms:icms?rates.icms:'0'},method:'ICMS_INSIDE_PIS_COFINS_EXCLUDE_ICMS',rounding:'HALF_UP_GROSS_AND_TAX_CENTS_WITH_DISCLOSED_RESIDUAL'}};
}
function rational(line:any){
 const quantity=dec(line.quantity);if(line.proportional){const proof=line.proportional;if(!Number.isInteger(proof.days)||proof.days<1||!Array.isArray(proof.segments)||proof.segments.reduce((n:number,s:any)=>n+s.days,0)!==proof.days)throw Error('Ciclo tarifário inválido.');const weighted=proof.segments.reduce((n:bigint,s:any)=>n+dec(s.rate)*BigInt(s.days),0n);if(weighted.toString()!==proof.weightedMicroRateDays)throw Error('Memória de vigência alterada.');return [quantity*weighted,S*S*BigInt(proof.days)*(line.measure==='BRL_MWH'?1000n:1n)];}
 return [quantity*dec(line.value),S*S*(line.measure==='BRL_MWH'?1000n:1n)];
}
export function repriceComponentGross(line:any,quantity:string,rateOverride?:string){const candidate={...line,quantity,...(rateOverride!==undefined?{value:rateOverride,proportional:undefined}:{})},[n,d]=rational(candidate);return componentGross(n,d,line.proof.rates,line.component!=='TUSD_DEMAND_UNUSED').amount;}
function ratesOf(base:InvoiceComparison){
 const get=(code:string)=>{const found=base.taxes?.filter(t=>t.code===code&&t.printedRate?.value!=null);if(found?.length!==1||!found[0].printedRate.source)throw Error('Alíquota e fonte da competência não demonstradas: '+code);dec(found[0].printedRate.value);return found[0].printedRate.value;};
 return {icms:get('icmsAmount'),pis:get('pisAmount'),cofins:get('cofinsAmount')};
}
/** The unchanged V2 first verifies identity, invoice total, tax extraction and library validity.
 * V3 then builds a separate ACR fiscal base; it never rewrites the original invoice or OCR. */
export function invoiceComponentTaxV3(c:any,p:any,libraries:any[]):InvoiceComparison{
 const expanded=libraries.map(lib=>!Array.isArray(lib?.profile?.items)?lib:({...lib,profile:{...lib.profile,items:[...lib.profile.items,...lib.profile.items.filter((i:any)=>i.component==='TUSD_DEMAND_USED'&&!lib.profile.items.some((x:any)=>x.component==='TUSD_DEMAND_UNUSED'&&x.band===i.band)).map((i:any)=>({...i,component:'TUSD_DEMAND_UNUSED',label:'Demanda não utilizada · mesma TUSD líquida'}))]}}));
 const base=invoiceComparisonV2(c,p,expanded),r:InvoiceComparison={...base,method:'COMPONENT_TAXES_V3',amount:null,lines:[],retained:[],taxes:base.taxes,observations:[...base.observations.filter(o=>o.startsWith('Ciclo mensal completo da CPFL:')||o.startsWith('Créditos impressos como magnitudes:')||o.startsWith('Subtotal de créditos sem descrição')||o.startsWith('Rubricas documentais por valor:')),'ACR recalculado por componente: ICMS por dentro na parcela utilizada; demanda não utilizada sem ICMS. PIS/Cofins calculados sobre a base sem ICMS. Valores ACL da fatura preservados.'],missing:[...base.missing]};
 if(base.amount===null||base.missing.length)return r;
 try{
  const rates=ratesOf(base),layout:ReturnType<typeof globalModelLayout>=c.layout??globalModelLayout(c.source.raw),rows=layout.operations.filter(row=>['CHARGE','CREDIT'].includes(row.role)),demand=rows.filter(row=>row.role==='CHARGE'&&['DEMAND_BILLED','DEMAND_UNUSED'].includes(row.component));
  const adjusted:any[]=[],documentedDifferences=rows.filter(row=>row.component==='DEMAND_CONTRACT_DIFFERENCE'),appliedDifferences=new Set<string>();
  for(const line of base.lines){
   if(!['TUSD_DEMAND_USED','TUSD_DEMAND_UNUSED'].includes(line.component)){adjusted.push({...line});continue;}
   if(line.component==='TUSD_DEMAND_UNUSED')continue;
   const band=line.band,ds=demand.filter(row=>(row.period==='UNSPECIFIED'?'ALL':row.period)===band);
   const explicitUnused=ds.filter(row=>row.component==='DEMAND_UNUSED'||/DEMANDA\s+NAO\s+UTILIZADA/.test(norm(row.fields.description.text)));
   let used=ds.filter(row=>!explicitUnused.includes(row)),unused=explicitUnused;
   let roundedPartition:{billedUnusedKw:string;calculatedUnusedKw:string}|undefined;
   if(!unused.length&&ds.length===2){
    const taxed=ds.filter(row=>row.fields.icmsAmount?.decimal&&dec(row.fields.icmsAmount.decimal)>0n),contract=c.unit[band==='PEAK'?'contracted_demand_peak':band==='OFF_PEAK'?'contracted_demand_off_peak':'contracted_demand'];
    if(contract==null||!Number.isFinite(Number(contract))||Number(contract)<=0)throw Error('Demanda contratada '+band+': cadastro sem valor positivo e nenhum período documental aprovado cobre a competência. Informe/confira o CUSD; biblioteca tarifária não precisa ser recadastrada.');
    const quantities=ds.map(row=>String(row.fields.quantity.decimal??''));
    const total=quantities.reduce((sum,q)=>sum+dec(q),0n),contracted=dec(String(contract));
    const context=band+' · fatura '+quantities.join(' + ')+' kW · contratada '+contract+' kW';
    if(taxed.length!==1)throw Error('Conferir a partição da demanda faturada contra a demanda contratada: '+context+'. Identifique na fatura uma única parcela utilizada com ICMS.');
    used=taxed;unused=ds.filter(row=>row!==taxed[0]);
    const billedUnused=unused[0].fields.quantity.decimal!,calculatedUnused=contracted-dec(used[0].fields.quantity.decimal);
    if(total!==contracted){
     // Reconcile only rounding supported by the two printed quantities.
     // Integer quantities carry too little precision to justify adjustment.
     const precision=quantities.map(q=>q.split('.')[1]?.length??0);
     const tolerance=precision.every(d=>d>=2)?precision.reduce((n,d)=>n+10n**BigInt(6-d),0n)/2n:0n;
     const discrepancy=total>contracted?total-contracted:contracted-total;
     if(calculatedUnused<=0n||dec(billedUnused)<=0n||discrepancy>tolerance)throw Error('Conferir a partição da demanda faturada contra a demanda contratada: '+context+'. Confira o CUSD da competência e as duas rubricas na fatura.');
     roundedPartition={billedUnusedKw:billedUnused,calculatedUnusedKw:fixed(calculatedUnused,6)};
     r.observations.push('Na memória ACR, a diferença de arredondamento entre as duas parcelas da demanda foi conciliada com o volume contratado. Quantidades e valores da fatura original foram preservados.');
    }
   }
   if(!used.length||used.length>1||unused.length>1)throw Error('Parcelas de demanda ambíguas: '+band);
   for(const [component,group] of [['TUSD_DEMAND_USED',used],['TUSD_DEMAND_UNUSED',unused]] as const){if(!group.length)continue;const reconciliation=component==='TUSD_DEMAND_UNUSED'?roundedPartition:undefined;const q=reconciliation?.calculatedUnusedKw??group[0].fields.quantity.decimal;if(!q)throw Error('Quantidade faturada da demanda ausente.');adjusted.push({...line,component,label:component==='TUSD_DEMAND_USED'?'Demanda utilizada':'Demanda não utilizada',quantity:q,quantitySource:group[0].source,partitionMethod:reconciliation?'CONTRACT_MINUS_USED_PRINTED_ROUNDING':explicitUnused.length?'EXPLICIT_BILLED_COMPONENT':'CONTRACT_TOTAL_MINUS_POSITIVE_ICMS_BILLED_SHARE',...(reconciliation?{demandRounding:reconciliation}:{})});}
   const contract=c.unit[band==='PEAK'?'contracted_demand_peak':band==='OFF_PEAK'?'contracted_demand_off_peak':'contracted_demand'];
   if(contract!=null){const proof=demandConsumptionRule(String(contract),used[0].fields.quantity.decimal!);(r as any).demandRules=[...((r as any).demandRules??[]),{band,...proof,source:used[0].source}];
    const amountOnly=documentedDifferences.filter(row=>(row.period==='UNSPECIFIED'?'ALL':row.period)===band);
    if(amountOnly.length){
     if(amountOnly.length!==1||unused.length||ds.length!==1||!amountOnly[0].issues.includes('DOCUMENTED_AMOUNT_ONLY_BILLING')||['quantity','aneelRate','grossRate'].some(k=>amountOnly[0].fields[k]?.text.trim()))throw Error('Diferença documental de demanda exige uma única partição comprovada.');
     if(dec(proof.unused)===0n&&cents(amountOnly[0].fields.amount.decimal!)>0n)throw Error('Diferença de demanda cobrada sem saldo contratual não utilizado; conferir cadastro e fonte.');
     appliedDifferences.add(amountOnly[0].source);
     if(dec(proof.unused)>0n)adjusted.push({...line,component:'TUSD_DEMAND_UNUSED',label:'Demanda não utilizada · contratada menos faturada',quantity:proof.unused,quantitySource:'Cadastro '+c.unit.id+' · demanda contratada '+contract+' kW menos '+used[0].fields.quantity.decimal+' kW · '+used[0].source,partitionMethod:'REGISTERED_CONTRACT_MINUS_DOCUMENTED_BILLED_USED',documentaryDifference:{source:amountOnly[0].source,amount:amountOnly[0].fields.amount.decimal,quantityPrinted:false,ratePrinted:false}});
     r.observations.push('A diferença contratual da fatura informa somente valor. No ACR, a parcela não utilizada foi calculada pelo contrato vigente menos a demanda faturada comprovada, com tarifa da biblioteca e sem ICMS; quantidade e tarifa não foram extraídas do valor monetário.');
    }
   }
  }
  if(documentedDifferences.some(row=>!appliedDifferences.has(row.source)))throw Error('Diferença documental de demanda sem contrato e parcela faturada compatíveis.');
  const flag=tariffFlag(c,p,layout,base);
  for(const line of [...adjusted,...flag]){const [n,d]=rational(line),gross=componentGross(n,d,rates,line.component!=='TUSD_DEMAND_UNUSED');r.lines.push({...line,...gross,taxTreatment:'GROSS',netRate:line.value});}
  const excluded=new Set(['TE','TUSD_ENERGY','DEMAND_BILLED','DEMAND_UNUSED','DEMAND_CONTRACT_DIFFERENCE','ACL_DISTRIBUTOR_INFORMATION','ACL_ENERGY_DISCOUNT','TARIFF_SUBSIDY','SUBSIDY_CREDIT','CDE_WATER_SCARCITY','CDE_COVID','TARIFF_FLAG','REFUND']);
  for(const row of rows){if(excluded.has(row.component))continue;const amount=row.fields.amount.decimal!;cents(amount);r.retained.push({kind:['REACTIVE_ENERGY','REACTIVE_DEMAND'].includes(row.component)?'REACTIVE':'INVOICE_CHARGE',label:row.component==='DEMAND_EXCESS'?'Ultrapassagem de demanda · '+row.fields.description.text:row.fields.description.text,amount,source:row.source,quantity:row.fields.quantity?.decimal??null,note:'Valor final conciliado da fatura; mantido uma vez, sem novos tributos.'});}
  const keys=['icmsAmount','pisAmount','cofinsAmount'];
  r.acrTaxes=keys.map(code=>({code,scenario:'ACR',amount:fixed(r.lines.reduce((n,line)=>n+cents(line.taxes[code]),0n)),printedRate:base.taxes!.find(t=>t.code===code).printedRate,method:'RECALCULATED_COMPONENT_INSIDE',summarySource:'Memória fiscal ACR V3',cells:r.lines.map(line=>({source:line.source,amount:line.taxes[code],component:line.component})),note:'Imposto já incluído nos valores brutos das linhas; não somar novamente.'}));
  r.supplierIcms=supplierInside(p,rates.icms,base.taxes!.find(t=>t.code==='icmsAmount').printedRate.source);
  r.amount=fixed(r.lines.reduce((n,line)=>n+cents(line.amount),0n)+r.retained.reduce((n,row)=>n+cents(row.amount),0n));
  if(cents(r.amount)<0n)throw Error('ACR total negativo.');
  r.observations.push('Devoluções da fatura ACL permanecem no total original do ACL e não reduzem automaticamente o ACR. Ajustes ACR exigem fonte e cenário documentados.');
  r.observations.push('Bandeira incluída somente no ACR com fonte e vigência. Descontos de energia ACL, subvenções e encargos específicos do ACL não são transferidos ao ACR. Reativos e ultrapassagem faturados são desperdícios já contidos no fechamento.');
 }catch(e){r.amount=null;r.missing.push(e instanceof Error?e.message:'Composição fiscal por componente indisponível.');}
 return r;
}
export function supplierInside(p:any,rate:string,source:string){
 const treatment=p.fields?.find((f:any)=>f.key==='supplier:tax'&&f.state==='FILLED')?.value;
 const amount=p.operational?.supplier?.amount;if(!amount)throw Error('Valor do fornecedor ausente.');
 if(treatment==='PER_INVOICE'){
  const draft=p.contractDraft,components=draft?.supplier?.invoiceComponents;
  if(draft?.format!=='supplier-invoice-evidence-1'||!draft.source?.invoiceSetHash||!Array.isArray(components)||!components.length||components.reduce((n:bigint,x:any)=>n+cents(x.amount),0n)!==cents(amount))throw Error('Conjunto de notas sem composição fiscal conciliada.');
  const i=dec(rate);if(i>=R)throw Error('ICMS fornecedor inválido.');
  const lines=components.map((x:any)=>{const base=cents(x.amount);if(!['INCLUDED','NET_DESTINATION_ICMS'].includes(x.taxTreatment))throw Error('Confirme o tratamento fiscal da nota '+x.documentId+'.');const gross=x.taxTreatment==='INCLUDED'?base:round(base*R,R-i);return {documentId:x.documentId,fileHash:x.fileHash,base:x.amount,amount:fixed(gross),icmsAmount:fixed(gross-base),treatment:x.taxTreatment,source:x.taxConfirmation?.reason??x.taxEvidence?.source};});
  const gross=lines.reduce((n:bigint,x:any)=>n+cents(x.amount),0n),tax=lines.reduce((n:bigint,x:any)=>n+cents(x.icmsAmount),0n);
  return {method:'ICMS_INSIDE',base:amount,rate,icmsAmount:fixed(tax),amount:fixed(gross),additional:tax>0n,source,treatment:'PER_INVOICE',invoiceSetHash:draft.source.invoiceSetHash,components:lines,note:'ICMS apurado por nota, com valores já incluídos preservados e acréscimos por dentro somente nas parcelas líquidas. Média nominal não substitui bases fiscais individuais.'};
 }
 if(['GROSS','INCLUDED','EXEMPT','NOT_APPLICABLE','COMPONENTS_CONFIRMED'].includes(treatment))return {method:'PRESERVED_CONFIRMED_TREATMENT',base:amount,icmsAmount:'0.00',amount,additional:false,source,treatment};
 const base=cents(amount),i=dec(rate);if(i>=R)throw Error('ICMS fornecedor inválido.');const gross=round(base*R,R-i);
 return {method:'ICMS_INSIDE',base:amount,rate,icmsAmount:fixed(gross-base),amount:fixed(gross),additional:true,source,treatment:'NET_WITH_ICMS_INSIDE',note:'Política de fechamento solicitada pelo responsável: ICMS por dentro sobre energia líquida; PIS/Cofins não reaplicados. Não declara pagamento.'};
}
function tariffFlag(c:any,p:any,layout:any,base:InvoiceComparison){
 const texts=(layout.blocks??[]).filter((b:any)=>b.kind==='FLAGS_GD').map((b:any)=>({text:norm(b.rows.flatMap((r:any)=>r.cells.map((cell:any)=>cell.value.text)).join(' ')),source:b.source}));
 const matches=texts.flatMap((b:any)=>[...b.text.matchAll(/\b(VERDE|AMARELA|VERMELHA(?:\s+(?:PATAMAR\s+)?[12]))\s+(\d{1,2})\s+DIAS\b/g)].map((m:any)=>({color:m[1],days:Number(m[2]),source:b.source})));
 const fields=layout.fields??[],cycleDays=Number(fields.find((f:any)=>f.name==='billingDays')?.value?.text);
 const registered=(c.captured?.parameters??[]).filter((x:any)=>x.kind==='TARIFF'&&x.component_code==='TARIFF_FLAG'&&x.scenario==='ACR'&&x.organization_id===c.unit.organization_id&&x.consumer_unit_id===c.unit.id&&x.customer_id===c.unit.customer_id&&x.status==='APPROVED'&&x.treatment==='NET'&&x.source?.trim()&&x.start_date<=c.month+'-01'&&x.end_date>=c.month+'-'+String(new Date(Number(c.month.slice(0,4)),Number(c.month.slice(5)),0).getDate()));
 let rate:string,source:string;
 if(registered.length){return base.lines.filter(line=>line.component==='TE').map(line=>{const matches=registered.filter((x:any)=>x.time_band==='ALL'||x.time_band===line.band);if(matches.length!==1||!['BRL_KWH','BRL_MWH'].includes(matches[0].measure))throw Error('Bandeira ACR: conferir tarifa única para o posto '+line.band);const record=matches[0];if(!Number.isInteger(record.revision)||record.revision<1||!record.unit_context||['distributor','tariff_group','tariff_subgroup','tariff_modality','state','consumption_class','free_market'].some(key=>(record.unit_context[key]??null)!==(c.unit[key]??null)))throw Error('Bandeira ACR: contexto cadastral ou revisão da tarifa mudou.');dec(record.amount_text);return {component:'TARIFF_FLAG',label:'Adicional de bandeira tarifária',band:line.band,measure:record.measure,value:record.amount_text,quantity:line.quantity,quantitySource:line.quantitySource,source:'Parâmetro '+record.id+' r'+record.revision+' · '+record.source};});}
 else {
  const official=c.officialTariffFlag;
  if(official){
   const ref=validatedFlagReference(official,c.unit.organization_id,c.month);
   if(!ref)throw Error('Bandeira ACR: referência oficial divergente ou pendente de revisão.');
   if(matches.length!==1||matches[0].days!==cycleDays||!Number.isInteger(cycleDays)||matches[0].color.replace('PATAMAR ','')!==ref.color)throw Error('Bandeira ACR: cor ou dias da fatura divergem da referência oficial; confira o ciclo.');
   return base.lines.filter(line=>line.component==='TE').map(line=>({component:'TARIFF_FLAG',label:'Adicional de bandeira tarifária',band:line.band,measure:'BRL_KWH',value:ref.rate,quantity:line.quantity,quantitySource:line.quantitySource,source:'ANEEL · '+ref.month+' · '+ref.color+' · referência '+ref.id+' v'+ref.version+' · SHA-256 '+ref.hash+' · '+ref.urls.join(' · ')}));
  }
  if(matches.length!==1||!Number.isInteger(cycleDays)||matches[0].days!==cycleDays)throw Error('Bandeira ACR: conferir cor, dias e tarifa vigente; CDE não substitui bandeira.');
  // A dated public evidence set, not an indefinitely extended regulatory constant.
  const juneSource='https://www.gov.br/aneel/pt-br/assuntos/tarifas/bandeiras-tarifarias';
  const juneConfirmed=c.month==='2026-06'&&matches[0].color==='AMARELA';
  const julyConfirmed=c.month==='2026-07'&&matches[0].color==='AMARELA',julySource='https://www.gov.br/aneel/pt-br/assuntos/noticias/2026-defeso-eleitoral/bandeira-tarifaria-em-julho-permanece-amarela/';
  const supplemental=supplementalTariffFlagReference(c.month),augustConfirmed=!!supplemental&&matches[0].color===supplemental.color;
  if((c.month<'2024-04'||c.month>'2026-05')&&!juneConfirmed&&!julyConfirmed&&!augustConfirmed)throw Error('Bandeira ACR: cadastre a tarifa vigente e sua fonte para esta competência.');
  rate=({VERDE:'0.000000',AMARELA:'0.018850','VERMELHA 1':'0.044630','VERMELHA 2':'0.078770'} as any)[matches[0].color.replace('PATAMAR ','')];if(!rate)throw Error('Patamar da bandeira não identificado.');
  source=(augustConfirmed?supplemental!.label+' · '+supplemental!.source:julyConfirmed?'ANEEL, bandeira amarela julho/2026: R$1,885 por 100kWh · '+julySource:juneConfirmed?'ANEEL, bandeira amarela junho/2026: R$1,885 por 100kWh · '+juneSource:'CCEE boletim público nº97 maio/2026, tabela2 / REH3306/2024')+' · '+matches[0].source+' · '+matches[0].days+' dias';
 }
 const record=registered[0],measure=record?.measure??'BRL_KWH';dec(rate!);
 return base.lines.filter(line=>line.component==='TE').map(line=>({component:'TARIFF_FLAG',label:'Adicional de bandeira tarifária',band:line.band,measure,value:rate!,quantity:line.quantity,quantitySource:line.quantitySource,source}));
}
