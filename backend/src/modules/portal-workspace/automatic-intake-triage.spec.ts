import {identityContinuation} from './identity-continuation';
import {intakeIdentityDiagnostic} from './automatic-intake-triage';
const c={id:'customer',company_name:'EMPRESA SINTETICA',document:'11222333000181'},u={id:'unit',customer_id:'customer',consumer_unit_number:'1234567',address:'RUA EXEMPLO 123'};
const bill='EMPRESA SINTETICA CNPJ 11.222.333/0002-62\nUC 1234567\nRUA EXEMPLO 123\nReferencia JUL/2026';
describe('same-root triage decisions',()=>{
 it('records the corporate justification instead of rejecting a verified establishment',()=>{const r=intakeIdentityDiagnostic([{page:1,text:bill}],c,u,'a'.repeat(64),'2026-07');expect(r?.fields[0]).toMatchObject({status:'MATCH'});expect(r?.action).not.toBe('REJECT');expect(r?.taxIdentity).toMatchObject({relation:'SAME_ROOT',accepted:true});});
 it('asks for an audited UC decision when root/address/month match but the installation differs',()=>{const r=intakeIdentityDiagnostic([{page:1,text:bill.replace('1234567','7654321')}],c,u,'a'.repeat(64),'2026-07');expect(r).toMatchObject({action:'CONTINUE_JUSTIFIED',unitCode:'7654321'});expect(r?.fields[0].status).toBe('MATCH');});
 it('does not accept a bad checksum as another branch',()=>{expect(intakeIdentityDiagnostic([{page:1,text:bill.replace('0002-62','0002-63')}],c,u,'a'.repeat(64),'2026-07')?.fields[0].status).toBe('MISMATCH');});
});

describe('CPFL recipient address with omitted neighborhood',()=>{
 const unit={...u,address:'AV VINTE E UM DE MARCO, 520 CA A CENTRO'};
 const text='EMPRESA SINTETICA CNPJ 11.222.333/0001-81\nRUA EMITENTE 1632\nAV VINTE E UM DE MARCO 416\nAV VINTE E UM DE MARCO, 520 CA A\nUC 7654321\nReferencia JUL/2026';
 it('allows the audited historical UC decision when the complete installation line matches',()=>{const r=intakeIdentityDiagnostic([{page:1,text}],c,unit,'a'.repeat(64),'2026-07');expect(r?.fields[1].status).toBe('MATCH');expect(r).toMatchObject({action:'CONTINUE_JUSTIFIED',unitCode:'7654321'});});
 it.each(['5200 CA A','520 CA B','520','416 CA A'])('does not accept different number or complement %s',(replacement)=>{const r=intakeIdentityDiagnostic([{page:1,text:text.replace('520 CA A',replacement)}],c,unit,'a'.repeat(64),'2026-07');expect(r?.fields[1].status).not.toBe('MATCH');expect(r?.action).toBe('REVIEW');});
 it('keeps a different competence blocked',()=>{const r=intakeIdentityDiagnostic([{page:1,text:text.replace('JUL/2026','AGO/2026')}],c,unit,'a'.repeat(64),'2026-07');expect(r?.fields[3].status).toBe('MISMATCH');expect(r?.action).toBe('REVIEW');});
});

it('deduplicates punctuation variants of the same printed highway without dropping the installation number',()=>{const target={...u,address:'RDV JOSE FREGONESI SP328, 3505 COUNTRY VILLAGE RIBEIRAO PRETO - SP 14110-000'};const text='EMPRESA SINTETICA CNPJ 11.222.333/0001-81\nRDV JOSE FREGONESI SP328 3505\nRDV JOSE FREGONESI SP328, 3505\nUC 1234567\nReferencia JUL/2026';const d=intakeIdentityDiagnostic([{page:1,text}],c,target,'a'.repeat(64),'2026-07');expect(d?.fields[1].status).toBe('MISMATCH');expect(d?.fields[1].found).toHaveLength(1);const other=intakeIdentityDiagnostic([{page:1,text:text+'\nRDV JOSE FREGONESI SP328 3506'}],c,target,'a'.repeat(64),'2026-07');expect(other?.fields[1].status).toBe('INCONCLUSIVE');});

it('reads R-prefixed recipient streets without using the distributor issuer address',()=>{const target={...u,address:'R Itanhaem, 2957 VL Elisa Ribeirao Preto - SP 14075-050'};const text='COMPANHIA PAULISTA DE FORCA E LUZ\nRUA JORGE DE FIGUEIREDO CORREA 1632\nEMPRESA SINTETICA\nR ITANHAEM 2957\nVL ELISA\n14075-050 RIBEIRAO PRETO SP\nUC 1234567\nR ITANHAEM, 2957\nProxima leitura 30/11/2026\nVL ELISA RIBEIRAO PRETO - SP\n14075-050\nINSC.EST: 123 / CNPJ: 11.222.333/0001-81\nNOTA FISCAL Nº 123\nReferencia JUL/2026';const d=intakeIdentityDiagnostic([{page:1,text}],c,target,'a'.repeat(64),'2026-07');expect(d?.fields[1]).toMatchObject({status:'MISMATCH',found:['R ITANHAEM, 2957']});});

