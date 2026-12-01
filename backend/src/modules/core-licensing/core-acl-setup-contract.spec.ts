import {coreAclSetupInput} from './core-acl-setup-contract';
import {CoreLicenseService} from './core-license.service';
const id='11111111-1111-4111-8111-111111111111';
const body={coreSubscriptionId:id,offerId:id,revision:1,quantity:2,unitCents:199000,amountCents:398000,paymentId:'pay_synthetic',state:'paid',contractHash:'a'.repeat(64),signedPdfHash:'b'.repeat(64)};
describe('Core ACL one-time entitlement',()=>{
 test('accepts exact, bounded one-time evidence',()=>expect(coreAclSetupInput(body)).toEqual(body));
 test('rejects extra fields, amount mismatch and fractional quantities',()=>{for(const x of [{...body,unlimited:true},{...body,amountCents:1},{...body,quantity:1.5},{...body,quantity:0},{...body,state:'pending'},{...body,revision:0},{...body,paymentId:'sub_synthetic'}])expect(()=>coreAclSetupInput(x)).toThrow();});
 test('authorizes exclusive channel before any database RPC',async()=>{const rpc=jest.fn(),service=new CoreLicenseService({getClient:()=>({rpc})}as any,{get:()=>undefined}as any);await expect(service.aclSetup('Bearer unknown',body)).rejects.toThrow();expect(rpc).not.toHaveBeenCalled();});
 test('uses only the restricted setup procedure',async()=>{const rpc=jest.fn().mockResolvedValue({data:{quantity:2},error:null}),service=new CoreLicenseService({getClient:()=>({rpc})}as any,{get:()=>undefined}as any);jest.spyOn(service,'authorize').mockReturnValue(id);await expect(service.aclSetup('synthetic',body)).resolves.toEqual({quantity:2});expect(rpc).toHaveBeenCalledWith('platform_core_acl_setup_sync',{p_actor:id,p_body:body});});
});
