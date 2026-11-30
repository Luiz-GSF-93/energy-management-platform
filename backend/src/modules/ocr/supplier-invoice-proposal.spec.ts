import {supplierDocumentKind,supplierInvoiceProposal} from './supplier-invoice-proposal';
const source={documentId:'doc',fileHash:'a'.repeat(64)};
const text=`DANFE DESTINATÁRIO / REMETENTE
Empresa sintética 11.222.333/0001-81 02/06/2026
FATURA / DUPLICATAS
Número: 100, Valor original: 300,00, Valor do Desconto: 0,00, Valor Líquido: 300,00
DADOS DO PRODUTO / SERVIÇO
ENERGIA ELETRICA (Incentivada) fornecida no mês de maio/2026
27160000 041 6252 MWh 1,5000 200,0000 300,00 0,00
DADOS ADICIONAIS`;
const run=(t=text,month='2026-05',tax='11222333000181')=>supplierInvoiceProposal(t,month,tax,source);
describe('Supplier NF proposal',()=>{
 it('reuses a same-root branch DANFE with an abbreviated registered avenue and a separately serialized CEP',()=>{
  const bill=text.replace('11.222.333/0001-81','11.222.333/0002-62\n14120-000 CENTRO\nDUMONT\nAVENIDA VINTE E UM DE MARCO 505\nSP'),unit={unitNumber:'9000001',address:'AV VINTE E UM DE MARCO 505 CENTRO 14120-000'};
  expect(supplierInvoiceProposal(bill,'2026-05','11222333000181',source,unit)).toMatchObject({amount:'300.00',financialApproval:false,installationIdentity:{matchedBy:'UNIT_ADDRESS',taxIdentity:{relation:'SAME_ROOT',accepted:true}},taxIdentity:{found:['11222333000262']}});
  expect(supplierInvoiceProposal(bill.replace('MARCO 505','MARCO 5050'),'2026-05','11222333000181',source,unit)).toBeNull();
  expect(supplierInvoiceProposal(bill,'2026-06','11222333000181',source,unit)).toBeNull();
 });
 it('accepts a same-root recipient only with a matching scoped unit address, preserving the full CNPJ and reservation',()=>{
  const bill=text.replace('11.222.333/0001-81','11.222.333/0002-62\nRUA DA UNIDADE 100 CENTRO'),unit={unitNumber:'12345678',address:'RUA DA UNIDADE 100 CENTRO'};
  expect(supplierInvoiceProposal(bill,'2026-05','11222333000181',source,unit)).toMatchObject({amount:'300.00',taxIdentity:{relation:'SAME_ROOT',found:['11222333000262']}});
  expect(supplierInvoiceProposal(bill,'2026-05','11222333000181',source)).toBeNull();
  expect(supplierInvoiceProposal(bill,'2026-05','11222333000181',source,{...unit,address:'RUA ERRADA 900 CENTRO'})).toBeNull();
  expect(supplierInvoiceProposal(bill.replace('RUA DA','UC: 99999999\nRUA DA'),'2026-05','11222333000181',source,unit)).toBeNull();
 });
 it('retains historical-UC evidence in a PDF proposal even when the fiscal address is the matrix',()=>{const bill=text.replace('02/06/2026','02/06/2026\nAv da Matriz 900').replace('DADOS ADICIONAIS','DADOS ADICIONAIS\nUC: 7000001');expect(supplierInvoiceProposal(bill,'2026-05','11222333000181',source,{unitNumber:'9000001',address:'Rua da Unidade 123',aliases:['7000001']})).toMatchObject({installationIdentity:{matched:true,matchedBy:'UNIT_CODE'}});});
 const wrapped=`DANFE CNPJ DESTINATARIO/REMETENTE
 Empresa sintetica 11.222.333/0001-81
 FATURA
 001
 12/05/2026
 300,00
 CALCULO DO IMPOSTO
 BASE DE CALCULO DO ICMS
 300,00
 VALOR DO ICMS
 54,00
 VALOR TOTAL DOS PRODUTOS
 300,00
 VALOR DO FRETE
 0,00
 VALOR DO SEGURO
 0,00
 DESCONTO
 0,00
 OUTRAS DESPESAS ACESSORIAS
 0,00
 VALOR DO IPI
 0,00
 VALOR TOTAL DA NOTA
 300,00
 DADOS ADICIONAIS
 Mes de referencia 04/2026 - Vencimento: 12/05/2026
 Favorecido: Empresa fornecedora CNPJ 22.333.444/0001-82
 DADOS DO PRODUTO / SERVICO
 COD. PROD DESCRICAO DO PROD./SERV. NCM/SH CST CFOP UN QUANT. V.UNITARIO V.TOTAL BC.ICMS V.ICMS V.IPI
 69 ENERGIA ELETRICA 27160000 000 5123 MW 1,5000 200,0000 300,00 300,00 54,00 0,0018.00%
 h`;
 it('reconciles a wrapped MWh glyph, explicit supply month, recipient and invoice total with included ICMS',()=>expect(run(wrapped,'2026-04')).toMatchObject({quantityMwh:'1.5000',pricePerMwh:'200.0000',amount:'300.00',taxTreatment:'INCLUDED',taxEvidence:{icmsAmount:'54.00'}}));
 it('reads an explicit two-digit supply year while preserving the wrapped h and all fiscal amounts',()=>{const p=run(wrapped.replace('04/2026','04/26'),'2026-04');expect(p).toMatchObject({month:'2026-04',quantityMwh:'1.5000',amount:'300.00',taxTreatment:'INCLUDED',financialApproval:false});expect(p?.billingPeriodEvidence).toBeUndefined();});
 it.each(['different month','different year','conflict','missing label','power'])('retains strict checks for abbreviated fiscal supply references: %s',kind=>{let t=wrapped.replace('04/2026','04/26');if(kind==='different month')t=t.replace('04/26','05/26');if(kind==='different year')t=t.replace('04/26','04/25');if(kind==='conflict')t+=' Mês de referência 03/2026';if(kind==='missing label')t=t.replace(/M.s de referencia/i,'Outro campo');if(kind==='power')t=t.replace('\n h','');expect(run(t,'2026-04')).toBeNull();});
 it.each(['power','header','quantity','invoice total','billing','discount','recipient','month','duplicate month'])('does not relax reconciliation for the wrapped table: %s',kind=>{let t=wrapped;if(kind==='power')t=t.replace('\n h','');if(kind==='header')t=t.replace('CFOP UN QUANT.','CFOP POWER');if(kind==='quantity')t=t.replace('1,5000','1,5001');if(kind==='invoice total')t=t.replace('VALOR TOTAL DA NOTA\n 300,00','VALOR TOTAL DA NOTA\n301,00');if(kind==='billing')t=t.replace('12/05/2026\n 300,00','12/05/2026\n301,00');if(kind==='discount')t=t.replace('DESCONTO\n 0,00','DESCONTO\n1,00');if(kind==='recipient')t=t.replace('11.222.333/0001-81','22.333.444/0001-82');if(kind==='month')t=t.replace('04/2026','03/2026');if(kind==='duplicate month')t+=' Mes de referencia 03/2026';expect(run(t,'2026-04')).toBeNull();});
 it('recognizes positive ICMS included in a reconciled invoice without adding it twice',()=>{const t=text.replace('DADOS DO PRODUTO / SERVIÇO','CALCULO DO IMPOSTO\nBASE DE CALCULO DO ICMS\n300,00\nVALOR DO ICMS\n54,00\nDADOS DO PRODUTO / SERVIÇO');expect(run(t)).toMatchObject({amount:'300.00',taxTreatment:'INCLUDED',taxEvidence:{kind:'INVOICE_ICMS_INCLUDED',icmsAmount:'54.00',icmsBase:'300.00'}});expect(run(t.replace('54,00','0,00'))?.taxTreatment).toBe('UNCONFIRMED');expect(run(t.replace('300,00\nVALOR DO ICMS','299,99\nVALOR DO ICMS'))?.taxTreatment).toBe('UNCONFIRMED');});
 it('requires review of contradictory destination clause and positive printed ICMS',()=>{const t=text.replace('DADOS DO PRODUTO / SERVIÇO','CALCULO DO IMPOSTO\nBASE DE CALCULO DO ICMS\n300,00\nVALOR DO ICMS\n54,00\nDADOS DO PRODUTO / SERVIÇO')+' A responsabilidade pelo recolhimento do ICMS fica atribuida ao destinatario';expect(run(t)).toMatchObject({taxTreatment:'UNCONFIRMED',taxEvidence:{kind:'CONFLICTING_ICMS'}});});

 const electra=`DANFE CNPJ PROTOCOLO DE AUTORIZACAO DE USO
 141260044321870 - 03/02/2026 Empresa sintetica 11.222.333/0001-81
 DESTINATARIO REMETENTE CALCULO DO IMPOSTO
 Fatura: 001 Vencimento: 09/02/2026 Valor: 300,00
 FATURA / DUPLICATAS
 DADOS DO PRODUTO / SERVICO
 ENER00002 2716.00.00 041 6252 MWH 1,5000 300,00 0,00 0,00 0,00 0,00 0,00 200,0000 ENERGIA ELETRICA
 DADOS ADICIONAIS FATURAMENTO REF 01/2026
 A responsabilidade pelo recolhimento do ICMS fica atribuida ao destinario no estado de SP`;
 it('reads invoice values and destination ICMS without requiring an index memory or using the issue month',()=>expect(run(electra,'2026-01')).toMatchObject({month:'2026-01',quantityMwh:'1.5000',pricePerMwh:'200.0000',amount:'300.00',taxTreatment:'NET_DESTINATION_ICMS',taxEvidence:{kind:'DESTINATION_ICMS'},financialApproval:false}));
 it.each(['recipient','month','price','zero-is-not-exemption','duplicate','fatura'])('rejects an unsafe destination-ICMS invoice: %s',kind=>{let t=electra;if(kind==='recipient')t=t.replace('11.222.333/0001-81','22.333.444/0001-82');if(kind==='month')t=t.replace('01/2026','02/2026');if(kind==='price')t=t.replace('200,0000','201,0000');if(kind==='zero-is-not-exemption')t=t.replace('recolhimento do ICMS','outro tributo');if(kind==='duplicate')t=t.replace('DADOS ADICIONAIS','MWH 1,5000 300,00 0,00 0,00 0,00 0,00 0,00 200,0000 ENERGIA ELETRICA\nDADOS ADICIONAIS');if(kind==='fatura')t=t.replace('Valor: 300,00','Valor: 301,00');expect(run(t,'2026-01')).toBeNull();});
 const alternate=`DANFE CNPJ DESTINATARIO/REMETENTE
 Empresa sintetica 11.222.333/0001-81
 FATURA/DUPLICATA VENCIMENTO VALOR FATURA/DUPLICATA VENCIMENTO VALOR
 100 09.09.2026 300,00 0,00 0,00
 VALOR TOTAL DA NF
 0,00 0,00 0,00 0,00 0,00 300,00
 DADOS DOS PRODUTOS/SERVICOS
 80005851 CONSUMO CONTRATADO 07.001.00 2716.00.00 041 6252 MWH 1,5000 200,0000 300,00 0,00 0,00 0,00
 DADOS ADICIONAIS
 PERIODO DE SUPRIMENTO/FORNECIMENTO: 08/2026.
 Nao incidencia de ICMS conforme documento do fornecedor.`;
 it('reads alternative DANFE headings and the supply competence without inferring tax exemption',()=>expect(run(alternate,'2026-08')).toMatchObject({quantityMwh:'1.5000',pricePerMwh:'200.0000',amount:'300.00',taxTreatment:'UNCONFIRMED',taxEvidence:null}));
 it.each(['period','quantity','total','recipient','multiple products','non-energy'])('rejects inconsistent alternative billing: %s',kind=>{let t=alternate;if(kind==='period')t=t.replace('08/2026','09/2026');if(kind==='quantity')t=t.replace('1,5000','1,5001');if(kind==='total')t=t.replace('0,00 300,00','0,00 301,00');if(kind==='recipient')t=t.replace('11.222.333/0001-81','22.333.444/0001-82');if(kind==='multiple products')t=t.replace('DADOS ADICIONAIS','MWH 1,5000 200,0000 300,00 DADOS ADICIONAIS');if(kind==='non-energy')t=t.replace('2716.00.00','9999.00.00');expect(run(t,'2026-08')).toBeNull();});

 const native=`DANFE CNPJ DESTINATARIO/REMETENTE
 Empresa sintetica 11.222.333/0001-81
 FATURA/DUPLICATA VENCIMENTO VALOR
 100 09.09.2026 300,00 0,00 0,00
 CD. PROD. DESCRICAO PRODUTO/SERVICO CEST NCM/SH CST CFOP UN QTDE. VL.UNIT. VL.TOTAL
 80005851 CONSUMO CONTRATADO 07.001.00 2716.00.00 041 6252 MWH 1,5000 200,0000 300,00 0,00 0,00 0,00
 CALCULO DO IMPOSTO
 VALOR TOTAL PRODUTOS
 300,00
 VALOR DO FRETE
 0,00
 VALOR DO SEGURO
 0,00
 DESCONTO
 0,00
 OUTRAS DESPESAS
 0,00
 VALOR DO IPI
 0,00
 VALOR TOTAL DA NF
 300,00
 DADOS DOS PRODUTOS/SERVICOS
 DADOS ADICIONAIS
 PERIODO DE SUPRIMENTO/FORNECIMENTO: 08/2026.`;
 it('reads native PDF ordering with separately labeled totals',()=>expect(run(native,'2026-08')).toMatchObject({quantityMwh:'1.5000',amount:'300.00',taxTreatment:'UNCONFIRMED'}));
 it.each(['missing header','freight','total','duplicate total','period','product'])('rejects inconsistent native cells: %s',kind=>{let t=native;if(kind==='missing header')t=t.replace('CD. PROD.','OTHER');if(kind==='freight')t=t.replace('VALOR DO FRETE\n 0,00','VALOR DO FRETE\n 1,00');if(kind==='total')t=t.replace('VALOR TOTAL DA NF\n 300,00','VALOR TOTAL DA NF\n 301,00');if(kind==='duplicate total')t=t.replace('DADOS DOS PRODUTOS','VALOR TOTAL DA NF\n 300,00\n DADOS DOS PRODUTOS');if(kind==='period')t=t.replace('08/2026','09/2026');if(kind==='product')t=t.replace('2716.00.00','9999.00.00');expect(run(t,'2026-08')).toBeNull();});
 it('reads the explicit destination-ICMS clause with the standard MWh row as well as the fallback layout',()=>{const clause='SC800003 - ICMS a ser lançado e recolhido pelo destinatário da energia nos termos do disposto no artigo 425-D do RICMS-SP/2022';expect(run(text+'\n'+clause)).toMatchObject({taxTreatment:'NET_DESTINATION_ICMS',amount:'300.00'});expect(run(text+'\nNão '+clause.replace('SC800003 - ',''))).toMatchObject({taxTreatment:'UNCONFIRMED'});expect(run(text+'\n'+clause.replace('destinatário','emitente'))).toMatchObject({taxTreatment:'UNCONFIRMED'});});
 it('uses the explicit recipient CNPJ cell when native phone or IE cells join digits, rejecting a second CNPJ',()=>{expect(run(text.replace('02/06/2026','02/06/2026 00582290401119'))).toMatchObject({amount:'300.00'});expect(run(text.replace('02/06/2026','02/06/2026 22.333.444/0001-82'))).toBeNull();});
 it('retains a narrowly documented origin non-incidence statement as review, never destination exemption',()=>{const clause='Nao incidencia de ICMS conforme art terceiro da lei complementar 8796.';const sample=native.replace('VALOR TOTAL PRODUTOS','VALOR DO ICMS\n 0,00\n VALOR TOTAL PRODUTOS')+'\n'+clause;expect(run(sample,'2026-08')).toMatchObject({taxTreatment:'UNCONFIRMED',taxEvidence:{kind:'ORIGIN_NON_INCIDENCE_REVIEW'},financialApproval:false});expect(run(sample.replace('VALOR DO ICMS\n 0,00','VALOR DO ICMS\n 54,00'),'2026-08')?.taxEvidence).toBeNull();expect(run(sample.replace('art terceiro','art outro'),'2026-08')?.taxEvidence).toBeNull();expect(run(sample.replace('041 6252','041 5252'),'2026-08')?.taxEvidence).toBeNull();});
 it('classifies contract content independently of the uploaded filename',()=>{expect(supplierDocumentKind('MINUTA DE CONTRATO COMPRADORA VENDEDORA CLAUSULA 1')).toBe('CONTRACT');expect(supplierDocumentKind(electra)).toBe('INVOICE');expect(supplierDocumentKind('image only')).toBe('UNKNOWN');});
 it('extracts an integral energy row with exact arithmetic without asserting taxes or payment',()=>expect(run()).toMatchObject({quantityMwh:'1.5000',pricePerMwh:'200.0000',amount:'300.00',taxTreatment:'UNCONFIRMED',reviewRequired:true,financialApproval:false}));
 it.each(['recipient','month','duplicate','total','discount','quantity'])('rejects ambiguous/mismatched %s',kind=>{let t=text;if(kind==='recipient')t=t.replace('11.222.333/0001-81','22.333.444/0001-82');if(kind==='month')t=t.replace('maio/2026','abril/2026');if(kind==='duplicate')t=t.replace('DADOS ADICIONAIS','MWh 1,0000 200,0000 200,00 DADOS ADICIONAIS');if(kind==='total')t=t.replace('Valor Líquido: 300,00','Valor Líquido: 301,00');if(kind==='discount')t=t.replace('Desconto: 0,00','Desconto: 1,00');if(kind==='quantity')t=t.replace('1,5000','1,5001');expect(run(t)).toBeNull();});
 it('does not accept the supplier CNPJ as recipient identity',()=>expect(run('11.222.333/0001-81 '+text.replace('11.222.333/0001-81','22.333.444/0001-82'))).toBeNull());
});

