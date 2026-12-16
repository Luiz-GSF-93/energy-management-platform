export type GuidedQuestion={key:string;unitId:string;section:string;code:string;unitName?:string;messages:string[];label:string;parts?:GuidedQuestion[];suggestions:{label:string;value:unknown;source:string}[]};
const supplierCoverage='SUPPLIER_ENERGY_COVERAGE';
const sections:Record<string,string>={invoice:'rubricas e impostos da fatura',costs:'custos da competência',monthly:'medições da fatura',library:'tarifas e tributos ACR',parameters:'tarifas e tributos',supply:'nota e condições do fornecedor',management:'honorários',distributor:'identificação da unidade',source:'fontes pendentes'};
export function guidedQuestions(report:any):GuidedQuestion[]{
 if(!report||!Array.isArray(report.units)||report.approvalEligible&&!(report.preparationPolicy?.reservations??[]).some((r:any)=>['CCEE_COVERAGE','CCEE_ESTIMATE_REVIEW','SUPPLIER_INVOICE_COVERAGE','SUPPLIER_INVOICE_TAX'].includes(r.code)))return [];
 const roots=new Map<string,GuidedQuestion>();
 const add=(unit:any,section:string,code:string,message:string)=>{
  if(code===supplierCoverage||/^A NF foi preenchida, mas falta conciliar /i.test(message)){section='supply';code=supplierCoverage;}
  if(/Conciliação da fatura|Resumo de impostos não conciliado|Quantidade, tarifa e valor divergem|rubricas não conciliam/i.test(message))section='invoice';
  if(/^(?:Demanda contratada |Conferir a partição da demanda faturada|Demanda não utilizada diverge|Parcelas de demanda ambíguas)/i.test(message)){section='library';code='DEMAND_PARTITION';}
  const key=unit.id+':'+(['CCEE_ESTIMATE_REVIEW','CCEE_COVERAGE','DEMAND_PARTITION',supplierCoverage].includes(code)?code:section),old=roots.get(key);
  if(old){if(!old.messages.includes(message))old.messages.push(message);return;}
  const pattern=section==='costs'?/^costs:|^supplier:tax/:section==='monthly'?/^consumption|^demand|^reactive/:section==='supply'?/^supplier:/:section==='management'?/^fee:/:code==='DEMAND_PARTITION'?/^unit:contracted_demand|^demand/:/^tariff:|^tax:|^acr:/;
  roots.set(key,{key,unitId:unit.id,unitName:unit.name??unit.id,section,code,label:code==='CCEE_COVERAGE'?'Quais são os custos CCEE desta competência?':code==='SUPPLIER_INVOICE_TAX'?'Como considerar o ICMS da nota do fornecedor?':code==='CCEE_ESTIMATE_REVIEW'?'Posso conferir os custos CCEE estimados com você?':'Vamos confirmar '+(sections[section]??sections.source)+'?',messages:[message],suggestions:(unit.fields??[]).filter((f:any)=>f.state==='FILLED'&&f.source&&pattern.test(f.key)).slice(0,20).map((f:any)=>({label:f.label??f.key,value:f.value,source:f.source}))});
 };
 for(const unit of report.units){
  // Supplementary reviews may be preserved as reservations after deterministic
  // filling. They still need an editable answer, not only a summary paragraph.
  for(const r of report.preparationPolicy?.reservations??[]){
   if(r.unitId!==unit.id||!r.message)continue;
   if(['CCEE_COVERAGE','CCEE_ESTIMATE_REVIEW'].includes(r.code))add(unit,'costs',r.code,String(r.message));
   else if(['SUPPLIER_INVOICE_COVERAGE','SUPPLIER_INVOICE_TAX',supplierCoverage].includes(r.code))add(unit,'supply',r.code,String(r.message));
  }
  const actions=(report.pendingActions??[]).filter((a:any)=>a.unitId===unit.id&&a.message);
  // Compatibility for saved proposals: a missing supplier amount is one
  // supplier question, not a request to register the tariff library again.
  for(const a of actions)add(unit,a.message==='Valor do fornecedor ausente.'?'supply':a.section==='documents'?'supply':sections[a.section]?a.section:'source',a.message==='Valor do fornecedor ausente.'?'SUPPLIER_VALUE':a.code,String(a.message));
  const leftovers=(unit.missing??[]).filter((m:any)=>typeof m==='string'&&!actions.some((a:any)=>a.message===m||m.includes(a.message)));
  for(const m of leftovers){const section=/identidade|CNPJ|instalação|unidade diverg/i.test(m)?'distributor':/medição|medições|consumo|demanda/i.test(m)?'monthly':/fornecedor|nota fiscal|NF /i.test(m)?'supply':/CCEE|custo/i.test(m)?'costs':/tribut|tarifa|ICMS|PIS|COFINS|bandeira/i.test(m)?'parameters':/honorário/i.test(m)?'management':'source';add(unit,section,'SOURCE_REVIEW',m);}
 }
 // Consolidated fee allocation has no individual unit.missing entry. Keep it
 // answerable in the same financial stage and anchor it to this customer.
 for(const message of report.missing??[]){
  if(typeof message!=='string'||!/rateio|honor[aá]rio/i.test(message)||!report.units[0])continue;
  if(report.units.some((u:any)=>(u.missing??[]).some((m:string)=>message===m||message===u.name+': '+m)))continue;
  add(report.units[0],'management','MANAGEMENT_ALLOCATION',message);
 }
 const original=Array.from(roots.values()),grouped:GuidedQuestion[]=[];
 // Two review stages for the entire closing; each part keeps its own unit ID.
 for(const supplier of [true,false]){
  const parts=original.filter(q=>(q.section==='supply'||q.section==='distributor')===supplier)
   .sort((a,b)=>Number(b.code===supplierCoverage)-Number(a.code===supplierCoverage));
  if(!parts.length)continue;
  grouped.push({...parts[0],key:supplier?'documents-review':'financial-review',label:supplier?'1. Conferir documentos e vínculos':'2. Conferir valores e estimativas',messages:Array.from(new Set(parts.flatMap(q=>q.messages))),suggestions:parts.flatMap(q=>q.suggestions),parts});
 }
 return grouped;
}
