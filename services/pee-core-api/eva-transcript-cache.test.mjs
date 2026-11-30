import test from'node:test';import assert from'node:assert/strict';import{randomUUID,randomBytes,createHash}from'node:crypto';
import{createEvaTranscriptCache}from'./eva-transcript-cache.mjs';
import{createEvaLibrary}from'./eva-library.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const c={tenant:randomUUID(),subject:randomUUID(),role:'reviewer'},key=randomBytes(32).toString('base64url'),objects=new Map(),documents=[];let reads=0,extractions=0,unitVersion=1,time=Date.now();
 function add(name){const bytes=Buffer.from(name+' technical synthetic content for chiller efficiency.'),id=randomUUID(),sha256=hash(bytes);const d={id,version:1,name,sha256,size:bytes.length,mime:'text/plain',storage_key:c.tenant+'/'+id+'/'+sha256};documents.push(d);objects.set(d.storage_key,bytes);return d;}
 add('Manual chiller A');add('Manual chiller B');
 const store={download:async k=>{if(documents.some(d=>d.storage_key===k))reads++;const b=objects.get(k);if(!b)throw Error('not_found');return new Response(b);},upload:async(k,b,mime)=>{assert.equal(mime,'text/plain');assert.match(Buffer.from(b).toString('utf8'),/^[A-Za-z0-9+/]+={0,2}$/);if(objects.has(k))throw Error('exists');objects.set(k,Buffer.from(b));}};
 const list=async(_c,k)=>k==='document'?documents:k==='unit'?[{id:'unit',version:unitVersion}]:[];
 const extract=async b=>{extractions++;return Array.from({length:80},(_,i)=>({page:i+1,text:b.toString()+' Synthetic page '+i,ocr:false}));};
 const cache=()=>createEvaTranscriptCache({store,key,enabled:true});
 const library=()=>createEvaLibrary({store,list,extract,transcripts:cache(),snapshot:async()=>{throw Error('not used');},now:()=>time});
 return{c,key,objects,documents,store,cache,library,get reads(){return reads;},get extractions(){return extractions;},advance:()=>time+=3600000,editUnit:()=>unitVersion++};
}
async function ready(lib,c){for(let n=0;n<100;n++){const s=await lib.prepare(c);if(s.state==='ready'||s.state==='failed')return s;await new Promise(r=>setTimeout(r,2));}throw Error('timeout');}

test('unchanged transcripts survive inactivity, project metadata changes and process recreation without rereading original pages',async()=>{
 const f=fixture(),lib=f.library();const first=await ready(lib,f.c);assert.equal(first.transcribed,2);assert.equal(first.persisted,2);assert.equal(f.extractions,2);assert.equal(f.reads,2);
 f.advance();await ready(lib,f.c);assert.equal((await lib.retrieve(f.c,{question:'chiller',field:'economic'})).ready,true);assert.equal(f.reads,2);
 f.editUnit();const changed=await ready(lib,f.c);assert.equal(changed.reused,2);assert.equal(changed.transcribed,0);assert.equal(f.extractions,2);
 const restarted=f.library(),restored=await ready(restarted,f.c);assert.equal(restored.reused,2);assert.equal(restored.transcribed,0);assert.equal(f.reads,2);assert.equal(f.extractions,2);
 const document=f.documents[0],old=document.storage_key,bytes=Buffer.from('New chiller replacement performance datasheet; synthetic baseline.');document.sha256=hash(bytes);document.size=bytes.length;document.storage_key=f.c.tenant+'/'+document.id+'/'+document.sha256;document.version++;f.objects.delete(old);f.objects.set(document.storage_key,bytes);
 const updated=await ready(restarted,f.c);assert.equal(updated.transcribed,1);assert.equal(updated.reused,1);assert.equal(f.extractions,3);assert.equal(f.reads,3);
 const result=await restarted.retrieve(f.c,{question:'replacement baseline',field:'technical'});assert(result.chunks.some(x=>x.sha256===document.sha256));assert(!result.chunks.some(x=>x.document_id===document.id&&x.version===1));
});

test('durable transcripts are authenticated ciphertext and cannot be read with another tenant, document, file hash or encryption key',async()=>{
 const f=fixture(),d=f.documents[0],pages=[{page:1,text:'PRIVATE SYNTHETIC CHILLER DATA: baseline 192 MWh.',ocr:true}],cache=f.cache();assert.equal(await cache.put(f.c,d,pages),true);
 const entry=[...f.objects].find(([k])=>!f.documents.some(x=>x.storage_key===k));assert(entry);assert(!entry[1].includes(Buffer.from('PRIVATE SYNTHETIC')));assert.deepEqual(await cache.get(f.c,d),pages);
 const otherTenant=randomUUID(),otherDoc=randomUUID();assert.equal(await cache.get({...f.c,tenant:otherTenant},{...d,storage_key:otherTenant+'/'+d.id+'/'+d.sha256}),null);assert.equal(await cache.get(f.c,{...d,id:otherDoc,storage_key:f.c.tenant+'/'+otherDoc+'/'+d.sha256}),null);
 assert.equal(await createEvaTranscriptCache({store:f.store,key:randomBytes(32).toString('base64url'),enabled:true}).get(f.c,d),null);
 await assert.rejects(cache.get({...f.c,role:'finance'},d));await assert.rejects(cache.get(f.c,{...d,storage_key:otherTenant+'/'+d.id+'/'+d.sha256}));
 entry[1][30]^=1;assert.equal(await cache.get(f.c,d),null);
});

test('cache failures preserve authenticated source fallback and never fabricate a successful transcription',async()=>{
 assert.equal(createEvaTranscriptCache({enabled:false}),null);assert.throws(()=>createEvaTranscriptCache({enabled:true,store:{},key:'invalid'}));
 const f=fixture(),cache=createEvaTranscriptCache({store:{download:async()=>{throw Error('unavailable');},upload:async()=>{throw Error('unavailable');}},key:f.key,enabled:true});
 assert.equal(await cache.get(f.c,f.documents[0]),null);assert.equal(await cache.put(f.c,f.documents[0],[{page:1,text:'Synthetic text only.'}]),false);
 await assert.rejects(cache.put(f.c,f.documents[0],[{page:0,text:'Wrong page.'}]));
});

test('production Docker copy set contains every relative runtime module dependency',async()=>{
 const{readFile}=await import('node:fs/promises'),{posix}=await import('node:path');
 const docker=await readFile(new URL('Dockerfile',import.meta.url),'utf8'),copied=new Set();
 for(const line of docker.split('\n'))if(line.startsWith('COPY '))for(const name of line.trim().split(/\s+/).slice(1,-1))if(name.endsWith('.mjs')&&!name.startsWith('--'))copied.add(name);
 assert(copied.has('eva-library.mjs'));
 for(const name of copied){const source=await readFile(new URL(name,import.meta.url),'utf8');for(const match of source.matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"](\.[^'"]+\.mjs)['"]/g)){const target=posix.normalize(posix.join(posix.dirname(name),match[1]));assert(copied.has(target),'Missing production runtime module: '+name+' -> '+target);}}
});