describe('NF-e fiscal identity across original files',()=>{
 const body=['35','2603','11222333000181','55','001','000000001','1','00000001'].join('');
 const accessKey=(()=>{let sum=0,w=2;for(let i=42;i>=0;i--){sum+=Number(body[i])*w;w=w===9?2:w+1;}const v=11-sum%11;return body+(v>=10?'0':String(v));})();
 it('recognizes the same valid fiscal identity in separately formatted PDFs',()=>{expect(accessKey).toHaveLength(44);const a=run(text+'\nCHAVE DE ACESSO\n'+accessKey),b=run(text+'\nCHAVE DE ACESSO\n'+accessKey.match(/.{1,4}/g)!.join(' '));expect(a?.fiscalIdentity).toEqual({kind:'NFE_ACCESS_KEY',key:accessKey});expect(b?.fiscalIdentity).toEqual(a?.fiscalIdentity);});
 it('recognizes the standalone grouped key serialized before the native DANFE headings',()=>{const leading=accessKey.match(/.{1,4}/g)!.join(' ')+'\n';expect(run(leading+text)?.fiscalIdentity).toEqual({kind:'NFE_ACCESS_KEY',key:accessKey});expect(run(text+'\n'+leading)?.fiscalIdentity).toBeNull();expect(run('NF REFERENCIADA '+leading+text)?.fiscalIdentity).toBeNull();});
 it('keeps competing own access keys ambiguous even when one is in the leading native line',()=>{const secondBody=body.slice(0,-1)+'2';let sum=0,w=2;for(let i=42;i>=0;i--){sum+=Number(secondBody[i])*w;w=w===9?2:w+1;}const digit=11-sum%11,second=secondBody+(digit>=10?'0':String(digit));expect(run(accessKey.match(/.{1,4}/g)!.join(' ')+'\n'+text+'\nCHAVE DE ACESSO\n'+second)?.fiscalIdentity).toBeNull();});
 it('does not use a referenced invoice key as the identity of a complementary note',()=>{expect(run(text+'\nNF REFERENCIADA '+accessKey)?.fiscalIdentity).toBeNull();});
 it('does not trust a key with an invalid check digit or a cancelled invoice',()=>{const invalid=accessKey.slice(0,-1)+String((Number(accessKey.at(-1))+1)%10);expect(run(text+'\nCHAVE DE ACESSO\n'+invalid)?.fiscalIdentity).toBeNull();expect(run(text+'\nNF-E CANCELADA')).toBeNull();expect(run(text+'\nNOTA FISCAL DE CREDITO')).toBeNull();expect(run(text+'\nNOTA FISCAL DE DEVOLUCAO')).toBeNull();});
});

