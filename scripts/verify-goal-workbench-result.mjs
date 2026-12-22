import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {hash} from '../src/discovery/candidates.mjs';
const [root,pw,url]=process.argv.slice(2),read=async f=>JSON.parse(await fs.readFile(path.join(root,f),'utf8')),start=await read('acceptance/start.json'),dir='runs/'+start.id+'/',record=await read(dir+'status.json'),report=await read(dir+'result.json'),source=await read(dir+'source.json'),capture=await read(dir+'goals/capture.json'),discovery=await read(dir+'discovery-source.json'),checks=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
check('真实表单新搜索与批次一致',record.state==='completed'&&report.scope.runId===start.id&&report.workflowRunId===start.id&&report.discoverySeeds==='fresh_user_search');
check('发现阶段未混入作品采样',discovery.observations.length===0&&discovery.strategyVersion==='discovery-only.1');
check('来源及采集摘要均可重算',report.sourceRunDigest===hash(source)&&report.goalCaptureDigest===hash(capture));
check('独立近期目标20条达到',report.rows[0].statisticsByType.video.sampleCount===20);
check('内容证据与表现队列独立',source.observations.every(w=>!w.sourcePath.includes('/home/search/'))&&capture.rows[0].content.works.length>=2);
check('完整规则已有支持作品',report.rows[0].content.eligibleSupportingWorkCount>=2);
check('基础及详情等待均明确就绪',capture.rows[0].basic.readiness.state==='ready'&&capture.rows[0].content.readiness.every(r=>r.state==='ready'));
check('没有实际业务名单写入或反馈代填',report.businessWrites===0&&report.shortlistConfirmed===false&&!(await fs.readdir(path.join(root,dir))).includes('feedback.json'));
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{await page.goto(url+'/#run='+start.id);await page.locator('#result-link:not([hidden])').waitFor();check('新版入口说明三目标分离',(await page.locator('h1').innerText()).includes('三目标分离'));await page.screenshot({path:path.join(root,'acceptance/workbench.png'),fullPage:true});
 await page.goto(url+'/runs/'+start.id+'/result/');await page.locator('#rows tr').waitFor();check('结果含真实粉丝与20条作品',await page.locator('.bar').count()===20&&!(await page.locator('#rows tr td').nth(2).innerText()).includes('未取得'));check('旧版仍有独立入口',(await page.request.get(url+'/runs/'+start.id+'/result/legacy/')).status()===200);await page.screenshot({path:path.join(root,'acceptance/result.png'),fullPage:true});check('无脚本错误',errors.length===0);
 await fs.writeFile(path.join(root,'acceptance/live-goal-verification.json'),JSON.stringify({checks,errors,runId:start.id,sourceKind:'live_browser_fresh_search',platformCallsDuringVerification:0,businessWrites:0,paidCalls:0},null,2));console.log(JSON.stringify({passed:checks.length,runId:start.id}));
}finally{await browser.close();}
