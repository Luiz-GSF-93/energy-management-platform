import {BadRequestException} from '@nestjs/common';
export function coreAclSetupInput(raw:unknown){
 const x=raw as any,keys=['coreSubscriptionId','offerId','revision','quantity','unitCents','amountCents','paymentId','state','contractHash','signedPdfHash'];
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length||Object.keys(x).some(k=>!keys.includes(k)))throw new BadRequestException('Campos da adesão ACL inválidos.');
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hash=/^[a-f0-9]{64}$/;
 if(!uuid.test(x.coreSubscriptionId)||!uuid.test(x.offerId)||!Number.isSafeInteger(x.revision)||x.revision<1||!Number.isSafeInteger(x.quantity)||x.quantity<1||x.quantity>100000||!Number.isSafeInteger(x.unitCents)||x.unitCents<1||!Number.isSafeInteger(x.amountCents)||x.amountCents>100000000||x.amountCents!==x.quantity*x.unitCents||!/^pay_[A-Za-z0-9_]{1,100}$/.test(x.paymentId)||!['paid','review'].includes(x.state)||!hash.test(x.contractHash)||!hash.test(x.signedPdfHash))throw new BadRequestException('Confira a quantidade e a evidência da adesão ACL.');
 return x as{coreSubscriptionId:string;offerId:string;revision:number;quantity:number;unitCents:number;amountCents:number;paymentId:string;state:'paid'|'review';contractHash:string;signedPdfHash:string};
}