it('does not confuse a complete NF3e distributor bill with a contract or a supplier DANFE',()=>{
 const bill='DANF3E - DOCUMENTO AUXILIAR DA NOTA\nFISCAL DE ENERGIA ELETRICA ELETRONICA\nCNPJ 11.222.333/0001-81\nRef: mês/ano JUL/2026\nLeitura atual 31/07/2026\nLeitura anterior 30/06/2026\nTotal a pagar 100,00\nConsumo KWH 100\nDem Dif Contrato USD\nGrandezas contratadas';
 expect(supplierDocumentKind(bill)).toBe('UNKNOWN');
 expect(supplierDocumentKind(bill.replace('Leitura anterior','Campo ausente'))).toBe('CONTRACT');
 expect(supplierDocumentKind('MINUTA DE CONTRATO CONTRATANTE CLAUSULA\n'+bill)).toBe('CONTRACT');
 expect(supplierDocumentKind('MINUTA DE CONTRATO CONTRATANTE CLAUSULA')).toBe('CONTRACT');
});

describe('source-bound human supply period allocation',()=>{
 const reviewId='10000000-0000-4000-8000-000000000001';
 const unit={unitNumber:'9000001',address:'Rua da Unidade 123',auditedAddresses:['Avenida da Matriz 900'],periodAttestation:{month:'2026-05',fileHash:source.fileHash,reviewId}};
 const missing=text.replace('02/06/2026','02/06/2026\nAvenida da Matriz 900').replace('fornecida no mês de maio/2026','fornecida conforme contrato');
 it('uses confirmed month only for unchanged reconciled NF',()=>expect(supplierInvoiceProposal(missing,'2026-05','11222333000181',source,unit)).toMatchObject({month:'2026-05',amount:'300.00',financialApproval:false}));
 it('requires a confirmed allocation',()=>expect(supplierInvoiceProposal(missing,'2026-05','11222333000181',source,{...unit,periodAttestation:undefined})).toBeNull());
 it('rejects changed original',()=>expect(supplierInvoiceProposal(missing,'2026-05','11222333000181',{...source,fileHash:'b'.repeat(64)},unit)).toBeNull());
 it('rejects another selected month',()=>expect(supplierInvoiceProposal(missing,'2026-06','11222333000181',source,unit)).toBeNull());
 it('preserves conflicting printed period',()=>expect(supplierInvoiceProposal(missing.replace('conforme contrato','no mês de abril/2026'),'2026-05','11222333000181',source,unit)).toBeNull());
 it('rejects conflicting installation and recipient',()=>{expect(supplierInvoiceProposal(missing+'\nUC: 8000001','2026-05','11222333000181',source,unit)).toBeNull();expect(supplierInvoiceProposal(missing.replace('11.222.333/0001-81','99.888.777/0001-66'),'2026-05','11222333000181',source,unit)).toBeNull();});
 it('does not infer unreadable total',()=>expect(supplierInvoiceProposal(missing.replace('1,5000 200,0000 300,00','1,5000 200,0000 500,00'),'2026-05','11222333000181',source,unit)).toBeNull());
});

