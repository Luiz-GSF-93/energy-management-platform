import {BadRequestException} from '@nestjs/common';
export const PORTAL_UNIT_CAPACITY=500;
export const PREPARED_FORMAT='portal-prepared/1';
export type PreparedKind='financial'|'composition'|'usage'|'prices'|'planning';
const allowed:Record<PreparedKind,string[]>={financial:['from','to','unitIds'],composition:['from','to','unitId','unitIds','month','months'],usage:['from','to','unitId','unitIds'],prices:['year','unitId','unitIds'],planning:['unitIds']};
export function preparedQuery(kind:PreparedKind,value:any):Record<string,string>{
 const prototype=value&&typeof value==='object'?Object.getPrototypeOf(value):undefined;
 // Express's simple query parser returns an object with a null prototype.
 if(!allowed[kind]||(prototype!==Object.prototype&&prototype!==null)||Object.keys(value).some(k=>!allowed[kind].includes(k)))throw new BadRequestException('Filtros do Portal inválidos.');
 const query:Record<string,string>={};
 for(const key of Object.keys(value).sort())if(value[key]!==undefined){if(typeof value[key]!=='string')throw new BadRequestException('Filtros do Portal inválidos.');query[key]=value[key];}
 if(query.unitId&&query.unitIds)throw new BadRequestException('Selecione unidade ou conjunto de unidades.');
 for(const key of ['unitIds','months'])if(key in query){const values=query[key].split(',');if(!values.length||values.length>(key==='unitIds'?PORTAL_UNIT_CAPACITY:12)||new Set(values).size!==values.length||values.some(v=>key==='unitIds'?!/^[A-Za-z0-9_-]{1,100}$/.test(v):!/^20\d{2}-(0[1-9]|1[0-2])$/.test(v)))throw new BadRequestException('Selecione filtros sem repetições.');query[key]=values.sort().join(',');}
 if(query.unitId&&!/^[A-Za-z0-9_-]{1,100}$/.test(query.unitId))throw new BadRequestException('Unidade inválida.');
 if(kind==='prices'&&!/^20\d{2}$/.test(query.year??''))throw new BadRequestException('Ano inválido.');
 if(!['prices','planning'].includes(kind)){
  const ordinal=(m:string)=>Number(m.slice(0,4))*12+Number(m.slice(5));
  if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(query.from??'')||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(query.to??'')||query.from>query.to||ordinal(query.to)-ordinal(query.from)>11)throw new BadRequestException('Selecione até 12 meses.');
  if(query.month&&(query.month<query.from||query.month>query.to||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(query.month)))throw new BadRequestException('Competência inválida.');
  if(query.months&&(query.month||query.months.split(',').some(m=>m<query.from||m>query.to)))throw new BadRequestException('Competências fora do período.');
 }
 return query;
}
/** Personal declarations are always read live; they never enter a shared view. */
export function preparedPayload(kind:PreparedKind,value:any){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('PREPARED_RESULT_INVALID');
 const result={...value};
 if(kind==='composition')for(const key of ['corrections','correctionTotal','paymentDeclarations','paymentNotice'])delete result[key];
 return result;
}
