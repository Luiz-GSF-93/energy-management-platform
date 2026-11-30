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
 if(anchor&&block.rows.some(r=>r.cells.some(c=>!clean(c)||c.rowSpan!==1||c.columnSpan!==1)))return null;
 return JSON.stringify(values);
}

