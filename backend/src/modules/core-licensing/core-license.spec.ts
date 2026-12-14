import {randomBytes,createHash} from 'node:crypto';
import {CORE_LICENSE_MODULES,coreAccessState,coreLicenseInput} from './core-license-contract';
import {CoreLicenseService} from './core-license.service';
import {temporaryCorePassword,sealCorePassword,openCorePassword} from './core-welcome-crypto';
import {coreWelcomeEmail} from './core-welcome-email';
import {assertInvitePasswordSetup} from '../../common/auth/invite-password-policy';
import {coreTemporaryAccess,temporaryPasswordMatches} from '../../common/auth/core-temporary-password';
import {CoreWelcomeService} from './core-welcome.service';
const id='11111111-1111-4111-8111-111111111111';
describe('Core license onboarding boundaries',()=>{
 const billing={paidThrough:'2026-11-01',oldestUnpaidDueOn:null,cancelled:false};
 test('seven overdue days retain access; eighth blocks',()=>{expect(coreAccessState(billing,'2026-11-08')).toMatchObject({state:'grace',blocked:false,overdueDays:7});expect(coreAccessState(billing,'2026-11-09')).toMatchObject({state:'suspended',blocked:true,overdueDays:8});});
 test('no payment and cancellation cannot grant access',()=>{expect(coreAccessState({...billing,paidThrough:null},'2026-11-01').blocked).toBe(true);expect(coreAccessState({...billing,cancelled:true},'2026-10-01').blocked).toBe(true);});
 test('oldest unpaid invoice takes precedence over newer payment',()=>{expect(coreAccessState({...billing,paidThrough:'2026-12-01',oldestUnpaidDueOn:'2026-10-01'},'2026-11-01').blocked).toBe(true);});
 test('password encryption binds ciphertext to exact welcome',()=>{const key=randomBytes(32).toString('base64'),password=temporaryCorePassword(),cipher=sealCorePassword(key,id,password);expect(JSON.stringify(cipher)).not.toContain(password);expect(openCorePassword(key,id,cipher)).toBe(password);expect(()=>openCorePassword(key,'another-job',cipher)).toThrow();expect(()=>openCorePassword(randomBytes(32).toString('base64'),id,cipher)).toThrow();});
 test('expired temporary credentials cannot enter or accept invite',()=>{const app_metadata={energyos_password_setup_required:true,energyos_core_temporary_password:true,energyos_temporary_password_expires_at:'2000-01-01T00:00:00Z'};expect(coreTemporaryAccess(app_metadata)).toBe(false);expect(()=>assertInvitePasswordSetup({app_metadata},'/api/v1/auth/accept-invite')).toThrow('expirou');});
 test('valid temporary identity may only define personal password',()=>{const app_metadata={energyos_password_setup_required:true,energyos_core_temporary_password:true,energyos_temporary_password_expires_at:new Date(Date.now()+10000).toISOString()};expect(()=>assertInvitePasswordSetup({app_metadata},'/api/v1/auth/accept-invite')).not.toThrow();expect(()=>assertInvitePasswordSetup({app_metadata},'/api/v1/documents')).toThrow();});
 test('personal password must differ from temporary secret',()=>{const password=temporaryCorePassword(),digest=createHash('sha256').update(password).digest('hex');expect(temporaryPasswordMatches(password,digest)).toBe(true);expect(temporaryPasswordMatches('another',digest)).toBe(false);});
 test('existing account email preserves password; HTML escaped',()=>{const mail=coreWelcomeEmail({name:'<script>x</script>',email:'test@example.com',organization:'A&B',url:'https://app.example.com',password:null,expiresAt:new Date().toISOString()});expect(mail.html).not.toContain('<script>');expect(mail.html).toContain('A&amp;B');expect(mail.text).toContain('Use sua senha atual');expect(mail.html).not.toContain('Senha provisória');});
 test('welcome requires safe HTTPS origin',()=>{expect(()=>coreWelcomeEmail({name:'Test',email:'test@example.com',organization:'Test',url:'http://example.com',password:null,expiresAt:new Date().toISOString()})).toThrow();});
 test('uncertain Auth creation is never attempted a second time',async()=>{const rpc=jest.fn(async(_n:string,b:any)=>({id,state:b.p_action==='read'?'PROVISIONING':'UNKNOWN'}));const invite=jest.fn();const service=new CoreWelcomeService({authorize:()=>id,rpc}as any,{invite}as any,{get:(key:string)=>({SALES_CORE_WELCOME_ENCRYPTION_KEY:randomBytes(32).toString('base64'),RESEND_API_KEY:'test',FRONTEND_URL:'https://app.example.com'}as any)[key]}as any);expect(await service.welcome('token',{id})).toMatchObject({state:'PROVISIONING'});expect(invite).not.toHaveBeenCalled();});
 test('completed welcome never exposes password or re-sends',async()=>{const service=new CoreWelcomeService({authorize:()=>id,rpc:async()=>({id,state:'SENT',password_cipher:{secret:'private'}})}as any,{}as any,{}as any);expect(await service.welcome('token',{id})).toEqual({id,state:'SENT',retryAfterSeconds:60});});
 test('welcome rejects fields that could redirect recipient',async()=>{const service=new CoreWelcomeService({authorize:()=>id}as any,{}as any,{}as any);await expect(service.welcome('token',{id,email:'attacker@example.com'})).rejects.toThrow();});
 test('automatic welcome uses the EnergyOS sender and immutable recipient with a stable provider key',async()=>{
  const original=global.fetch,secret=randomBytes(32).toString('base64');let current:any={id,state:'IDENTITY_READY',email:'buyer@test.invalid',name:'Synthetic buyer',organization_name:'Synthetic organization',provisioning_path:'existing_identity',expires_at:new Date(Date.now()+3600000).toISOString(),mail_attempts:0,lease_id:'old-lease'};
  const rpc=jest.fn(async(_n:string,b:any)=>{if(b.p_action==='sending')current={...current,state:'SENDING',lease_id:b.p_body.nextLeaseId};if(b.p_action==='sent')current={...current,state:'SENT'};return current;});let calls=0;
  global.fetch=jest.fn(async(_url:any,options:any)=>{calls++;const body=JSON.parse(options.body);expect(body.from).toBe('EnergyOS <energyos@expertenergy.com.br>');expect(body.reply_to).toBe('energyos@expertenergy.com.br');expect(body.to).toEqual(['buyer@test.invalid']);expect(body.text).toContain('Use sua senha atual');expect(options.headers['Idempotency-Key']).toBe('energyos-core-welcome/'+id);return new Response(JSON.stringify({id:'synthetic-message-id'}));})as any;
  try{const service=new CoreWelcomeService({authorize:()=>id,rpc}as any,{}as any,{get:(k:string)=>({SALES_CORE_WELCOME_ENCRYPTION_KEY:secret,RESEND_API_KEY:'synthetic',FRONTEND_URL:'https://app.example.com',MEMBERSHIP_EMAIL_FROM:'another@example.invalid'}as any)[k]}as any);expect(await service.welcome('token',{id})).toMatchObject({state:'SENT'});expect(await service.welcome('token',{id})).toMatchObject({state:'SENT'});expect(calls).toBe(1);}finally{global.fetch=original;}
 });

});