it('does not mix issuer headers from continuation pages into the recipient address',()=>{const pages=[{page:1,text:'DANF3E\nRUA EMITENTE 1632\nEMPRESA  SINTETICA\nR ITANHAEM 2957\nCNPJ: 11.222.333/0001-81\nUC 1234567\nReferencia JUL/2026'},{page:3,text:'DANF3E\nRUA EMITENTE 1632\nEMPRESA SINTETICA\nR ITANHAEM, 2957'}];const d=intakeIdentityDiagnostic(pages,c,{...u,address:'R ITANHAEM 2957 VL ELISA'},'a'.repeat(64),'2026-07');expect(d?.fields[1].found).toEqual(['R ITANHAEM 2957']);expect(d?.fields[1].status).toBe('MISMATCH');});

it('uses the explicit recipient CNPJ band when the printed company name changed',()=>{const d=intakeIdentityDiagnostic([{page:1,text:'DANF3E\nRUA EMITENTE 1632\nNOME ANTIGO DO CLIENTE\nR ITANHAEM 2957\nUC 1234567\nINSC. EST: 123 / CNPJ: 11.222.333/0001-81\nNOTA FISCAL Nº 123\nReferencia JUL/2026'}],c,{...u,address:'R ITANHAEM 2957 VL ELISA'},'a'.repeat(64),'2026-07');expect(d?.fields[0].status).toBe('MATCH');expect(d?.fields[1].found).toContain('R ITANHAEM 2957');});

it('does not require or invent a UC on a supplier NF identified by address and CNPJ',()=>{const text='DANFE CNPJ DESTINATARIO / REMETENTE\nEMPRESA SINTETICA 11.222.333/0001-81 RUA EXEMPLO 123\nFATURA / DUPLICATAS\nDADOS DO PRODUTO / SERVICO\nENERGIA ELETRICA fornecida no mes de julho/2026\nDADOS ADICIONAIS';const d=intakeIdentityDiagnostic([{page:1,text}],c,u,'a'.repeat(64),'2026-07');expect(d?.documentType).toBe('INVOICE_SUPPLIER');expect(d?.fields[2]).toMatchObject({found:[],status:'INCONCLUSIVE'});expect(d?.fields[1].status).toBe('MATCH');});

it('uses the actual CPFL recipient page when physical pages are reordered and legal suffix changed',()=>{
 const customer={...c,company_name:'FABRICA DE PECAS EXEMPLO LTDA'},target={...u,address:'AV EXEMPLO 246 DISTRITO INDUSTRIAL'};
 const pages=[{page:1,text:'DANF3E\nRUA EMITENTE 1632\nFABRICA DE PECAS EXEMPLO EIRELI\nAV EXEMPLO 246\nConsumo ponta JAN 26'},
 {page:2,text:'DANF3E\nRUA EMITENTE 1632\nFABRICA DE PECAS EXEMPLO EIRELI\nAV EXEMPLO 246 DISTRITO INDUSTRIAL\nInstalacao 7654321\nINSC. EST: 123 / CNPJ: 11.222.333/0001-81\nNOTA FISCAL Nº 123\nRef: mes/ano\nJAN/2026'}];
 expect(intakeIdentityDiagnostic(pages,customer,target,'a'.repeat(64),'2026-01')).toMatchObject({action:'CONTINUE_JUSTIFIED',unitCode:'7654321',fields:expect.arrayContaining([expect.objectContaining({key:'taxId',status:'MATCH'}),expect.objectContaining({key:'address',status:'MATCH'}),expect.objectContaining({key:'period',status:'MATCH'})])});
});
it('preserves a split AV glyph in a supplier fiscal address for source-bound human continuation',()=>{
 const text='DANFE\nDADOS DO PRODUTO / SERVICO\nProtocolo de autorizacao de uso\n123456\nEMPRESA SINTETICA\n11.222.333/0001-81\nA V EXEMPLO FISCAL, 246\nCALCULO DO IMPOSTO\nFATURAMENTO REF 01/2026';
 const d=intakeIdentityDiagnostic([{page:1,text}],c,u,'a'.repeat(64),'2026-01');
 expect(d?.fields[1]).toMatchObject({status:'MISMATCH',found:['A V EXEMPLO FISCAL, 246']});expect(d?.fields[2]).toMatchObject({status:'INCONCLUSIVE',found:[]});expect(d?.action).toBe('REVIEW');
});

it.each(['ESVC','EVC','ROD','ROD.'])('recognizes an explicit recipient highway abbreviation %s without accepting its discrepancy automatically',prefix=>{const street=prefix+' ESTRADA SINTETICA SN KM 2 A 200 METROS';const text='DANFE CNPJ DESTINATARIO / REMETENTE\nEMPRESA SINTETICA 11.222.333/0001-81\n'+street+'\nFATURA / DUPLICATAS\nDADOS DO PRODUTO / SERVICO\nENERGIA ELETRICA fornecida no mes de marco/2026\nDADOS ADICIONAIS';const d=intakeIdentityDiagnostic([{page:1,text}],c,u,'a'.repeat(64),'2026-03');expect(d?.fields[1]).toMatchObject({status:'MISMATCH',found:[street]});expect(d?.fields[0].status).toBe('MATCH');expect(d?.fields[3].status).toBe('MATCH');expect(d?.action).toBe('REVIEW');expect(identityContinuation({diagnostic:d},'operacional')).toBe('ADDRESS');expect(identityContinuation({diagnostic:d},'consulta')).toBeNull();});
