import {supplierBillingPeriod} from './supplier-billing-period';
const text=(date:string)=>'DANFE CNPJ DESTINATARIO/REMETENTE\nData de emissão\n'+date+'\n';
describe('Registered supplier billing month policy',()=>{
 it.each(['01','02','03','04','05','06','07'])('assigns day %s to the complete previous month',d=>expect(supplierBillingPeriod(text(d+'.06.2026'))).toMatchObject({month:'2026-05',fullCalendarMonth:true,issueDate:'2026-06-'+d}));
 it.each(['Competência: 04/2026','Mês de referência 04/2026','Faturamento REF 04/2026','FORNECIDA NO MES DE ABRIL/2026'])('never replaces explicit supply period %s',p=>expect(supplierBillingPeriod(text('05.06.2026')+p)).toBeNull());
 it('rolls January back to December of the prior year',()=>expect(supplierBillingPeriod(text('07/01/2026'))?.month).toBe('2025-12'));
 it.each(['08.06.2026','15.06.2026','00.06.2026','05.13.2026','05.00.2026'])('does not infer from %s',d=>expect(supplierBillingPeriod(text(d))).toBeNull());
 it('rejects duplicate issuance labels',()=>expect(supplierBillingPeriod(text('05.06.2026')+'Data de emissão\n06.06.2026')).toBeNull());
 it('never derives competence from due date or a distributor invoice',()=>{expect(supplierBillingPeriod(text('05.06.2026').replace('emissão','vencimento'))).toBeNull();expect(supplierBillingPeriod(text('05.06.2026').replace('DANFE','DANF3E'))).toBeNull();});
});
