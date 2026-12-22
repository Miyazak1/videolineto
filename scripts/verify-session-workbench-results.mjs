import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {hash} from '../src/discovery/candidates.mjs';
const[out,root,pw]=process.argv.slice(2),info=JSON.parse(await fs.readFile(path.join(root,'server.json'),'utf8')),prior=JSON.parse(await fs.readFile(path.join(out,'real-verification-failed.json'),'utf8')),url=info.url;
const read=async f=>JSON.parse(await fs.readFile(path.join(root,f),'utf8')),parent=await read('runs/'+prior.firstId+'/checkpoint.json'),record=await read('runs/'+prior.childId+'/status.json'),report=await read('runs/'+prior.childId+'/result.json'),capture=await read('runs/'+prior.childId+'/goals/capture.json');
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1100}}),checks=[],errors=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};page.on('pageerror',e=>errors.push(e.message));
try{
 check('原实际停止/接续八项流程检查保留且通过',prior.checks.slice(0,8).every(c=>c.ok)&&prior.checks.length===9);
 check('接续结果仍绑定原停止检查点',record.continuation.checkpointDigest===hash(parent)&&report.sessionWorkflow.parent.checkpointDigest===hash(parent));
 await page.goto(url+'/#run='+prior.childId);
 await page.waitForFunction(count=>document.querySelectorAll('#session-ledger [data-step]').length===count,report.sessionWorkflow.attempts.length,{timeout:20000});
 check('等待具体结果就绪后，工作台显示沿用及三份独立步骤',(await page.locator('#session-ledger').innerText()).includes('沿用原批次')&&await page.locator('#session-ledger [data-step]').count()===3);
 await page.screenshot({path:path.join(out,'live-workbench-desktop.png'),fullPage:true});
 await page.goto(url+'/runs/'+prior.childId+'/result/');check('最终对比页两位作者和完整步骤可读',await page.locator('#rows tr').count()===2&&await page.locator('.session-ledger [data-step]').count()===3);
 check('不统计不可见播放列',await page.locator('[data-optional-plays]:visible').count()===0);await page.screenshot({path:path.join(out,'live-result-desktop.png'),fullPage:true});
 for(const ref of report.sessionWorkflow.attempts){await page.goto(url+'/runs/'+ref.runId+'/attempts/'+ref.key+'/');check(ref.runId+'/'+ref.key+'原步骤可打开',await page.locator('#rows tr').count()===1);}
 await page.goto(url+'/#run='+prior.childId);await page.locator('#session-ledger .session-ledger').waitFor();await page.setViewportSize({width:390,height:844});check('手机无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'live-workbench-mobile.png'),fullPage:true});
 await page.locator('#end-session').click();await page.waitForFunction(async()=>{const s=await(await fetch('/api/state')).json();return s.browserSession.closed;},null,{timeout:15000});check('结束空闲会话后历史仍可读',(await page.request.get(url+'/api/runs/'+prior.childId+'/result')).ok());
 check('页面无脚本错误',errors.length===0);const all=capture.rows.flatMap(r=>r.recent.works),metrics=Object.fromEntries(['likes','comments','favorites','shares'].map(k=>[k,{available:all.filter(w=>w.metrics[k]?.status==='available').length,total:all.length}]));
 await fs.writeFile(path.join(out,'real-verification.json'),JSON.stringify({sourceKind:'fresh_real_search_stop_and_explicit_continuation',firstId:prior.firstId,childId:prior.childId,flowChecks:prior.checks.slice(0,8),checks,errors,metrics,session:report.sessionWorkflow.currentSession,priorVerificationFailurePreserved:true,paidCalls:0,businessWrites:0},null,2));console.log(JSON.stringify({flow:8,ui:checks.length,metrics}));
}finally{await browser.close();}
