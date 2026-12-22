import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const [out,pw,url]=process.argv.slice(2),state=await(await fetch(url+'/api/state')).json();
const checks=[],errors=[],mutations=[];const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()!=='GET')mutations.push(r.url());});
try{
 check('真实工作台空闲无自动重采集',!state.activeRunId&&!state.loginOpen);
 const records=[];for(const record of state.runs.filter(r=>r.resultDigest)){
  const base=url+'/runs/'+record.id+'/result/',report=await(await fetch(base+'report.json')).json();records.push({record,report});await page.goto(base);await page.locator('#comparison').waitFor();
  check(record.id+'新版数量一致',await page.locator('#rows tr').count()===report.rows.length);
  check(record.id+'部分状态一致',await page.locator('#partial-banner').count()===(['completed','empty'].includes(record.state)?0:1));
  check(record.id+'旧版可访问',(await fetch(base+'legacy/')).status===200);
  const old=await(await fetch(base+'legacy/report.json')).json();check(record.id+'新旧同一快照',JSON.stringify(old)===JSON.stringify(report));
 }
 const target=records.find(({record,report})=>record.state==='completed'&&report.rows.some(r=>r.statistics.sampleCount>0));const {record,report}=target,candidate=report.rows.find(r=>r.statistics.sampleCount>0);
 await page.goto(url+'/#run='+record.id);await page.locator('#result-link:not([hidden])').waitFor();check('工作台显示双入口',await page.locator('#legacy-result-link').isVisible());
 await page.goto(url+'/runs/'+record.id+'/result/#candidate='+candidate.candidateId);await page.locator('#detail h2').waitFor();check('真实候选链接定位准确',await page.locator('#detail h2').innerText()===candidate.name);check('真实图表有效数准确',await page.locator('.bar').count()===candidate.statistics.metrics.likes.validCount);
 await page.locator('#legacy-link').click();await page.locator('#candidate-list').waitFor();check('真实旧版保留候选',await page.locator('.detail:visible').getAttribute('data-id')===candidate.candidateId);await page.locator('#new-result-link').click();await page.locator('#detail h2').waitFor();
 await page.locator('#workbench-link').click();await page.locator('#feedback-section').waitFor();check('真实返回反馈定位候选但不提交',await page.locator('#candidate').inputValue()===candidate.candidateId);await page.screenshot({path:path.join(out,'workbench.png'),fullPage:true});
 await page.goto(url+'/runs/'+record.id+'/result/#candidate='+candidate.candidateId);await page.locator('#detail h2').waitFor();await page.screenshot({path:path.join(out,'result-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});check('真实集成手机版无整页溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'result-mobile.png'),fullPage:true});
 check('无页面错误',errors.length===0);check('全程只读无真实反馈提交',mutations.length===0);
 await fs.writeFile(path.join(out,'live-verification.json'),JSON.stringify({checks,errors,mutations,runCount:records.length,url,platformCalls:0,businessWrites:0,feedbackWrites:0,sourceKind:'saved_live_browser_results'},null,2));console.log(JSON.stringify({passed:checks.length,runCount:records.length,targetRun:record.id}));
}finally{await browser.close();}
