'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
type Unit={id:string;customer_id:string;consumer_unit_number:string;name?:string};
const compact=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,'');
/** Read-only suggestions from the displayed fiscal original. Never an identity
 * acceptance: the existing server-side source checks and explicit consent run. */
export function xmlBindingHints(xml:string,units:Unit[]){
 const empty={months:[] as string[],unitId:null as string|null};
 if(!xml||xml.length>100000||/<!DOCTYPE|<!ENTITY/i.test(xml))return empty;
 const doc=new DOMParser().parseFromString(xml,'application/xml'),root=doc.documentElement;
 if(doc.getElementsByTagName('parsererror').length||!['NFe','nfeProc','NF3e','nf3eProc'].includes(root.localName)||!['http://www.portalfiscal.inf.br/nfe','http://www.portalfiscal.inf.br/nf3e'].includes(root.namespaceURI??''))return empty;
 const values=(tag:string)=>Array.from(doc.getElementsByTagNameNS(root.namespaceURI!,tag)).map(n=>n.textContent??'');
 const text=['infCpl','infAdProd','xProd'].flatMap(values).join('\n').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase(),months=new Set<string>();
 const add=(year:string,month:string)=>months.add((year.length===2?'20'+year:year)+'-'+month.padStart(2,'0'));
 for(const v of values('CompetFat'))if(/^20\d{2}(0[1-9]|1[0-2])$/.test(v.trim()))months.add(v.trim().slice(0,4)+'-'+v.trim().slice(4));
 for(const m of Array.from(text.matchAll(/(?:COMPETENCIA|(?:MES DE )?REFERENCIA|FATURAMENTO REF)\s*[:.]?\s*(0?[1-9]|1[0-2])\s*\/\s*(20\d{2}|\d{2})\b/g)))add(m[2],m[1]);
 for(const m of Array.from(text.matchAll(/PERIODO\s+DE\s+(?:SUPRIMENTO\s+)?FORNECIMENTO\s*[:.]?\s*(0?[1-9]|1[0-2])(?:\s*[/.-]\s*|\s+)(20\d{2})\b/g)))add(m[2],m[1]);
 const names=['JANEIRO','FEVEREIRO','MARCO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
 for(const m of Array.from(text.matchAll(/FORNECIDA\s+NO\s+MES\s+DE\s+([A-Z]+)\/(20\d{2})\b/g))){const month=names.indexOf(m[1]);if(month>=0)add(m[2],String(month+1));}
 const codes=values('idAcesso').filter(v=>/^[-.0-9]{5,32}$/.test(v.trim())).map(compact);
 for(const m of Array.from(text.matchAll(/(?:NUMERO\s+DA\s+INSTALACAO|CODIGO\s+DA\s+INSTALACAO|UNIDADE\s+CONSUMIDORA|\bUC\b|\bINSTALACAO)\s*(?:N[º°.]?|:)?\s*([0-9][0-9.-]{4,30})\b/g)))codes.push(compact(m[1]));
 const matches=codes.length?units.filter(u=>codes.every(c=>c===compact(u.consumer_unit_number))):[];
 return {months:Array.from(months).sort(),unitId:matches.length===1?matches[0].id:null};
}
export default function EvaIntakeBindingFields({xml,units,savedUnit='',savedMonth='',disabled=false}:{xml:string;units:Unit[];savedUnit?:string;savedMonth?:string;disabled?:boolean}){
 const hints=useMemo(()=>xmlBindingHints(xml,units),[xml,units]);
 const [unit,setUnit]=useState(units.some(u=>u.id===savedUnit)?savedUnit:''),[month,setMonth]=useState(savedMonth);
 const touched=useRef({unit:false,month:false});
 useEffect(()=>{if(!touched.current.unit&&!unit&&hints.unitId)setUnit(hints.unitId);if(!touched.current.month&&!month&&hints.months.length===1)setMonth(hints.months[0]);},[hints,unit,month]);
 return <>
  {hints.months.length===1?<p role='status'>Competência localizada no XML: <strong>{hints.months[0]}</strong>. Confira a unidade atendida; esta sugestão não aprova o vínculo nem os valores.</p>:hints.months.length>1?<p role='status'>O XML contém competências diferentes: {hints.months.join(', ')}. Confira o período de fornecimento antes de continuar.</p>:null}
  {hints.unitId?<p>Código da instalação localizado no XML e correspondente a uma única unidade cadastrada. Confirme o vínculo abaixo.</p>:<p>Confirme a unidade atendida. CNPJ, nome do arquivo e data de emissão não substituem a identificação da instalação.</p>}
  <label>Unidade<select name='unitId' value={unit} required disabled={disabled} onChange={e=>{touched.current.unit=true;setUnit(e.target.value);}}><option value=''>Selecione</option>{units.map(u=><option key={u.id} value={u.id}>{u.name??'Unidade'} · UC {u.consumer_unit_number}</option>)}</select></label>
  <label>Competência de fornecimento<input type='month' name='month' value={month} required disabled={disabled} onChange={e=>{touched.current.month=true;setMonth(e.target.value);}}/></label>
 </>;
}