describe('wrapped official DANFE product headings',()=>{
 it.each(['DADOS DOS PRODUTOS/SERVIÇOS','DADOS  DOS  PRODUTOS / SERVIÇOS','DADOS\nDOS PRODUTOS /\nSERVIÇOS','DADOS DO\nPRODUTO/SERVIÇO'])('reads an NF with header %s without treating it as a distributor bill',header=>{const bill=text.replace('DANFE','DANFE CNPJ').replace('DADOS DO PRODUTO / SERVIÇO',header);expect(supplierDocumentKind(bill)).toBe('INVOICE');expect(run(bill)).toMatchObject({month:'2026-05',amount:'300.00'});});
 it('does not classify an incidental product heading without DANFE as an NF',()=>expect(supplierDocumentKind(text.replace('DANFE','ANEXO'))).toBe('UNKNOWN'));
});


describe('Native fiscal DANFE with audited supply allocation',()=>{
 const prefix='3526051122233300018155001000000001112345678';
 let sum=0,w=2;for(let i=42;i>=0;i--){sum+=Number(prefix[i])*w;w=w===9?2:w+1;}const v=11-sum%11,key=prefix+(v>=10?0:v);
 const proof={month:'2026-04',fileHash:source.fileHash,reviewId:'11111111-1111-4111-8111-111111111111'};
 const unit={unitNumber:'9000001',address:'RUA SINTETICA 42',periodAttestation:proof};
 const native=`DANFE CNPJ
Chave de acesso
${key}
Destinatário/Remetente
Empresa sintética CNPJ 11222333000181
Endereço
RUA SINTETICA 42
Data de emissão 12.05.2026
Fatura
Cálculo do Imposto
Base de cálculo do ICMS
300,00
Valor fiscal ICMS
54,00
Valor total bruto dos produtos
300,00
Frete
0,00
Valor do seguro
0,00
Redução
0,00
Outros custos adicionais
0,00
Valor fiscal IPI
0,00
Valor total inclusive impostos
300,00
Dados produto/serviço
NCM/SH CST CFOP UN Quantidade Valor da unidade Valor total
CONS LIVRE INDUSTRIAL DENTRO
ESTADO 2716.00.00 000 5123 MWH 1,500 200,000000 300,00 300,00 54,00 0,00 18,00 0,00`;
 const parse=(t=native,u:any=unit)=>supplierInvoiceProposal(t,'2026-04','11222333000181',source,u);
 it('recognizes the native fiscal heading independently from financial parsing',()=>expect(supplierDocumentKind(native)).toBe('INVOICE'));
 it('uses all three reconciled monetary totals and the audited period, never issue date',()=>expect(parse()).toMatchObject({month:'2026-04',quantityMwh:'1.500',pricePerMwh:'200.000000',amount:'300.00',taxTreatment:'INCLUDED',taxEvidence:{icmsAmount:'54.00'},financialApproval:false}));
 it.each(['period','hash','address','recipient','key','total','product','freight','price','quantity','canceled'])('retains review for %s',kind=>{let t=native,u:any=unit;if(kind==='period')u={...unit,periodAttestation:undefined};if(kind==='hash')u={...unit,periodAttestation:{...proof,fileHash:'b'.repeat(64)}};if(kind==='address')u={...unit,address:'RUA OUTRA 99'};if(kind==='recipient')t=t.replace('11222333000181','22333444000182');if(kind==='key')t=t.replace(key,key.slice(0,43)+(key[43]==='0'?'1':'0'));if(kind==='total')t=t.replace('inclusive impostos\n300,00','inclusive impostos\n301,00');if(kind==='product')t=t.replace('bruto dos produtos\n300,00','bruto dos produtos\n301,00');if(kind==='freight')t=t.replace('Frete\n0,00','Frete\n1,00');if(kind==='price')t=t.replace('200,000000','201,000000');if(kind==='quantity')t=t.replace('1,500','2,500');if(kind==='canceled')t+='\nNF-e CANCELADA';expect(parse(t,u)).toBeNull();});
 it('preserves a small positive-ICMS printed-rate discrepancy as explicit evidence',()=>{const t=native.split('300,00').join('299,90').replace('1,500 200,000000','100,000 3,000000');expect(parse(t)).toMatchObject({amount:'299.90',pricePerMwh:'3.000000',printedRateReservation:{differenceCents:10,kind:'PRINTED_RATE_ROUNDING_REVIEW'},financialApproval:false});});
 it('does not convert a zero ICMS field to exemption',()=>{const t=native.split('54,00').join('0,00').replace('cálculo do ICMS\n300,00','cálculo do ICMS\n0,00');expect(parse(t)).toMatchObject({taxTreatment:'UNCONFIRMED'});});
 it('reads the explicit destination ICMS clause with zero origin tax',()=>{const t=native.split('54,00').join('0,00').replace('cálculo do ICMS\n300,00','cálculo do ICMS\n0,00')+'\nICMS a ser lançado e pago pelo Destinatário, nos termos do Art. 425 e\n426 do RICMS SP - Decreto 66.373, de 22-12-2021 e Portaria SRE 14/2022.';expect(parse(t)).toMatchObject({taxTreatment:'NET_DESTINATION_ICMS',taxEvidence:{kind:'DESTINATION_ICMS'}});});
});
