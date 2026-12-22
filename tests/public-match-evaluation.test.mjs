import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../scripts/evaluate-public-match.mjs',import.meta.url)),fixture=fileURLToPath(new URL('../docs/assessment/data/public-match-20261203.json',import.meta.url));
const run=(source,out)=>spawnSync(process.execPath,[cli,'--observations',source,'--out-dir',out],{encoding:'utf8'});
test('frozen real observations replay offline, remain Agent development judgments and preserve unknown recommendations',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'public-match-eval-'));const a=path.join(root,'first'),b=path.join(root,'second');
 const result=run(fixture,a);assert.equal(result.status,0,result.stderr);assert.equal(run(fixture,b).status,0);
 assert.equal(await fs.readFile(path.join(a,'evaluation.json'),'utf8'),await fs.readFile(path.join(b,'evaluation.json'),'utf8'));
 const r=JSON.parse(await fs.readFile(path.join(a,'evaluation.json'),'utf8'));assert.equal(r.creatorCount,11);assert.equal(r.workCount,32);assert.equal(r.platformAcceptance,'not_verified');assert.equal(r.network.socketAttempts,0);assert.equal(r.network.fetchAttempts,0);
 assert.ok(r.queries.every(q=>q.variants.every(v=>v.quality.precisionAtK===null&&v.quality.trialGate==='not_eligible_source_or_split')));
 const fitness=r.queries.find(q=>q.queryId==='fitness').variants.at(-1).quality;assert.equal(fitness.unjudgedCount,1);assert.equal(fitness.precisionOnReturned,null);
 const annotation=JSON.parse(await fs.readFile(path.join(a,'human-review-template.json'),'utf8'));assert.ok(annotation.queries.every(q=>q.judgments.every(j=>j.relevant===null)));assert.ok(!JSON.stringify(annotation).includes('score'));assert.notEqual(run(fixture,a).status,0);
});
test('captured work URL mismatch fails before writing evaluation output',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'public-match-bad-')),s=JSON.parse(await fs.readFile(fixture,'utf8'));s.observations[0].url='https://www.bilibili.com/video/BVwrong/';const source=path.join(root,'input.json'),out=path.join(root,'output');await fs.writeFile(source,JSON.stringify(s));assert.notEqual(run(source,out).status,0);await assert.rejects(fs.stat(out));
});
