import fs from 'node:fs/promises';
import path from 'node:path';
const elapsed=start=>Math.round((performance.now()-start)*100)/100;
export function safeCaptchaBusinessStatus(text){
 if(typeof text!=='string'||text.length>65536)return {state:'body_not_eligible'};
 let value;try{value=JSON.parse(text);}catch{return {state:'not_json'};}
 if(!value||typeof value!=='object'||Array.isArray(value))return {state:'not_object'};
 const codes={};for(const [key,v]of Object.entries({code:value.code,error_code:value.error_code,status_code:value.status_code,data_code:value.data?.code,data_error_code:value.data?.error_code})){
  if(Number.isSafeInteger(v)&&Math.abs(v)<=999999||typeof v==='string'&&/^-?\d{1,6}$/.test(v))codes[key]=v;
 }
 const messages=[value.message,value.msg,value.description,value.data?.message,value.data?.msg].filter(v=>typeof v==='string'&&v.length<=1000);
 const categories=[];for(const [name,re]of [['network_environment_message',/网络环境|network.{0,20}(?:environment|poor)/i],['expiry_message',/过期|失效|expired|expiration/i],['verification_failure_message',/验证失败|校验失败|verification failed|verify failed/i],['frequency_message',/频繁|too many|frequen/i]])if(messages.some(v=>re.test(v)))categories.push(name);
 return {state:'projected',codes,messageCategories:categories,...(typeof value.success==='boolean'?{reportedSuccess:value.success}:{}),businessAcceptanceVerified:false};
}
export function safeRequestLocation(raw){try{const u=new URL(raw);if(!['https:','http:'].includes(u.protocol))return null;return {host:u.hostname,path:u.pathname.split('/').map(s=>s.length>24||/\d{8,}/.test(s)?':id':s).join('/').slice(0,180)};}catch{return null;}}
export class ManualGateDiagnostics{
 constructor({root,maxEntries=1500}){if(!path.isAbsolute(root)||!Number.isInteger(maxEntries)||maxEntries<10||maxEntries>5000)throw Error('invalid_manual_diagnostic_scope');this.root=root;this.maxEntries=maxEntries;this.pending=new Set();this.ioErrors=0;}
 start({page,gate}){
  if(!/^[a-f0-9-]{36}$/.test(gate.id))throw Error('invalid_diagnostic_gate');
  const file=path.join(this.root,gate.id+'.jsonl'),started=performance.now(),requests=new WeakMap(),businessReads=new Set();let writes=fs.mkdir(this.root,{recursive:true}),count=0,dropped=0,requestId=0,stopped=false,first=true,businessReadCount=0;
  const append=(kind,fields={},force=false)=>{if(count>=this.maxEntries&&!force){dropped++;return;}count++;const line=JSON.stringify({at:new Date().toISOString(),elapsedMs:elapsed(started),gateId:gate.id,kind,...fields})+'\n';writes=writes.then(async()=>{if(first){first=false;await fs.writeFile(file,line,{flag:'wx'});}else await fs.appendFile(file,line);}).catch(()=>{this.ioErrors++;});};
  const event=(kind,fields={})=>{if(!stopped)append(kind,fields);};
  const onRequest=req=>{if(!['fetch','xhr','script','image','document'].includes(req.resourceType()))return;const location=safeRequestLocation(req.url());if(!location)return;const value={requestId:++requestId,started:performance.now(),location,type:req.resourceType(),method:req.method()};requests.set(req,value);event('network_request',{requestId:value.requestId,...location,type:value.type,method:value.method});};
  const onResponse=res=>{const req=res.request(),r=requests.get(req);if(!r)return;event('network_response',{requestId:r.requestId,...r.location,type:r.type,status:res.status(),elapsedMs:elapsed(r.started)});
   // Only inspect the existing verify response, never GET challenge data or a
   // request body. Persist a strict projection, not raw messages or payloads.
   if(r.location.host!=='verify.zijieapi.com'||r.location.path!=='/captcha/verify'||r.type!=='xhr'||businessReadCount++>=8)return;
   const job=(async()=>{let timer;try{const body=await Promise.race([res.text(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('bounded_read_timeout')),2000);})]);event('captcha_business_status',{requestId:r.requestId,...safeCaptchaBusinessStatus(body)});}catch{event('captcha_business_status',{requestId:r.requestId,state:'body_unavailable'});}finally{clearTimeout(timer);}})();businessReads.add(job);job.finally(()=>businessReads.delete(job));
  };
  const onFailed=req=>{const r=requests.get(req);if(!r)return;const raw=req.failure()?.errorText??'',code=raw.match(/net::ERR_[A-Z_]+/)?.[0]??'network_request_failed';event('network_failed',{requestId:r.requestId,...r.location,type:r.type,elapsedMs:elapsed(r.started),code});};
  const onPageError=error=>{const text=String(error?.message??'');event('page_error',{category:/timeout/i.test(text)?'timeout':/network|fetch|connection/i.test(text)?'network':/script|reference|undefined|syntax/i.test(text)?'script':'other'});};
  page.on?.('request',onRequest);page.on?.('response',onResponse);page.on?.('requestfailed',onFailed);page.on?.('pageerror',onPageError);
  event('gate_started',{taskId:gate.taskId,code:gate.code,context:gate.context??null,privacy:'no headers, cookies, query strings, stored bodies, raw messages, answers, coordinates or typed text; verify response numeric codes and fixed message categories only'});
  const recorder={event,stop:()=>{if(stopped)return writes;stopped=true;page.off?.('request',onRequest);page.off?.('response',onResponse);page.off?.('requestfailed',onFailed);page.off?.('pageerror',onPageError);append('diagnostic_end',{entries:count,dropped},true);const pending=Promise.allSettled([...businessReads]).then(()=>writes).finally(()=>this.pending.delete(pending));this.pending.add(pending);return pending;}};
  return recorder;
 }
 async flush(){await Promise.allSettled([...this.pending]);return {ioErrors:this.ioErrors};}
}
