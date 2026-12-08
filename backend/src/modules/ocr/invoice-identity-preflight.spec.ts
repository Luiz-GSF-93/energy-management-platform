import {PDFDocument,StandardFonts} from 'pdf-lib';
import {cpflReadingPanel,invoiceIdentityText,invoiceIdentityPreflight,auditedUnitCodeHistory} from './invoice-identity-preflight';
const registration={customerName:'Empresa Exemplo LTDA',taxId:'12.345.678/0001-90',unitNumber:'0012345678',address:'Rua Exemplo 123 Centro',month:'2026-04'};
const text='EMPRESA EXEMPLO LTDA CNPJ 12.345.678/0001-90\nUC: 0012345678\nRUA EXEMPLO 123 CENTRO\nReferência ABR/2026';
describe('Invoice identity before paid extraction',()=>{
 it('continues a valid same-root branch with an automatic justification only when installation, address and month match',()=>{
  const r={...registration,taxId:'11222333000181'},bill=text.replace('12.345.678/0001-90','11.222.333/0002-62');
  expect(invoiceIdentityText(bill,r)).toMatchObject({state:'MATCH',taxIdentity:{relation:'SAME_ROOT',accepted:true}});expect(invoiceIdentityText(bill,r).reservations?.[0]).toContain('continuar com justificativa');
  for(const bad of [bill.replace('0012345678','9999999999'),bill.replace('123 CENTRO','124 CENTRO'),bill.replace('ABR/2026','MAI/2026'),bill.replace('0002-62','0002-63')])expect(invoiceIdentityText(bad,r).state).not.toBe('MATCH');
 });
 it('uses the shared company name when the registration says matriz and the recipient says filial, preserving the other checks',()=>{
  const old=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const r={...registration,customerName:'Empresa Exemplo LTDA MATRIZ',taxId:'11222333000181'},bill=text.replace('EMPRESA EXEMPLO LTDA','EMPRESA EXEMPLO LTDA FILIAL').replace('12.345.678/0001-90','11.222.333/0002-62');expect(invoiceIdentityText(bill,r)).toMatchObject({state:'MATCH',taxIdentity:{accepted:true}});expect(invoiceIdentityText(bill.replace('0012345678','9999999999'),r).state).not.toBe('MATCH');}finally{if(old===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=old;}
 });
 it('matches explicit unit, customer CNPJ, street number and reference',()=>expect(invoiceIdentityText(text,registration).state).toBe('MATCH'));
 it.each([['UC: 0012345678','UC: 0012345679'],['12.345.678/0001-90','22.345.678/0001-90'],['ABR/2026','MAI/2026']])('rejects an explicit mismatched identity %s',(a,b)=>expect(invoiceIdentityText(text.replace(a,b),registration).state).toBe('MISMATCH'));
 it('does not match a street without its number, a barcode UC or missing registration',()=>{
  expect(invoiceIdentityText(text.replace('123 CENTRO','124 CENTRO'),registration).state).toBe('REVIEW');
  expect(invoiceIdentityText(text.replace('UC: ','Código de barras: '),registration).checks.unit).toBe('REVIEW');
  expect(invoiceIdentityText(text,{...registration,taxId:null}).state).toBe('REVIEW');
 });
 it('extracts a digital PDF locally without an OCR or AI provider',async()=>{const p=await PDFDocument.create(),page=p.addPage(),font=await p.embedFont(StandardFonts.Helvetica);page.drawText(text,{x:40,y:700,size:10,font,lineHeight:15});const r=await invoiceIdentityPreflight(Buffer.from(await p.save()),'application/pdf',registration,'a'.repeat(64));expect(r.state).toBe('MATCH');},30000);
 it('does not call image recognition or pretend an image is verified',async()=>expect(await invoiceIdentityPreflight(Buffer.from('image'),'image/png',registration,'a'.repeat(64))).toMatchObject({state:'OCR_REQUIRED',registration,fileHash:'a'.repeat(64)}));
});

