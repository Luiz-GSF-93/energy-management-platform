import{createHash,createCipheriv,createDecipheriv,randomBytes,hkdfSync}from'node:crypto';
const schema='eva-transcript-v1',limit=8000000;
const hash=x=>createHash('sha256').update(x).digest('hex');
function context(c,d){
 if(!/^[a-f0-9-]{36}$/.test(c?.tenant??'')||!c.subject||c.role==='finance'||!/^[a-f0-9-]{36}$/.test(d?.id??'')||!/^[a-f0-9]{64}$/.test(d.sha256??'')||d.storage_key!==c.tenant+'/'+d.id+'/'+d.sha256||!Number.isInteger(d.size)||d.size<1||d.size>20971520)throw Error('transcript_scope');
 const identity=JSON.stringify([schema,c.tenant,d.id,d.sha256,d.mime,d.size]);
 const id=hash(schema+':'+d.id).slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
 return{identity,key:c.tenant+'/'+id+'/'+hash(identity)};
}
function validate(pages){
 if(!Array.isArray(pages)||pages.length<1||pages.length>250)throw Error('transcript_invalid');let size=0;
 for(const p of pages){if(!Number.isInteger(p.page)||p.page<1||p.page>250||typeof p.text!=='string'||!p.text.trim()||(size+=p.text.length)>limit||p.ocr!==undefined&&typeof p.ocr!=='boolean')throw Error('transcript_invalid');}
 return pages.map(({page,text,ocr})=>({page,text,ocr:ocr===true}));
}
// Derived text stays encrypted in the existing private PEE bucket. Its key and
// authentication tag bind it to this tenant, document and exact original bytes.
// There is no browser route, public URL or independent grant for these objects.
export function createEvaTranscriptCache({store,key=process.env.PEE_COOKIE_KEY,enabled=process.env.PEE_EVA_TRANSCRIPT_CACHE_ENABLED==='true'}={}){
 if(!enabled)return null;
 if(!store?.download||!store?.upload||typeof key!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(key)||Buffer.from(key,'base64url').length!==32)throw Error('transcript_cache_configuration');
 const encryptionKey=hkdfSync('sha256',Buffer.from(key,'base64url'),Buffer.alloc(0),Buffer.from('energyos-pee:'+schema),32);
 const bound=(c,d)=>{const x=context(c,d);return{...x,key:x.key.slice(0,-64)+hash(x.identity+':'+hash(Buffer.from(encryptionKey)))};};
 return{
  async get(c,d){const x=bound(c,d);try{
   const response=await store.download(x.key);if(Number(response.headers?.get('content-length')??0)>16000000)return null;
   const encoded=Buffer.from(await response.arrayBuffer()).toString('utf8');if(encoded.length>16000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return null;const raw=Buffer.from(encoded,'base64');if(raw.length<29||raw.toString('base64')!==encoded)return null;
   const decipher=createDecipheriv('aes-256-gcm',encryptionKey,raw.subarray(0,12));decipher.setAAD(Buffer.from(x.identity));decipher.setAuthTag(raw.subarray(12,28));
   const data=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
   if(data.schema!==schema||data.identity!==x.identity)return null;return validate(data.pages);
  }catch{return null;}},
  async put(c,d,pages){const x=bound(c,d),clean=validate(pages),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,iv);cipher.setAAD(Buffer.from(x.identity));
   const encrypted=Buffer.concat([cipher.update(JSON.stringify({schema,identity:x.identity,pages:clean}),'utf8'),cipher.final()]),raw=Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
   if(raw.length>12000000)return false;try{await store.upload(x.key,Buffer.from(raw.toString('base64'),'utf8'),'text/plain');return true;}catch{return false;}
  }
 };
}
