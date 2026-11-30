import {supplierBillingPeriod} from './supplier-billing-period';
import {companyTaxIdentity} from './eva-preparation-policy';
import {supplierUnitCodes,supplierUnitIdentity,SupplierUnitIdentity} from './supplier-unit-identity';
export type {SupplierUnitIdentity} from './supplier-unit-identity';
const normalized=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const supplierText=(text:string)=>normalized(text).replace(/DADOS\s+(?:(?:DO|DOS)\s+)?PRODUTOS?\s*\/\s*SERVICOS?/g,'DADOS DO PRODUTO / SERVICO');
/** Complete native DANFE shape; its labels differ from the common layout.
 * A header alone never proves money, destination, installation or supply month. */
const nativeFiscalLayout=(t:string)=>/\bDANFE\b/.test(t)&&/DADOS DO PRODUTO\s*\/\s*SERVI.O/.test(t)&&/VALOR TOTAL INCLUSIVE IMPOSTOS/.test(t)&&/VALOR TOTAL BRUTO DOS PRODUTOS/.test(t)&&/VALOR FISCAL ICMS/.test(t)&&/NCM\/SH\s+CST\s+CFOP\s+UN\s+QUANTIDADE/.test(t);
const ownAccessKeys=(t:string)=>[...new Set([...t.matchAll(/\bCHAVE DE ACESSO\b[\s:]*((?:[0-9]\s*){44})(?![0-9])/g)].map(m=>m[1].replace(/\D/g,'')))].filter(k=>{let sum=0,weight=2;for(let i=42;i>=0;i--){sum+=Number(k[i])*weight;weight=weight===9?2:weight+1;}const v=11-sum%11;return Number(k[43])===(v>=10?0:v)&&k.slice(20,22)==='55';});
/** Same bounded recipient block for native DANFE parsing and unit identification. */
export function supplierRecipientText(text:string){
 const t=normalized(text),recipient=t.split(/DESTINAT.RIO\s*\/\s*REMETENTE/),reverse=t.split(/PROTOCOLO DE AUTORIZACAO DE USO/);
 return recipient.length===2?recipient[1].split(/FATURA\s*\/\s*DUPLICATAS?|(?:^|\n)\s*FATURA\b|CALCULO DO IMPOSTO|DADOS DO PRODUTO/)[0]:reverse.length===2?reverse[1].split(/CALCULO DO IMPOSTO/)[0]:'';
}
export function supplierDocumentKind(text:string):'INVOICE'|'CONTRACT'|'UNKNOWN'{
 const t=supplierText(text);
 if(/\bDANFE\b/.test(t)&&/DADOS DO PRODUTO\s*\/\s*SERVI.O/.test(t)&&/CNPJ/.test(t))return 'INVOICE';
 // NF3e bills legitimately mention "contrato" and "demanda contratada".
 // A fiscal heading plus the full billing structure takes precedence over
 // those incidental words. UNKNOWN preserves the distributor identity path;
 // it does not turn a distributor bill into a supplier DANFE or waive identity.
 const fiscal=t.indexOf('DANF3E'),header=t.slice(0,800);
 if(fiscal>=0&&fiscal<300&&!/\b(?:CONTRATO|MINUTA|ANEXO)\b/.test(t.slice(0,fiscal))&&/FISCAL\s+DE\s+ENERGIA\s+ELETRICA\s+ELETRONICA/.test(header)&&/\bCNPJ\b/.test(t)&&/\bKWH\b/.test(t)&&/LEITURA\s+ATUAL/.test(t)&&/LEITURA\s+ANTERIOR/.test(t)&&/REF\s*:?\s*MES\s*\/\s*ANO/.test(t)&&/TOTAL\s+A\s+PAGAR/.test(t))return 'UNKNOWN';
 if(/\b(?:CONTRATO|MINUTA|ANEXO)\b/.test(t)&&/CONTRATANTE|CONTRATADA|COMPRADORA|VENDEDORA|CLAUSULA/.test(t))return 'CONTRACT';
 return 'UNKNOWN';
}
/** Local DANFE evidence. It never attests payment, monthly allocation or tax exemption. */
export function supplierInvoiceProposal(text:string,month:string,taxId:string,source:{documentId:string;fileHash:string},unitIdentity?:SupplierUnitIdentity){
 const t=supplierText(text),digits=(s:string)=>s.replace(/\D/g,'');
 if(!/^[a-f0-9]{64}$/.test(source.fileHash)||digits(taxId).length!==14)return null;
 const recipient=t.split(/DESTINAT.RIO\s*\/\s*REMETENTE/);
 const reverse=t.split(/PROTOCOLO DE AUTORIZACAO DE USO/);
 // Some DANFEs serialize recipient cells before the recipient heading.
 const recipientSection=recipient.length===2?recipient[1].split(/FATURA\s*\/\s*DUPLICATAS?|(?:^|\n)\s*FATURA\b|CALCULO DO IMPOSTO/)[0]:reverse.length===2?reverse[1].split(/CALCULO DO IMPOSTO/)[0]:null;
 if(!recipientSection)return null;
 // Prefer the explicitly formatted CNPJ cell. Native PDF streams may join a
 // phone/time/IE into 14 bare digits; those are not a second formatted CNPJ.
 const formattedIds=Array.from(recipientSection.matchAll(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g));
 const recipientIds=formattedIds.length?formattedIds:Array.from(recipientSection.matchAll(/\b\d{14}\b/g));
 if(recipientIds.length!==1)return null;
  const additional=t.split(/DADOS ADICIONAIS|INFORMACOES COMPLEMENTARES/).slice(1).join('\n');
  const delivery=t.split(/DADOS DO PRODUTO\s*\/\s*SERVI.O/).slice(1).join('\n');
  const codes=supplierUnitCodes(recipientSection+'\n'+additional+'\n'+delivery);
  const installationIdentity=unitIdentity?supplierUnitIdentity(taxId,recipientIds[0][0],unitIdentity,codes,[recipientSection,additional,delivery],true):null;
  const taxIdentity=installationIdentity?.taxIdentity??companyTaxIdentity(taxId,[recipientIds[0][0]],{unit:false,address:false,period:true});
  if(installationIdentity&&!installationIdentity.matched)return null;
 if(digits(recipientIds[0][0])!==digits(taxId)&&!taxIdentity.accepted)return null;
 const product=t.split(/DADOS DO PRODUTO\s*\/\s*SERVI.O/);
 if(product.length!==2)return null;
 // The native PDF stream may serialize the product table before its heading.
 // Accept only the explicit table header and stop at the tax summary.
 const nativeRows=t.split(/CD\.\s*PROD\.\s+DESCRICAO PRODUTO\s*\/\s*SERVICO/);
 // A narrow DANFE layout wraps the final "h" of MWh below its complete
 // product row. Require that actual glyph and table columns; bare MW is power.
 const wrapped=product[1].split('DADOS ADICIONAIS')[0];
 const energyRows=/CFOP\s+UN\s+QUANT\.\s+V\.UNITARIO\s+V\.TOTAL\s+BC\.ICMS/.test(wrapped)
  ?wrapped.replace(/\bMW(\s+[^\n]+)\n[ \t]*H(?=\s*$|\n)/g,'MWH$1'):wrapped;
 const section=energyRows.includes('MWH')?energyRows:nativeRows.length===2?nativeRows[1].split('CALCULO DO IMPOSTO')[0]:'',months=['JANEIRO','FEVEREIRO','MARCO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
 const periods=Array.from(section.matchAll(/FORNECIDA\s+NO\s+M.S\s+DE\s+([A-Z]+)\/(20\d{2})/g));
 const references=Array.from(t.matchAll(/FATURAMENTO\s+REF\s+(0?[1-9]|1[0-2])\/(20\d{2})/g));
 // A labelled fiscal supply reference may print a two-digit year (06/26).
 // Normalize only that explicit field; arbitrary issue/due dates never prove supply.
 const referenceMonths=Array.from(t.matchAll(/\bMES\s+DE\s+REFERENCIA\s*[:.]?\s*(0?[1-9]|1[0-2])\/(20\d{2}|\d{2})\b/g));
 const supplyPeriods=Array.from(t.matchAll(/PERIODO DE SUPRIMENTO\s*\/\s*FORNECIMENTO:\s*(0?[1-9]|1[0-2])\/(20\d{2})/g));
 const declared=[...supplyPeriods.map(p=>p[2]+'-'+p[1].padStart(2,'0')),...periods.map(p=>p[2]+'-'+String(months.indexOf(p[1])+1).padStart(2,'0')),...references.map(p=>p[2]+'-'+p[1].padStart(2,'0')),...referenceMonths.map(p=>(p[2].length===2?'20'+p[2]:p[2])+'-'+p[1].padStart(2,'0'))];
 const billingPeriod=!declared.length?supplierBillingPeriod(t):null;
 const attestation=unitIdentity?.periodAttestation;
 const periodConfirmed=attestation?.month===month&&attestation.fileHash===source.fileHash&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(attestation.reviewId);
 const inferredPeriod=billingPeriod?.month===month?billingPeriod:null;
 // A missing printed period may be allocated by an explicit, audited decision.
 // A conflicting period remains a conflict even after an earlier confirmation.
 if(!declared.length&&!periodConfirmed&&!inferredPeriod||declared.some(p=>p!==month)||!(section.includes('ENERGIA ELETRICA')||section.includes('CONSUMO CONTRATADO')&&/\b2716\.?00\.?00\b/.test(section)||nativeFiscalLayout(t)&&/CONS LIVRE INDUSTRIAL (?:DENTRO|FORA DO)\s+ESTADO\s+2716\.00\.00\s+(?:000\s+5123|041\s+6252)\s+MWH/.test(section)))return null;
 const decimal='([0-9]{1,3}(?:\\.[0-9]{3})*,[0-9]{2,6}|[0-9]+,[0-9]{2,6})';
 const lines=Array.from(section.matchAll(new RegExp('\\bMWH\\s+'+decimal+'\\s+'+decimal+'\\s+'+decimal,'g')));
 let values:string[]|undefined=lines.length===1&&lines[0][3]!=='0,00'?[lines[0][1],lines[0][2],lines[0][3]]:undefined;
 const fiscalText=t.replace(/\s+/g,' ').replace(/\b(?:NAO|SEM)\s+ICMS A SER LANCADO E RECOLHIDO[^.]*?(?=\.|$)/g,'');
 const nativeDestinationIcms=nativeFiscalLayout(t)&&/(?:^|\n)\s*ICMS A SER LANCADO E PAGO PELO DESTINATARIO, NOS TERMOS DO ART\. 425 E\s+426 DO RICMS SP - DECRETO 66\.373, DE 22-12-2021 E PORTARIA SRE 14\/2022\./.test(t);
 const destinationIcms=nativeDestinationIcms||/RESPONSABILIDADE\s+PELO\s+RECOLHIMENTO\s+DO\s+ICMS\s+FICA\s+ATRIBUIDA\s+AO\s+DESTIN(?:AT)?ARIO/.test(fiscalText)||/\bICMS A SER LANCADO E RECOLHIDO PELO DESTINATARIO DA ENERGIA NOS TERMOS DO DISPOSTO NO ARTIGO 425[- ]D DO RICMS[- ]SP\/(?:2000|2022)\b/.test(fiscalText);
 if(!values&&supplierDocumentKind(t)==='INVOICE'){
  const rows=Array.from(section.matchAll(/\bMWH\s+([^\n]+)/g));
  if(rows.length!==1)return null;
  const cells=rows[0][1].match(new RegExp(decimal,'g'))??[];
  // Quantity, total, five zero tax cells, unit price: require the complete
  // known layout and its destination-ICMS clause, never infer exemption from 0.
  if(cells.length!==8||cells.slice(2,7).some(v=>v!=='0,00')||!destinationIcms)return null;
  values=[cells[0],cells[7],cells[1]];
 }
 if(!values||Array.from(section.matchAll(/\bMWH\b/g)).length!==1)return null;
 const parse=(s:string)=>s.replace(/\./g,'').replace(',','.');
 const [q,p,a]=values,quantityMwh=parse(q),pricePerMwh=parse(p),amount=parse(a);
 if(!/^\d+\.\d{2}$/.test(amount)||Number(quantityMwh)<=0||Number(pricePerMwh)<=0)return null;
 const scale=(s:string)=>{const [w,f='']=s.split('.');return BigInt(w)*1000000n+BigInt(f.padEnd(6,'0'));};
 const expected=(scale(quantityMwh)*scale(pricePerMwh)*100n+500000000000n)/1000000000000n;
 const difference=expected-scale(amount)/10000n;
 // A native fiscal table can round an ICMS-inclusive unit rate while its
 // product total, invoice total and ICMS base independently agree. Preserve
 // every printed value and flag the discrepancy; never manufacture a rate.
 const nativePrinted=(label:string)=>{const m=[...t.matchAll(new RegExp('(?:^|\\n)[ \t]*'+label+'\\s*\\n\\s*'+decimal+'(?=\\s|$)','g'))];return m.length===1?parse(m[0][1]):null;};
 const abs=(v:bigint)=>v<0n?-v:v;
 const nativeRounding=(periodConfirmed||!!inferredPeriod)&&nativeFiscalLayout(t)&&ownAccessKeys(t).length===1&&nativePrinted('VALOR FISCAL ICMS')!==null&&Number(nativePrinted('VALOR FISCAL ICMS'))>0&&nativePrinted('BASE DE CALCULO DO ICMS')===amount&&nativePrinted('VALOR TOTAL INCLUSIVE IMPOSTOS')===amount&&nativePrinted('VALOR TOTAL BRUTO DOS PRODUTOS')===amount&&abs(difference)<=100n&&abs(difference)*2000000n<=scale(quantityMwh)*100n;
 if(difference!==0n&&!nativeRounding)return null;
 const printedRateReservation=difference!==0n?{kind:'PRINTED_RATE_ROUNDING_REVIEW',printedQuantityMwh:quantityMwh,printedPricePerMwh:pricePerMwh,printedInvoiceAmount:amount,differenceCents:Number(difference),source:'Quantidade e preço unitário impressos apresentam diferença de arredondamento em relação ao total da NF. Total do produto, total da nota e base do ICMS conferem entre si; conferir o preço impresso antes de validar.'}:null;
 const fatura=t.match(/VALOR\s+ORIGINAL:\s*([\d.,]+),\s*VALOR\s+DO\s+DESCONTO:\s*([\d.,]+),\s*VALOR\s+L.QU[IÍ]DO:\s*([\d.,]+)/);
 const installment=t.match(/FATURA:\s*\d+\s+VENCIMENTO:\s*\d{2}\/\d{2}\/\d{4}\s+VALOR:\s*([\d.,]+)/);
 if(fatura){if(parse(fatura[1])!==amount||Number(parse(fatura[2]))!==0||parse(fatura[3])!==amount)return null;}
 else if(!destinationIcms||!installment||parse(installment[1])!==amount){
  const totals=t.match(/VALOR TOTAL DA NF\s*\n([^\n]+)/),cells=totals?.[1].match(new RegExp(decimal,'g'))??[];
  const billing=t.match(/FATURA\s*\/\s*DUPLICATA[^\n]*\n\s*\d+\s+\d{2}\.\d{2}\.\d{4}\s+([\d.,]+)/);
  const summary=t.split('CALCULO DO IMPOSTO');
  const labeled=(label:string)=>{const matches=[...(summary[1]??'').matchAll(new RegExp('(?:^|\\n)[ \t]*'+label+'\\s*\\n\\s*'+decimal+'(?=\\s|$)','g'))];return matches.length===1?parse(matches[0][1]):null;};
  const reconciledNativeFiscal=nativeFiscalLayout(t)&&(periodConfirmed||!!inferredPeriod)&&ownAccessKeys(t).length===1&&summary.length===2&&labeled('VALOR TOTAL INCLUSIVE IMPOSTOS')===amount&&labeled('VALOR TOTAL BRUTO DOS PRODUTOS')===amount&&['FRETE','VALOR DO SEGURO','REDUCAO','OUTROS CUSTOS ADICIONAIS','VALOR FISCAL IPI'].every(label=>labeled(label)==='0.00');
  const nativeTotal=summary.length===2&&labeled('VALOR TOTAL DA NF')===amount&&labeled('VALOR TOTAL PRODUTOS')===amount&&['VALOR DO FRETE','VALOR DO SEGURO','DESCONTO','OUTRAS DESPESAS','VALOR DO IPI'].every(label=>labeled(label)==='0.00');
  const wrappedTotal=referenceMonths.length===1&&labeled('VALOR TOTAL DA NOTA')===amount&&labeled('VALOR TOTAL DOS PRODUTOS')===amount&&['VALOR DO FRETE','VALOR DO SEGURO','DESCONTO','OUTRAS DESPESAS ACESSORIAS','VALOR DO IPI'].every(label=>labeled(label)==='0.00');
  const wrappedBilling=t.match(/(?:^|\n)\s*FATURA\s*\n\s*\d+\s*\n\s*\d{2}\/\d{2}\/\d{4}\s*\n\s*([\d.,]+)/);
  const reconciledWrapped=wrappedTotal&&wrappedBilling&&parse(wrappedBilling[1])===amount;
  const horizontalTotal=cells.length===6&&!cells.slice(0,5).some(v=>Number(parse(v))!==0)&&parse(cells[5])===amount;
  if(!reconciledNativeFiscal&&!reconciledWrapped&&(supplyPeriods.length!==1||!horizontalTotal&&!nativeTotal||!billing||parse(billing[1])!==amount))return null;
 }

 // Positive ICMS explicitly printed on the reconciled total is already included.
 // A zero or absent cell never proves exemption or a final tax treatment.
 const taxSummary=t.split('CALCULO DO IMPOSTO');
 const taxCell=(label:string)=>{const matches=[...(taxSummary.length===2?taxSummary[1]:'').matchAll(new RegExp('(?:^|\\n)[ \\t]*'+label+'[ \\t]*\\n[ \\t]*'+decimal+'(?=\\s|$)','g'))];return matches.length===1?parse(matches[0][1]):null;};
 const printedIcms=taxCell(nativeFiscalLayout(t)?'VALOR FISCAL ICMS':'VALOR DO ICMS'),printedBase=taxCell('BASE (?:DE CALCULO DO ICMS|CALC(?:ULO)? ICMS)');
 const includedIcms=printedIcms!==null&&printedBase!==null&&scale(printedBase)===scale(amount)&&scale(printedIcms)>0n&&scale(printedIcms)<scale(printedBase);
 const taxTreatment=includedIcms&&!destinationIcms?'INCLUDED':destinationIcms&&!includedIcms?'NET_DESTINATION_ICMS':'UNCONFIRMED';
 const taxEvidence=includedIcms?{kind:destinationIcms?'CONFLICTING_ICMS':'INVOICE_ICMS_INCLUDED',source:destinationIcms?'A NF mostra ICMS positivo e também atribui recolhimento ao destinatário; conferir a composição para não duplicar tributos.':'ICMS positivo destacado na NF sobre base igual ao total faturado conciliado; imposto já incluído, sem novo acréscimo.',icmsBase:printedBase,icmsAmount:printedIcms}:null;

 // This is a statement printed on the invoice, not proof of exemption at destination.
 const originStatement=/NAO INCIDENCIA DE ICMS CONFORME ART(?:IGO|\.)?\s*(?:TERCEIRO|3[Oº°]?) DA LEI COMPLEMENTAR (?:87\/96|8796)\b/.test(fiscalText)&&/\b2716\.?00\.?00\s+041\s+6252\s+MWH\b/.test(section)&&/\bVALOR DO ICMS\s*\n\s*0,00(?=\s|$)/.test(t);
 // A verified NF-e access key identifies the same fiscal note across different PDFs.
 const accessKeys=[...t.matchAll(/\bCHAVE DE ACESSO\b[\s:]*((?:[0-9]\s*){44})(?![0-9])/g)].map(m=>m[1].replace(/\D/g,''));
 // Some native DANFEs serialize the barcode's digits before every heading.
 // Only the standalone, grouped first line is an alternative identity location;
 // a referenced key elsewhere in the document is never the note's own identity.
 const leadingKey=t.match(/^[ \t]*((?:[0-9]{4}[ \t]+){10}[0-9]{4})[ \t]*(?:\r?\n)/);
 if(leadingKey&&/\bDANFE\b/.test(t.slice(0,1200)))accessKeys.push(leadingKey[1].replace(/\D/g,''));
 const validKeys=[...new Set(accessKeys.filter(k=>{let sum=0,weight=2;for(let i=42;i>=0;i--){sum+=Number(k[i])*weight;weight=weight===9?2:weight+1;}const v=11-sum%11;return Number(k[43])===(v>=10?0:v)&&['55','65'].includes(k.slice(20,22));}))];
 const fiscalIdentity=validKeys.length===1?{kind:'NFE_ACCESS_KEY',key:validKeys[0]}:null;
 if(/\b(?:NF-?E|NOTA FISCAL)\s+CANCELADA\b|\bNOTA FISCAL (?:DE )?(?:DEVOLUCAO|CREDITO)\b|\bNF-?E DE AJUSTE\b/.test(t))return null;
  return {format:'supplier-invoice-proposal-1',...(nativeFiscalLayout(t)?{recognitionFormat:'DANFE_NATIVE_FISCAL_V1'}:{}),month,...(inferredPeriod&&!periodConfirmed?{billingPeriodEvidence:inferredPeriod}:{}),...(periodConfirmed?{periodAttestation:attestation}:{}),quantityMwh,pricePerMwh,amount,...source,...(installationIdentity?{installationIdentity}:{}),...(taxIdentity.relation==='SAME_ROOT'?{taxIdentity}:{}),...(printedRateReservation?{printedRateReservation}:{}),nature:'DOCUMENT_PROPOSAL',reviewRequired:true,financialApproval:false,taxTreatment,fiscalIdentity,taxEvidence:taxEvidence??(destinationIcms?{kind:'DESTINATION_ICMS',source:'Informações complementares da NF: recolhimento do ICMS atribuído ao destinatário; zeros impressos não representam isenção.'}:originStatement?{kind:'ORIGIN_NON_INCIDENCE_REVIEW',source:'A NF declara não incidência de ICMS conforme art. terceiro da LC 87/96. O tratamento tributário final da unidade ainda exige revisão; não foi declarada isenção no destino.'}:null),observations:[...(inferredPeriod&&!periodConfirmed?['Competência proposta pela regra registrada: NF emitida até o dia 7 refere-se ao mês anterior completo ('+inferredPeriod.month+'). Conferir antes de validar.']:[]),'Valores faturados da NF propostos para conferência; não comprovam pagamento ou cobertura integral por si só. Volume comprado preservado separadamente do consumo medido.',...(printedRateReservation?[printedRateReservation.source]:[]),...(taxIdentity.relation==='SAME_ROOT'?[taxIdentity.reason]:[])]};
}