describe('Audited installation code changes',()=>{
 const record=(code:string)=>({id:'unit',organization_id:'org',customer_id:'client',consumer_unit_number:code});
 const edit=(old:string,next:string)=>({id:'edit-'+old,organization_id:'org',entity_kind:'consumer_units',entity_id:'unit',created_by:'operator',reason:'Distributor changed installation code',before_record:record(old),after_record:record(next)});
 it('follows only an exact lineage ending at the current unit code',()=>{
  expect(auditedUnitCodeHistory([edit('11111','22222'),edit('33333','11111'),edit('44444','99999')],'org','client','unit','22222')).toEqual({codes:['22222','11111','33333'],editIds:['edit-11111','edit-33333']});
 });
 it.each(['organization_id','entity_kind','entity_id','created_by','reason'])('rejects an unscoped or unaudited %s',key=>{
  const e:any=edit('11111','22222');e[key]=key==='created_by'||key==='reason'?'':'foreign';expect(auditedUnitCodeHistory([e],'org','client','unit','22222').editIds).toEqual([]);
 });
 it('does not cross a customer reassignment',()=>{const e=edit('11111','22222');e.before_record.customer_id='foreign';expect(auditedUnitCodeHistory([e],'org','client','unit','22222').codes).toEqual(['22222']);});
 it('matches an audited old code without relaxing CNPJ, period or other explicit codes',()=>{
  const r={...registration,unitNumber:'9999999999',auditedUnitNumbers:[registration.unitNumber]};
  expect(invoiceIdentityText(text,r).state).toBe('MATCH');
  expect(invoiceIdentityText(text.replace('0012345678','0012345679'),r).state).toBe('MISMATCH');
  expect(invoiceIdentityText(text.replace('12.345.678/0001-90','22.345.678/0001-90'),r).state).toBe('MISMATCH');
  expect(invoiceIdentityText(text.replace('ABR/2026','MAI/2026'),r).state).toBe('MISMATCH');
 });
});

describe('CPFL NF3e formatted installation strip',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 const flag=require('./source-preparation-v3').SOURCE_PREPARATION_FLAG;
 const old=process.env[flag];
 beforeEach(()=>{process.env[flag]='true';});afterAll(()=>{if(old===undefined)delete process.env[flag];else process.env[flag]=old;});
 const t='COMPANHIA PAULISTA DE FORCA E LUZ\nEMPRESA EXEMPLO LTDA\nRUA EXEMPLO 123 CENTRO\nCNPJ: 12.345.678/0001-90\n9.999.999.999-99\nABR/2026 10/05/2026 R$300,00';
 const r={...registration,auditedUnitNumbers:['999999999999']};
 it('recognizes the exact CNPJ, formatted UC and reference sequence',()=>expect(invoiceIdentityText(t,r).state).toBe('MATCH'));
 it.each([['9.999.999.999-99','9.999.999.999-98'],['ABR/2026','MAI/2026'],['12.345.678/0001-90','22.345.678/0001-90']])('preserves explicit mismatch checks %s',(a,b)=>expect(invoiceIdentityText(t.replace(a,b),r).state).not.toBe('MATCH'));
});

