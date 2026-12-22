import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import {hash} from '../src/discovery/candidates.mjs';
const [out,root,pw]=process.argv.slice(2),info=JSON.parse(await fs.readFile(path.join(root,'server.json'),'utf8')),url=info.url;
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1100}}),checks=[],errors=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);},read=async f=>JSON.parse(await fs.readFile(path.join(root,f),'utf8'));
const state=async()=>{const r=await page.request.get(url+'/api/state');if(!r.ok())throw Error('state_unavailable');return r.json();};
const wait=async(predicate,ms=240000)=>{const start=Date.now();while(Date.now()-start<ms){const result=await predicate();if(result)return result;await new Promise(r=>setTimeout(r,200));}throw Error('verification_wait_timeout');};
const sha=b=>createHash('sha256').update(b).digest('hex');page.on('pageerror',e=>errors.push(e.message));let firstId,childId;
try{
 await page.goto(url);check('新版会话、接续和结束按钮可见',await page.locator('#session-state').count()===1&&await page.locator('#resume').count()===1&&await page.locator('#end-session').count()===1);
 await page.locator('[name=keywords]').fill('Fiona加拿大留学\nPat在加拿大');await page.locator('[name=groups]').fill('留学,留学生');await page.locator('[name=authors]').fill('2');await page.locator('[name=works]').fill('2');await page.locator('[name=minutes]').fill('6');
 await page.locator('#start').click();const started=await wait(async()=>{const s=await state();return s.activeRunId&&s;},15000);firstId=started.activeRunId;
 await fs.writeFile(path.join(out,'real-progress.json'),JSON.stringify({sourceKind:'fresh_workbench_form_search',firstId,startedAt:new Date().toISOString()},null,2));
 console.log(JSON.stringify({started:firstId,sourceKind:'fresh_workbench_form_search'}));
 await wait(async()=>{const s=await state(),r=s.runs.find(r=>r.id===firstId);if(!s.activeRunId)throw Error('real_batch_ended_before_stop_'+r.state+'_'+r.stopReason);let cp;try{cp=await read('runs/'+firstId+'/checkpoint.json');}catch{return false;}return cp.completedIds.length===1&&r.progress.currentCreatorId&&r.progress.currentCreatorId!==cp.completedIds[0];});
 await page.locator('#stop').click();console.log(JSON.stringify({stopClicked:firstId}));
 await wait(async()=>!(await state()).activeRunId,90000);const stopped=(await state()).runs.find(r=>r.id===firstId),parent=await read('runs/'+firstId+'/result.json'),cp=await read('runs/'+firstId+'/checkpoint.json');
 check('真实停止批次保留已完成与未完成作者',stopped.state==='stopped'&&parent.sessionWorkflow.completedIds.length===1&&parent.sessionWorkflow.pendingIds.length===1);
 const frozenFiles=['status.json','result.json','source.json','checkpoint.json','goals/capture.json'],frozen=await Promise.all(frozenFiles.map(async f=>({file:path.join(root,'runs',firstId,f),sha256:sha(await fs.readFile(path.join(root,'runs',firstId,f)))})));
 const originalSession=parent.sessionWorkflow.currentSession;check('停止释放租约但保留同一会话',!(await state()).browserSession.closed&&!(await state()).browserSession.activeLeaseId);
 await page.locator('#resume').waitFor();await wait(()=>page.locator('#resume').isEnabled(),10000);await page.locator('#resume').click();
 const child=await wait(async()=>{const s=await state();return s.runs.find(r=>r.continuation?.parentRunId===firstId);},15000);childId=child.id;check('接续创建独立关联批次，冻结原需求',child.id!==firstId&&child.needDigest===stopped.needDigest&&child.continuation.checkpointDigest===hash(cp));
 await wait(async()=>!(await state()).activeRunId);const finished=(await state()).runs.find(r=>r.id===childId),report=await read('runs/'+childId+'/result.json'),capture=await read('runs/'+childId+'/goals/capture.json');
 check('真实接续完成未完成作者',finished.state==='completed'&&report.sessionWorkflow.pendingIds.length===0&&report.rows.length===2);
 check('搜索、原采集、停止及接续同一实际上下文/页面',report.sessionWorkflow.currentSession.id===originalSession.id&&report.sessionWorkflow.attempts.every(r=>r.browserSession?.id===originalSession.id&&r.browserSession.targetId===originalSession.targetId&&r.browserSession.contextId===originalSession.contextId)&&
  (await read('runs/'+firstId+'/discovery-source.json')).browserSession.id===originalSession.id);
 check('已完成作者只沿用原步骤，没有重采或累加快照',report.sessionWorkflow.selected[cp.completedIds[0]]===cp.selected[cp.completedIds[0]]&&report.sessionWorkflow.attempts.filter(r=>r.creatorId===cp.completedIds[0]).length===1&&capture.rows.length===2);
 let unchanged=true;for(const f of frozen)unchanged&&=sha(await fs.readFile(f.file))===f.sha256;check('原停止批次全部冻结文件保持',unchanged);
 await wait(async()=>{const text=await page.locator('#batch-status').innerText();return text.includes('已完成');},15000);
 check('工作台展示沿用、原步骤和接续步骤',await page.locator('#session-ledger [data-step]').count()===report.sessionWorkflow.attempts.length&&(await page.locator('#session-ledger').innerText()).includes('沿用原批次'));
 await page.screenshot({path:path.join(out,'live-workbench-desktop.png'),fullPage:true});
 await page.goto(url+'/runs/'+childId+'/result/');check('最终对比页有两位作者及独立步骤',await page.locator('#rows tr').count()===2&&await page.locator('.session-ledger [data-step]').count()===report.sessionWorkflow.attempts.length);
 check('不可见播放列没有统计展示',await page.locator('[data-optional-plays]:visible').count()===0);await page.screenshot({path:path.join(out,'live-result-desktop.png'),fullPage:true});
 for(const ref of report.sessionWorkflow.attempts){await page.goto(url+'/runs/'+ref.runId+'/attempts/'+ref.key+'/');check(ref.runId+'/'+ref.key+'原步骤结果可打开',await page.locator('#rows tr').count()===1);}
 await page.goto(url+'/#run='+childId);await page.locator('.session-ledger').waitFor();await page.setViewportSize({width:390,height:844});check('手机工作台无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'live-workbench-mobile.png'),fullPage:true});
 await page.locator('#end-session').click();await wait(async()=>(await state()).browserSession.closed,15000);check('显式结束空闲会话，工作台历史仍可读',(await page.request.get(url+'/api/runs/'+childId+'/result')).ok());
 check('无页面脚本错误',errors.length===0);
 const metrics={};for(const k of ['likes','comments','favorites','shares'])metrics[k]={available:capture.rows.flatMap(r=>r.recent.works).filter(w=>w.metrics[k]?.status==='available').length,total:capture.rows.reduce((n,r)=>n+r.recent.works.length,0)};
 await fs.writeFile(path.join(out,'real-verification.json'),JSON.stringify({sourceKind:'fresh_real_search_stop_and_explicit_continuation',firstId,childId,checks,errors,frozen,metrics,sessionId:originalSession.id,targetId:originalSession.targetId,contextId:originalSession.contextId,paidCalls:0,businessWrites:0},null,2));
 console.log(JSON.stringify({passed:checks.length,firstId,childId,metrics}));
}catch(e){await fs.writeFile(path.join(out,'real-verification-failed.json'),JSON.stringify({firstId,childId,error:e.message,checks,errors,sourceKind:'real_workbench_verification_failure_not_removed'},null,2));await page.screenshot({path:path.join(out,'real-verification-failed.png'),fullPage:true}).catch(()=>{});throw e;}
finally{await browser.close();}
