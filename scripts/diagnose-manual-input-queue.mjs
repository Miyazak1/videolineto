import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest']),m=loadIsolation(o['--isolation-manifest']);
if(m.runId!=='durable-chat-live-20261208-15')throw Error('explicit diagnostic scope required');
const source=await fs.readFile('src/search-sidebar-client.jsx','utf8'),line=source.split('\n').find(l=>l.trim().startsWith('const input=event=>'));
if(!line||line.includes('trace'))throw Error('this baseline probe requires the original uninstrumented queue');
const factory=new Function('queue','call','generation','identity','setError',line+';return input;');
const cases=[];
for(const transportMs of [15,80]){
 const queue={current:Promise.resolve()},delivered=[],errors=[],start=performance.now();
 const enqueue=factory(queue,async(command,{event})=>{const dispatch=performance.now()-start;await delay(transportMs);delivered.push({action:event.action,dispatchedMs:dispatch,deliveredMs:performance.now()-start});},{current:'controlled'},'controlled',e=>errors.push(e));
 enqueue({action:'down',x:1,y:1});for(let i=0;i<20;i++){await delay(40);enqueue({action:'move',x:2+i,y:2});}const physicalReleaseMs=performance.now()-start;enqueue({action:'up',x:24,y:2});await queue.current;
 const release=delivered.at(-1);cases.push({controlledTransportDelayMs:transportMs,physicalReleaseMs,forwardedReleaseMs:release.deliveredMs,releaseLagMs:release.deliveredMs-physicalReleaseMs,events:delivered.length,orderPreserved:delivered[0].action==='down'&&release.action==='up',errors,delivered});
}
const report={at:new Date().toISOString(),source:'actual current ManualPanel enqueue function executed locally with controlled async transport; no browser or platform request',sourceLine:line.trim(),sourceSha256:createHash('sha256').update(source).digest('hex'),cases,rootCauseOfPlatformErrorProven:false};
await fs.writeFile(path.join(m.reportsRoot,'input-queue-baseline-01.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({cases:cases.map(({delivered,...c})=>c),platformRootCauseProven:false}));
