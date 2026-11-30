import {automaticIntakeContext,automaticOcrIdentityConfidence,intakeMonthCandidates,IntakeUnit} from './automatic-intake-context';
const customer={id:'client',document:'11222333000181',company_name:'Empresa sintética'};
const unit={id:'unit',customer_id:'client',consumer_unit_number:'1234567',address:'Rua Exemplo 123'};
const invoice='Empresa sintética CNPJ 11.222.333/0001-81\nUC 1234567\nRua Exemplo 123\nReferência JUL/2026\nEmissão 02/08/2026 Vencimento 10/08/2026';
const nf=`DANFE CNPJ DESTINATÁRIO / REMETENTE
Empresa sintética 11.222.333/0001-81 Rua Exemplo 123
FATURA / DUPLICATAS
Número: 100, Valor original: 300,00, Valor do Desconto: 0,00, Valor Líquido: 300,00
DADOS DO PRODUTO / SERVIÇO
ENERGIA ELETRICA fornecida no mês de maio/2026
27160000 041 6252 MWh 1,5000 200,0000 300,00 0,00
DADOS ADICIONAIS`;
const run=(text=invoice,units:IntakeUnit[]=[unit],hints={})=>automaticIntakeContext([{page:1,text}],customer,units,'a'.repeat(64),hints);
describe('Automatic intake recognition',()=>{
 it('recognizes another valid establishment of the same company without overriding unit identity or OCR confidence',()=>{
  const bill=invoice.replace('11.222.333/0001-81','11.222.333/0002-62'),proof=run(bill);
  expect(proof).toMatchObject({state:'MATCH',taxIdentity:{relation:'SAME_ROOT',accepted:true},unitId:'unit'});
  expect(automaticOcrIdentityConfidence({pages:[{words:bill.split(/\s/).map(content=>({content,confidence:.99}))}]},proof,customer,unit)).toBe(true);
  expect(automaticOcrIdentityConfidence({pages:[{words:bill.split(/\s/).map(content=>({content,confidence:.5}))}]},proof,customer,unit)).toBe(false);
  expect(run(bill.replace('Rua Exemplo 123','Rua Outra 456')).state).toBe('REVIEW_REQUIRED');
  expect(run(bill.replace('1234567','9999999')).state).toBe('REVIEW_REQUIRED');
  expect(run(nf.replace('11.222.333/0001-81','11.222.333/0002-62'))).toMatchObject({state:'MATCH',documentType:'INVOICE_SUPPLIER',taxIdentity:{relation:'SAME_ROOT'}});
 });
 it('discovers supply month and unit without any selected competence',()=>expect(run()).toMatchObject({state:'MATCH',month:'2026-07',unitId:'unit',documentType:'INVOICE_DISTRIBUTOR'}));
 it('does not substitute issue or due date for supply month',()=>{expect(intakeMonthCandidates('Emissão 02/08/2026 Vencimento 10/08/2026')).toEqual([]);expect(run(invoice.replace('Referência JUL/2026','Emissão 02/08/2026')).state).toBe('REVIEW_REQUIRED');});
 it.each(['month','unit','recipient','address'])('requires a specific review for conflicting %s',kind=>{const t=kind==='recipient'?invoice.replace('11.222.333/0001-81','22.333.444/0001-82'):kind==='address'?invoice.replace('Rua Exemplo 123','Rua Outra 321'):invoice;const hints=kind==='month'?{month:'2026-08'}:kind==='unit'?{unitId:'other'}:{};expect(run(t,[unit],hints).state).toBe('REVIEW_REQUIRED');});
 it('reuses only explicit audited unit aliases',()=>{expect(run(invoice.replace('1234567','7654321')).state).toBe('REVIEW_REQUIRED');expect(run(invoice.replace('1234567','7654321'),[{...unit,aliases:['7654321']}]).state).toBe('MATCH');});
 it('never selects one of two units having the same registration',()=>expect(run(invoice,[unit,{...unit,id:'other'}]).state).toBe('REVIEW_REQUIRED'));
 it('classifies the supplier NF and its supplied month instead of requiring a previous contract insertion',()=>expect(run(nf)).toMatchObject({state:'MATCH',documentType:'INVOICE_SUPPLIER',month:'2026-05'}));
 it('requires recipient evidence for multiple authorized units',()=>{const units=[unit,{...unit,id:'second',address:'Rua Outra 123'}];expect(run(nf,units)).toMatchObject({state:'MATCH',unitId:'unit'});expect(run(nf.replace('Rua Exemplo 123',''),units).state).toBe('REVIEW_REQUIRED');});
 it('uses a historical supplier UC across multiple units and rejects a wrong address without an installation code',()=>{const units=[{...unit,consumer_unit_number:'9000001',aliases:['1234567']},{...unit,id:'sibling',consumer_unit_number:'8000001',address:'Rua Outra 987'}];const t=nf.replace('Rua Exemplo 123','Av da Matriz 999').replace('DADOS ADICIONAIS','DADOS ADICIONAIS\nUC: 1234567');expect(run(t,units)).toMatchObject({state:'MATCH',unitId:'unit'});expect(run(nf.replace('Rua Exemplo 123','Rua Errada 999'))).toMatchObject({state:'REVIEW_REQUIRED'});expect(run(t.replace('1234567','8000001'),units)).toMatchObject({state:'MATCH',unitId:'sibling'});});
 it('does not classify a contract as an invoice',()=>expect(run('CONTRATO CONTRATANTE CLAUSULA Referência JUL/2026')).toMatchObject({state:'REVIEW_REQUIRED'}));
 it('keeps an NF3e bill with incidental contract/demand words in the distributor identity path',()=>{
  const bill='DANF3E - DOCUMENTO AUXILIAR DA NOTA\nFISCAL DE ENERGIA ELETRICA ELETRONICA\n'+invoice+'\nRef: mês/ano JUL/2026\nLeitura atual 31/07/2026\nLeitura anterior 30/06/2026\nTotal a pagar 100,00\nConsumo KWH 100\nDem Dif Contrato USD\nGrandezas contratadas\nPlaneje o aumento da demanda contratada';
  expect(run(bill)).toMatchObject({state:'MATCH',documentType:'INVOICE_DISTRIBUTOR',month:'2026-07',unitId:'unit'});
  expect(automaticOcrIdentityConfidence({pages:[{words:bill.split(/\s/).map(content=>({content,confidence:0.99}))}]},run(bill),customer,unit)).toBe(true);
  expect(run(bill.replace('11.222.333/0001-81','22.333.444/0001-82')).state).toBe('REVIEW_REQUIRED');
  expect(run(bill.replace('UC 1234567','UC 7654321')).state).toBe('REVIEW_REQUIRED');
  expect(run(bill.replace('Rua Exemplo 123','Rua Outra 321')).state).toBe('REVIEW_REQUIRED');
  expect(run(bill,[unit],{month:'2026-08'}).state).toBe('REVIEW_REQUIRED');
  expect(run('MINUTA DE CONTRATO CONTRATANTE CLAUSULA\n'+bill).state).toBe('REVIEW_REQUIRED');
 });
 it('rejects a mixed customer scope rather than choosing its first unit',()=>expect(run(invoice,[{...unit,customer_id:'foreign'}]).state).toBe('REVIEW_REQUIRED'));
 it.each([undefined,0.5,0.85])('does not turn missing/low OCR confidence into automatic identity: %s',confidence=>{const raw={pages:[{words:invoice.split(/\s/).map(content=>({content,confidence}))}]};expect(automaticOcrIdentityConfidence(raw,run(),customer,unit)).toBe(false);});
 it('accepts original OCR words only when the identity tokens are sourced with adequate confidence',()=>{const raw={pages:[{words:invoice.split(/\s/).map(content=>({content,confidence:0.99}))}]};expect(automaticOcrIdentityConfidence(raw,run(),customer,unit)).toBe(true);});
 it('can resolve a genuine ambiguity by rechecking the selected match, without overriding a mismatch',()=>{expect(run(invoice,[unit,{...unit,id:'second'}],{unitId:'second'})).toMatchObject({state:'MATCH',unitId:'second'});expect(run(invoice,[unit],{unitId:'nonexistent'}).state).toBe('REVIEW_REQUIRED');});
});