describe('provisionamento comercial da Inteligência Tarifária',()=>{
 const units=2;
 const offer={
  eventId:id,coreSubscriptionId:id,revision:1,source:'site',
  customer:{legalName:'Comprador sintético',cnpj:'04252011000110',adminName:'Responsável',email:'teste@example.invalid'},
  plan:{id,version:1,name:'Inteligência Tarifária',description:'Plano de teste',modules:Object.fromEntries(CORE_LICENSE_MODULES.map(k=>[k,false])),
   limits:{clients:1,users:1,units,documents:40},tariffIntelligence:{licensedUnits:units,monthlyUnitCents:20900},aiMonthlyMicroUsd:0,monthlyCents:41800},
  contract:{offerId:id,contentHash:'a'.repeat(64),signedPdfHash:'b'.repeat(64),verifiedAt:'2026-12-14T12:00:00Z',environment:'production'},
  payment:{id:'pay_pilot',subscriptionId:'sub_pilot',customerId:'cus_pilot',status:'RECEIVED',billingType:'CREDIT_CARD',amountCents:41800,cycle:'MONTHLY',verifiedAt:'2026-12-14T12:00:00Z'},
  billing:{paidThrough:'2027-01-14',oldestUnpaidDueOn:null,cancelled:false},
 };
 test('valida capacidade e valor e preserva o formato sem adicional',()=>{
  expect(coreLicenseInput(offer).plan.tariffIntelligence).toEqual({licensedUnits:2,monthlyUnitCents:20900});
  const {tariffIntelligence,...legacy}=offer.plan;
  expect(coreLicenseInput({...offer,plan:legacy}).plan.tariffIntelligence).toBeUndefined();
  expect(()=>coreLicenseInput({...offer,plan:{...offer.plan,tariffIntelligence:{...tariffIntelligence,licensedUnits:1}}})).toThrow(/divergente/);
  expect(()=>coreLicenseInput({...offer,plan:{...offer.plan,monthlyCents:20900},payment:{...offer.payment,amountCents:20900}})).toThrow(/divergente/);
 });
 test('só encaminha ao RPC dedicado quando a integração deste adicional estiver habilitada',async()=>{
  const rpc=jest.fn().mockResolvedValue({data:{organizationId:'org_default',licenseId:'existing',welcomeId:null},error:null});
  const config:Record<string,string>={SALES_CORE_LICENSE_TOKEN:'t'.repeat(45),SALES_CORE_LICENSE_ACTOR_ID:id,SALES_CORE_LICENSES_ENABLED:'true'};
  const service=new CoreLicenseService({getClient:()=>({rpc})}as any,{get:(k:string)=>config[k]}as any);
  await expect(service.sync('Bearer '+config.SALES_CORE_LICENSE_TOKEN,offer)).rejects.toThrow(/adicional/);
  expect(rpc).not.toHaveBeenCalled();
  config.SALES_CORE_TARIFF_INTELLIGENCE_ENABLED='true';
  await expect(service.sync('Bearer '+config.SALES_CORE_LICENSE_TOKEN,offer)).resolves.toMatchObject({licenseId:'existing',welcomeId:null});
  expect(rpc).toHaveBeenCalledWith('core_tariff_intelligence_sync',{p_actor:id,p_body:offer});
 });
});
