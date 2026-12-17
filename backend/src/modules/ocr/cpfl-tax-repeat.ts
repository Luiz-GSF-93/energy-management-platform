import type {Block} from './cpfl-paulista-layout';
/** A repeated page with an empty gutter is discarded only against a complete,
 * clean four-column/three-tax anchor. Original cells and confidence stay intact. */
export function cpflTaxRepeatSignature(block:Block,anchor=false):string|null{
 if(block.kind!=='TAX_SUMMARY')return null;
 const clean=(c:any)=>c.value.text.trim()&&!c.value.issues.some((i:string)=>i!=='MISSING_CONFIDENCE');
 const norm=(v:string)=>v.replace(/\s+/g,' ').trim();
 const rows=block.rows.filter(r=>r.cells.some(c=>c.value.text.trim()));
 if(rows.length!==4)return null;
 const header=rows[0].cells.filter(c=>c.value.text.trim()).sort((a,b)=>a.column-b.column);
 if(header.length!==4||header.some((c,i)=>!clean(c)||c.rowSpan!==1||c.columnSpan!==1||c.column!==header[0].column+i))return null;
 const labels=header.map(c=>norm(c.value.text));
 if(labels[0]!=='Tributo'||labels[1]!=='Base de Cálc. (R$)'||labels[2]!=='Alíquota (%)'||labels[3]!=='Valor (R$)')return null;
 const cols=header.map(c=>c.column),values:string[][]=[labels];
 // A repeated page can merge the three tax labels into one vertical cell.
 // This is a repeat signature only, never a standalone importable tax table.
 const joined=rows[1].cells.filter(c=>norm(c.value.text)==='ICMS PIS/PASEP COFINS');
 if(!anchor&&joined.length===1){
  const label=joined[0];
  if(!clean(label)||label.rowSpan!==3||label.column+label.columnSpan!==cols[1]||label.column>cols[0])return null;
  for(let i=1;i<4;i++){
   const numeric=rows[i].cells.filter(c=>c!==label&&c.value.text.trim());
   if(numeric.length!==3)return null;
   const row=[['ICMS','PIS/PASEP','COFINS'][i-1]];
   for(const column of cols.slice(1)){
    const cells=numeric.filter(c=>c.column===column);
    if(cells.length!==1||cells[0].columnSpan!==1||cells[0].rowSpan!==1||!clean(cells[0])||!/^\d{1,3}(?:\.\d{3})*,\d{2}$/.test(norm(cells[0].value.text)))return null;
    row.push(norm(cells[0].value.text));
   }
   values.push(row);
  }
  return JSON.stringify(values);
 }
 for(let i=1;i<4;i++){
  const cells=rows[i].cells.filter(c=>c.value.text.trim());
  if(cells.length!==4||cells.some(c=>!clean(c)||c.rowSpan!==1))return null;
  const row:string[]=[];
  for(let k=0;k<4;k++){
   const hits=cells.filter(c=>c.column<=cols[k]&&c.column+c.columnSpan>cols[k]);
   if(hits.length!==1)return null;const c=hits[0];
   if(k>0&&(c.columnSpan!==1||c.column!==cols[k]))return null;
   if(k===0&&!(c.columnSpan===1&&c.column===cols[0]||!anchor&&cols[0]===1&&c.column===0&&c.columnSpan===2))return null;
   row.push(norm(c.value.text));
  }
  if(row[0]!==['ICMS','PIS/PASEP','COFINS'][i-1]||row.slice(1).some(v=>!/^\d{1,3}(?:\.\d{3})*,\d{2}$/.test(v)))return null;
  values.push(row);
 }
 if(anchor){
  const lastTaxRow=rows[3].index;
  for(const row of block.rows){
   if(row.index<=lastTaxRow){
    if(!rows.includes(row)||row.cells.some(c=>!clean(c)||c.rowSpan!==1||c.columnSpan!==1))return null;
   }else if(row.cells.some(c=>c.value.text.trim()||c.value.spans.length||c.rowSpan!==1||c.columnSpan!==1||c.value.issues.some(i=>!['MISSING_CONFIDENCE','MISSING_VALUE','UNVERIFIED_SOURCE'].includes(i))))return null;
  }
 }
 return JSON.stringify(values);
}