describe('CPFL installation header serialized by OCR with source preparation enabled',()=>{
 const old=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 beforeEach(()=>{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';});afterAll(()=>{if(old===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=old;});
 const row='Código da Instalação\nLeitura atual\nLeitura anterior\nNº de dias\nEMPRESA EXEMPLO LTDA\n76543210\n30/04/2026\n31/03/2026\n30';
 const bill='COMPANHIA PAULISTA DE FORCA E LUZ\nEMPRESA EXEMPLO LTDA CNPJ 12.345.678/0001-90\nRUA EXEMPLO 123 CENTRO\nReferência ABR/2026\n'+row;
 const r={...registration,unitNumber:'9999999999',auditedUnitNumbers:['76543210']};
 it('recognizes the source-labeled historical installation without changing the current code',()=>expect(invoiceIdentityText(bill,r)).toMatchObject({state:'MATCH',checks:{unit:'MATCH',taxId:'MATCH',period:'MATCH',address:'MATCH'}}));
 it.each([['76543210','76543211'],['12.345.678/0001-90','22.345.678/0001-90'],['ABR/2026','MAI/2026']])('preserves explicit identity mismatch: %s',(a,b)=>expect(invoiceIdentityText(bill.replace(a,b),r).state).not.toBe('MATCH'));
 it.each([['Leitura anterior','Outra informação'],['EMPRESA EXEMPLO LTDA\n76543210','OUTRA EMPRESA LTDA\n76543210'],['31/03/2026','31/02/2026'],['\n30','\n29']])('rejects an unrelated or inconsistent row: %s',(a,b)=>expect(invoiceIdentityText(bill.replace(a,b),r).state).not.toBe('MATCH'));
 it('requires the authorized historical correspondence and keeps another explicit UC mismatch',()=>{expect(invoiceIdentityText(bill,{...r,auditedUnitNumbers:[]}).state).toBe('MISMATCH');expect(invoiceIdentityText(bill+'\nUC: 1111111111',r).state).toBe('MISMATCH');});
});


describe('CPFL explicitly labelled recipient tax band',()=>{
 const r={customerName:'CLIENTE SINTETICO DE NOME COMPRIDO LTDA',taxId:'11444777000161',unitNumber:'1234567',address:'RUA EXEMPLO 123 CENTRO',month:'2026-10'};
 const bill='COMPANHIA PAULISTA DE FORCA E LUZ\nCNPJ DO EMITENTE 11.222.333/0001-81\n'+r.customerName+'\nUC 1234567\nRUA EXEMPLO 123 CENTRO\n'+('Dados da leitura e do medidor\n'.repeat(20))+'INSC.EST: 123456 / CNPJ: 11.444.777/0001-61\nNOTA FISCAL Nº 123\nReferencia OUT/2026';
 function read(text:string,reg=r){const old=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';return invoiceIdentityText(text,reg);}finally{if(old===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=old;}}
 it('accepts the recipient CNPJ even when the complete named band exceeds 220 characters',()=>expect(read(bill)).toMatchObject({state:'MATCH',checks:{taxId:'MATCH',unit:'MATCH',address:'MATCH',period:'MATCH'}}));
 it('does not use the issuer CNPJ or unlabelled distant text as the recipient',()=>{expect(read(bill.replace('11.444.777/0001-61','11.222.333/0001-81')).checks.taxId).toBe('MISMATCH');expect(read(bill.replace('INSC.EST:','Informacao:')).checks.taxId).toBe('REVIEW');});
 it('preserves conflicting unit, reference and recipient checks',()=>{expect(read(bill.replace('UC 1234567','UC 9999999')).state).toBe('MISMATCH');expect(read(bill.replace('OUT/2026','NOV/2026')).state).toBe('MISMATCH');expect(read(bill.replace('NOTA FISCAL','INSC.EST: 321 / CNPJ: 11.222.333/0001-81\nNOTA FISCAL')).state).toBe('MISMATCH');});
});

it('accepts an exact EIRELI/LTDA business core only with all other identity evidence and an audited UC',()=>{
 const old=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;try{
 process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';
 const registration={customerName:'FABRICA DE PECAS EXEMPLO LTDA',taxId:'11222333000181',unitNumber:'1234567',address:'AV EXEMPLO 246 DISTRITO INDUSTRIAL',month:'2026-01',auditedUnitNumbers:['7654321']};
 const content='COMPANHIA PAULISTA DE FORCA E LUZ\nRUA EMITENTE 1632\nFABRICA DE PECAS EXEMPLO EIRELI\nAV EXEMPLO 246 DISTRITO INDUSTRIAL\nNumero da Instalacao 7654321\nINSC. EST: 123 / CNPJ: 11.222.333/0001-81\nNOTA FISCAL Nº 123\nRef: mes/ano\nJAN/2026';
 expect(invoiceIdentityText(content,registration).state).toBe('MATCH');
 expect(invoiceIdentityText(content,{...registration,auditedUnitNumbers:[]}).state).not.toBe('MATCH');
 for(const changed of [content.replace('0001-81','0001-82'),content.replace('246','247'),content.replace('JAN/2026','FEV/2026'),content.replace('PECAS EXEMPLO EIRELI','PECAS OUTRA EIRELI')])expect(invoiceIdentityText(changed,registration).state).not.toBe('MATCH');
 }finally{if(old===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=old;}
});

describe('CPFL service address beside the meter-reading dates',()=>{
 const r={...registration,customerName:'EMPRESA EXEMPLO LTDA',unitNumber:'232631803528',address:'EST MUN ESTRADA SINTETICA, 41-099 BL B JARDIM',month:'2026-10'};
 const text=['CPFL Paulista',r.customerName,'EST MUN ESTRADA SINTETICA 4199 KM 1,5','JARDIM',
  'INSC. EST: 123 / CNPJ: 12.345.678/0001-90','UC 2.326.318.035-28','REF: MES/ANO','OUT/2026',
  'Número da UC','Leitura atual','Leitura anterior','Nº de dias','EMPRESA EXEMPLO',
  '2.326.318.035-28','31/10/2026','01/10/2026','31',
  'EST MUN ESTRADA SINTETICA, 41-099 BL B','Próxima Leitura 30/11/2026'].join('\n');
 it('uses the numbered service address and the separately printed neighborhood',()=>{
  expect(invoiceIdentityText(text,r)).toMatchObject({state:'MATCH',checks:{address:'MATCH'}});
 });
 it.each([['41-099 BL B','41-098 BL B'],['41-099 BL B','41-099 BL C'],['JARDIM','CENTRO'],
  ['Próxima Leitura','Outro campo'],['OUT/2026','NOV/2026'],['12.345.678/0001-90','22.345.678/0001-90']])('keeps a changed source in review: %s',(before,after)=>{
  expect(invoiceIdentityText(text.replace(before,after),r).state).not.toBe('MATCH');
 });
 it('handles renamed headers, labels and extra line breaks in the same reading panel',()=>{
  const variant=text.replace('Número da UC','Código da instalação:').replace('Leitura atual','Leitura atual:').replace('Nº de dias','Dias:').replace('BL B\nPróxima','BL B\n\nData da próxima').replace('31\nEST MUN','31\nEndereço da instalação: EST MUN');
  expect(invoiceIdentityText(variant,r)).toMatchObject({state:'MATCH',checks:{address:'MATCH'}});
 });
 it('recognizes the UC from the confirmed reading panel when the header omits it',()=>{
  expect(invoiceIdentityText(text.replace('UC 2.326.318.035-28\n',''),r)).toMatchObject({state:'MATCH',checks:{unit:'MATCH'}});
 });
 it('finds the labelled recipient CNPJ after the reading panel, away from the customer name and issuer',()=>{
  const old=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
  process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';
  const variant=text.replace('INSC. EST: 123 / CNPJ: 12.345.678/0001-90','').replace('CPFL Paulista','CPFL Paulista\nCNPJ: 11.222.333/0001-81')
   +'\nJARDIM CIDADE - SP\n12345-000\nACESSE AQUI O XML DA SUA NF\nCNPJ: 11.444.777/0001-61\nNOTA FISCAL N° 123';
  const regulated={...r,taxId:'11444777000161'};
  try{
   expect(invoiceIdentityText(variant,regulated)).toMatchObject({state:'MATCH',checks:{taxId:'MATCH'}});
   expect(invoiceIdentityText(variant.replace('11.444.777/0001-61','11.222.333/0001-81'),regulated).state).not.toBe('MATCH');
   expect(invoiceIdentityText(variant.replace('NOTA FISCAL','CNPJ: 11.222.333/0001-81\nNOTA FISCAL'),regulated).state).not.toBe('MATCH');
   expect(cpflReadingPanel(variant.replace('CNPJ: 11.444.777/0001-61','Documento: 11.444.777/0001-61'),regulated)?.recipientTaxes).toEqual([]);
  }finally{if(old===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=old;}
 });
 it('requires the meter-reading row to reference the same UC',()=>{
  const different=text.replace('EMPRESA EXEMPLO\n2.326.318.035-28','EMPRESA EXEMPLO\n2.326.318.035-29');
  expect(invoiceIdentityText(different,r).state).not.toBe('MATCH');
 });
});
