import {AsyncLocalStorage} from 'node:async_hooks';
/** Internal worker context; never enabled from an HTTP header or DTO. */
export const portalPreparationContext=new AsyncLocalStorage<boolean>();
export function expandPreparedComponents(value:any){
 if(!Array.isArray(value))throw Error('PORTAL_COMPONENTS_INVALID');
 return value.flatMap((row:any)=>{
  if(!row?.legacyUnitIds)return [row];
  if(!row.legacyPayload||!Array.isArray(row.legacyUnitIds)||row.legacyUnitIds.length>500||new Set(row.legacyUnitIds).size!==row.legacyUnitIds.length)throw Error('PORTAL_LEGACY_SCOPE_INVALID');
  return row.legacyUnitIds.map((id:any)=>{const unit=row.legacyPayload.financial?.units?.find((u:any)=>u.id===id);if(typeof id!=='string'||!unit)throw Error('PORTAL_LEGACY_UNIT_INVALID');return {...row,unitId:id,name:row.legacyUnitNames?.[id]??unit.name??row.name??id};});
 });
}
