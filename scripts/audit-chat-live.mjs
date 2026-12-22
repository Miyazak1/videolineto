import fs from 'node:fs/promises';
import path from 'node:path';
import {zstdDecompressSync} from 'node:zlib';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const args=parseOptions(process.argv.slice(2),['--isolation-manifest','--session-log','--out-dir']);
const m=loadIsolation(args['--isolation-manifest']),file=path.resolve(args['--session-log']),out=path.resolve(args['--out-dir']);
if(!within(file,path.join(m.hostHome,'sessions'))||!within(out,m.reportsRoot))throw Error('explicit isolated session and evidence directory required');
const raw=await fs.readFile(file),events=zstdDecompressSync(raw).toString().trim().split('\n').map(line=>JSON.parse(line));
if(events[0].type!=='session'||events[0].cwd!==m.runRoot)throw Error('isolated native session header required');
const calls=new Map(),usage=[];
for(const event of events){
 if(event.type==='assistant/message'&&event.data.usage)usage.push({seq:event.seq,time:event.time,...event.data.usage});
 if(event.type==='tool/call'){
  let input;try{const args=JSON.parse(event.data.arguments);input=JSON.parse(args.input);}catch{input={parseError:true};}
  calls.set(event.data.callId,{callId:event.data.callId,seq:event.seq,time:event.time,name:event.data.name,input});
 }
 if(event.type==='tool/result'){
  const message=event.data.message,call=calls.get(message.toolCallId);if(!call)continue;
  let returned;try{returned=JSON.parse(message.content.filter(x=>x.type==='text').map(x=>x.text).join(''));}catch{returned={parseError:true};}
  call.result={seq:event.seq,time:event.time,isError:message.isError,returned};
 }
}
const tools=[...calls.values()],allowed=['start','progress','results','stop'].map(a=>'media_ops_search_'+a),taskIds=[...new Set(tools.map(t=>t.result?.returned?.value?.taskId).filter(Boolean))],tasks=[];
for(const id of taskIds){
 if(!/^run_[a-f0-9]{32}$/.test(id))throw Error('invalid durable task ID');
 const record=JSON.parse(await fs.readFile(path.join(m.dataRoot,'runs',id,'status.json'),'utf8'));let result=null;
 if(record.resultDigest){const report=JSON.parse(await fs.readFile(path.join(m.dataRoot,'runs',id,'result.json'),'utf8'));result={digestMatches:hash(report)===record.resultDigest,candidateCount:report.candidateCount};}
 tasks.push({id,state:record.state,phase:record.phase,requestId:record.submission?.requestId,needDigest:record.needDigest,resultDigest:record.resultDigest,createdAt:record.createdAt,finishedAt:record.finishedAt,stopReason:record.stopReason,cancelRequested:record.cancelRequested,businessWrites:record.businessWrites,paidCalls:record.paidCalls,shortlistConfirmed:record.shortlistConfirmed,result});
}
const totals={};for(const row of usage)for(const key of ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens'])totals[key]=(totals[key]??0)+(row[key]??0);
const successfulResults=tools.filter(t=>t.name==='media_ops_search_results'&&t.result?.returned?.ok&&t.result.returned.value.candidates?.length>0);
const starts=tools.filter(t=>t.name==='media_ops_search_start'&&t.result?.returned?.ok),repeated=starts.filter((t,i)=>starts.slice(0,i).some(p=>p.input.requestId===t.input.requestId));
const audit={version:'chat-live-audit.1',sessionId:events[0].id,sessionLog:file,generatedAt:new Date().toISOString(),modelResponsesWithUsage:usage.length,usageTotals:totals,checks:{onlyFourPluginTools:tools.every(t=>allowed.includes(t.name)),allFourActionsCalled:allowed.every(name=>tools.some(t=>t.name===name)),durableTasksWithoutBusinessWrites:tasks.every(t=>t.businessWrites===0&&!t.shortlistConfirmed),positiveResultRead:successfulResults.length>0,resultDigestVerification:tasks.every(t=>!t.result||t.result.digestMatches),stoppedTaskSaved:tasks.some(t=>t.state==='stopped'&&t.cancelRequested),idempotentRepeatedChatStart:repeated.length>0&&repeated.every(t=>starts.filter(p=>p.input.requestId===t.input.requestId).every(p=>p.result.returned.value.taskId===t.result.returned.value.taskId))},tasks,tools,usage};
await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'chat-live-audit.json'),JSON.stringify(audit,null,2));console.log(JSON.stringify({sessionId:audit.sessionId,checks:audit.checks,usageTotals:totals,modelResponsesWithUsage:usage.length,tasks:audit.tasks,output:path.join(out,'chat-live-audit.json')}));