it('recognizes an audited installation in the OCR header band under production source rules',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';
 try{const text='COMPANHIA PAULISTA DE FORCA E LUZ\nEmpresa sintética CNPJ 11.222.333/0001-81\nRua Exemplo 123\nReferência JUL/2026\nCódigo da Instalação\nLeitura atual\nLeitura anterior\nNº de dias\nEmpresa sintética\n7654321\n31/07/2026\n30/06/2026\n31';const u={...unit,aliases:['7654321']};const proof=run(text,[u]);expect(proof.state).toBe('MATCH');expect(automaticOcrIdentityConfidence({pages:[{words:text.split(/\s/).map(content=>({content,confidence:0.99}))}]},proof,customer,u)).toBe(true);}finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});

it('selects each branch by CNPJ and its own address when neither supplier NF prints a UC',()=>{const units=[unit,{...unit,id:'branch',consumer_unit_number:'7654321',address:'Avenida da Outra Unidade 987'}];expect(run(nf,units)).toMatchObject({state:'MATCH',unitId:'unit'});expect(run(nf.replace('Rua Exemplo 123','Avenida da Outra Unidade 987'),units)).toMatchObject({state:'MATCH',unitId:'branch'});expect(run(nf,[unit,{...unit,id:'ambiguous'}]).state).toBe('REVIEW_REQUIRED');});

describe('audited supplier allocation in intake',()=>{
 const att={month:'2026-05',fileHash:'a'.repeat(64),reviewId:'10000000-0000-4000-8000-000000000001'};
 const missing=nf.replace('fornecida no mês de maio/2026','fornecida conforme contrato');
 it('requires selected unit and matching immutable original',()=>{expect(run(missing,[{...unit,periodAttestation:att}],{unitId:'unit',month:'2026-05'})).toMatchObject({state:'MATCH',month:'2026-05',unitId:'unit'});expect(run(missing,[{...unit,periodAttestation:att}]).state).toBe('REVIEW_REQUIRED');expect(run(missing,[{...unit,periodAttestation:{...att,fileHash:'b'.repeat(64)}}],{unitId:'unit',month:'2026-05'}).state).toBe('REVIEW_REQUIRED');});
 it('keeps a source conflict unresolved',()=>expect(run(nf.replace('maio/2026','abril/2026'),[{...unit,periodAttestation:att}],{unitId:'unit',month:'2026-05'}).state).toBe('REVIEW_REQUIRED'));
});

// Policy and source precedence are shared by intake and financial parsing.
it('keeps an explicit supply month ahead of issue-date fallback',()=>{const t='DANFE CNPJ DESTINATARIO/REMETENTE\nData de emissão\n05.06.2026\nDADOS DO PRODUTO / SERVICO';expect(intakeMonthCandidates(t)).toEqual(['2026-05']);expect(intakeMonthCandidates(t+'\nCompetência: 04/2026')).toEqual(['2026-04']);});
