import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {buildTriagePreview} from '../src/discovery/triage-preview.mjs';import {startTriagePreview} from '../scripts/lib/triage-preview-server.mjs';
import http from 'node:http';
const sourceFile=fileURLToPath(new URL('../docs/assessment/data/public-match-20261203.json',import.meta.url));
async function fixture(){const root=await fs.mkdtemp(path.join(os.tmpdir(),'triage-preview-'));const source=await fs.readFile(sourceFile,'utf8');const run=(file,args)=>{const r=spawnSync(process.execPath,[fileURLToPath(new URL(`../scripts/${file}`,import.meta.url)),...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);};run('evaluate-public-match.mjs',['--observations',sourceFile,'--out-dir',path.join(root,'eval')]);run('triage-public-match.mjs',['--evaluation',path.join(root,'eval/evaluation.json'),'--observations',sourceFile,'--out-dir',path.join(root,'triage')]);const reportFile=path.join(root,'triage/triage.json');return {root,source,reportFile,report:JSON.parse(await fs.readFile(reportFile,'utf8'))};}
test('preview binds public source, author, project and no-execution fields before exposing a read model',async()=>{
 const f=await fixture(),model=buildTriagePreview(f.report,f.source);assert.equal(model.creatorCount,11);assert.equal(model.workCount,32);assert.equal(model.executionAllowed,false);assert.equal(model.queries.flatMap(q=>q.candidates).length,33);
 for(const change of ['source','owner','scope','execute','approve']){const bad=structuredClone(f.report);if(change==='source')bad.sourceSha256='bad';if(change==='owner')bad.queries[0].triage.results[0].works[0].workId='foreign';if(change==='scope')bad.queries[1].triage.scope.projectId='foreign';if(change==='execute')bad.queries[0].triage.results[0].plan.executionAllowed=true;if(change==='approve')bad.queries[0].triage.results[0].shortlistConfirmed=true;assert.throws(()=>buildTriagePreview(bad,f.source),change);}
});
test('isolated loopback server serves exact read-only assets, rejects cross-origin/host, and never exposes files',async()=>{
 const f=await fixture(),p=await startTriagePreview({reportFile:f.reportFile,outDir:path.join(f.root,'preview')});try{
 const page=await fetch(p.origin);assert.equal(page.status,200);assert.ok(page.headers.get('content-security-policy').includes("form-action 'none'"));const data=await fetch(p.origin+'/data.json');assert.equal((await data.json()).version,'triage-preview.1');
 assert.equal((await fetch(p.origin+'/data.json',{method:'POST'})).status,405);assert.equal((await fetch(p.origin+'/data.json',{headers:{origin:'https://example.com'}})).status,403);assert.equal(await new Promise((resolve,reject)=>{http.get(p.origin+'/data.json',{headers:{host:'example.com'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);}),403);
 for(const pathname of ['/status.json','/../AGENTS.md','/data.json?path=secrets','/stop.request'])assert.equal((await fetch(p.origin+pathname)).status,404);
 assert.equal((await fetch(p.origin+'/data.json',{method:'HEAD'})).status,200);assert.equal(await(await fetch(p.origin+'/data.json',{method:'HEAD'})).text(),'');
 }finally{await p.close();}
 assert.equal(JSON.parse(await fs.readFile(path.join(f.root,'preview/status.json'),'utf8')).state,'stopped');
});
