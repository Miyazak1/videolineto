import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs/promises';import os from'node:os';import path from'node:path';
import{MediaService}from'../src/service.mjs';import{startDiscoveryRunnerServer}from'../scripts/lib/discovery-runner-server.mjs';import{discoveryRunnerPage}from'../scripts/lib/discovery-runner-page.mjs';
const need={keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],excludedTerms:[]},maxAuthors:1,maxWorks:2,maxMinutes:1,maxNavigations:4};
test('workbench script parses and feedback cannot be a business approval action',()=>{const html=discoveryRunnerPage('fixed'),script=html.match(/<script>([\s\S]*?)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));assert.match(html,/不批准名单/);assert.ok(!html.includes('name="profile"'));});
test('same-origin token, input bounds, route whitelist and batch API use the common service',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'discovery-server-')),service=await MediaService.openDiscoveryTrials({root,adapter:async()=>({state:'empty',stopReason:'no_candidates',sourceKind:'synthetic'})}),app=await startDiscoveryRunnerServer(service);
 try{const home=await(await fetch(app.url)).text(),token=home.match(/const token="([a-f0-9]+)"/)[1],headers={'content-type':'application/json','x-run-token':token,origin:app.url};
  assert.equal((await fetch(app.url+'/api/runs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(need)})).status,403);
  assert.equal((await fetch(app.url+'/api/runs',{method:'POST',headers:{...headers,origin:'https://other.example'},body:JSON.stringify(need)})).status,403);
  assert.equal((await fetch(app.url+'/api/runs',{method:'POST',headers,body:'{'})).status,400);
  assert.equal((await fetch(app.url+'/api/runs',{method:'POST',headers,body:JSON.stringify({...need,profile:'other'})})).status,400);
  assert.equal((await fetch(app.url+'/api/runs',{method:'POST',headers,body:'x'.repeat(40000)})).status,413);
  const r=await fetch(app.url+'/api/runs',{method:'POST',headers,body:JSON.stringify(need)});assert.equal(r.status,202);const data=await r.json();await service.active?.promise;
  assert.equal((await(await fetch(app.url+'/api/state')).json()).runs[0].id,data.id);
  assert.equal((await fetch(app.url+'/source.json')).status,404);assert.equal((await fetch(app.url+'/api/runs/run_bad')).status,404);assert.equal((await fetch(app.url+'/api/runs/'+data.id+'/result')).status,404);
  assert.equal((await fetch(app.url+'/api/runs/'+data.id+'/stop',{method:'POST',headers,body:'{}'})).status,200);assert.equal(service.record(data.id).state,'empty');
 }finally{await app.close();}
});
