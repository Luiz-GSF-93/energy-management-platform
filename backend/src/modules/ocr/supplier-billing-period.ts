/** Explicit business policy: absent a printed supply period, an NF issued
 * on days 1–7 covers the full previous calendar month. Never use a due date,
 * arbitrary body date, filename or issuance outside that range. */
export function supplierBillingPeriod(text:string){
 const t=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
 if(!/\bDANFE\b/.test(t)||!/DESTINAT.RIO\s*\/\s*REMETENTE/.test(t))return null;
 if(/(?:COMPETENCIA|MES DE REFERENCIA|FATURAMENTO\s+REF|REF\s*[:.]?\s*MES\s*\/\s*ANO|PERIODO DE SUPRIMENTO\s*\/\s*FORNECIMENTO)\s*[:.]?\s*(?:0?[1-9]|1[0-2])\/(?:20\d{2})\b|FORNECIDA\s+NO\s+M.S\s+DE\s+[A-Z]+\/(?:20\d{2})\b/.test(t))return null;
 const dates=[...t.matchAll(/\bDATA DE EMISSAO[ \t]*\r?\n[ \t]*(0[1-7])[./](0[1-9]|1[0-2])[./](20\d{2})(?=\s|$)/g)];
 if(dates.length!==1)return null;
 const [,day,month,year]=dates[0],m=Number(month),y=Number(year);
 return {policy:'SUPPLIER_ISSUE_DAYS_1_7_PREVIOUS_MONTH_V1',issueDate:year+'-'+month+'-'+day,month:(m===1?y-1:y)+'-'+String(m===1?12:m-1).padStart(2,'0'),fullCalendarMonth:true};
}
