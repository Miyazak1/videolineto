import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {loadIsolation,canonicalPath} from './lib/isolation.mjs';
import {readDeepSeekEnv} from './lib/deepseek-env.mjs';
const m=loadIsolation(process.env.MEDIA_ISOLATION_MANIFEST,{workspaceRoot:fileURLToPath(new URL('../',import.meta.url))});
if(canonicalPath(process.env.DSH_HOME)!==canonicalPath(m.hostHome))throw Error('isolated home required');
// No-model native probes opt out explicitly. Model launches use the user's .env,
// resolved from this script rather than the isolated profile's working directory.
if(process.env.MEDIA_MODEL_DISABLED==='1')delete process.env.DEEPSEEK_API_KEY;
else process.env.DEEPSEEK_API_KEY=await readDeepSeekEnv(process.env.MEDIA_MODEL_ENV_REF??fileURLToPath(new URL('../.env',import.meta.url)));
// Metadata only: never record headers, credentials, prompts or response bodies.
if(process.env.MEDIA_MODEL_DISABLED!=='1'&&process.send){
 const originalFetch=globalThis.fetch;let ordinal=0;
 globalThis.fetch=async function(input,init){
  let url;try{url=new URL(typeof input==='string'||input instanceof URL?input:input.url);}catch{return originalFetch.call(this,input,init);}
  if(url.origin!=='https://api.deepseek.com')return originalFetch.call(this,input,init);
  const id=++ordinal,startedAt=new Date().toISOString(),method=init?.method??input.method??'GET';
  const record={ordinal:id,method,path:url.pathname,startedAt};
  process.send?.({id:'provider',nonce:process.env.MEDIA_HOST_NONCE,value:{...record,event:'start'}});
  try{const response=await originalFetch.call(this,input,init);process.send?.({id:'provider',nonce:process.env.MEDIA_HOST_NONCE,value:{...record,event:'headers',status:response.status,at:new Date().toISOString()}});return response;}
  catch(e){process.send?.({id:'provider',nonce:process.env.MEDIA_HOST_NONCE,value:{...record,event:'network_error',at:new Date().toISOString()}});throw e;}
 };
}
const {runCli}=await import(pathToFileURL(path.join(m.dependencies.runtimeRoot,'node_modules/@deepseek-ai/dsh/lib/bin.js')).href);
await runCli({packageManager:{command:process.execPath,args:['E:/DSH/resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs']}});
