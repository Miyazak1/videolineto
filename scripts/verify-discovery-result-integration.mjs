import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {MediaService} from '../src/service.mjs';
import {startDiscoveryRunnerServer} from './lib/discovery-runner-server.mjs';
import {saveDiscoveryRunArtifacts} from './lib/discovery-run-artifacts.mjs';
const [root,pw,savedResult]=process.argv.slice(2);
await fs.mkdir(root);const frozen=JSON.parse(await fs.readFile(savedResult,'utf8'));
const need={...frozen.need,keywords:['completed']},checks=[],errors=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
let calls=0;
const adapter=async({id,need})=>{calls++;const state=need.keywords[0],report=structuredClone(frozen);report.scope={...report.scope,projectId:'synthetic_result_integration',runId:id};report.need=need;report.sourceKind='synthetic';report.workflowState='completed';
 if(state==='empty'){report.rows=[];report.candidateCount=0;report.counts={};report.ownershipCovered=0;}
 await saveDiscoveryRunArtifacts(path.join(root,'runs',id),report);
 return{state,report,stopReason:state==='needs_attention'?'login_prompt':'synthetic_fixture',sourceKind:'synthetic'};};
let service=await MediaService.openDiscoveryTrials({root,adapter}),app=await startDiscoveryRunnerServer(service);
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});
page.on('pageerror',e=>errors.push(e.message));const runs={};
try{
 for(const state of ['completed','stopped','needs_attention','failed','empty']){const r=await service.start({...need,keywords:[state]});await service.active?.promise;runs[state]=r.id;}
 const full=runs.completed,other=frozen.rows[1].candidateId,base=id=>app.url+'/runs/'+id+'/result/';
 await page.goto(app.url+'/#run='+full);await page.locator('#result-link:not([hidden])').waitFor();
 check('工作台默认新版和旧版链接同批',await page.locator('#result-link').getAttribute('href')==='/runs/'+full+'/result/'&&await page.locator('#legacy-result-link').getAttribute('href')==='/runs/'+full+'/result/legacy/');
 await page.goto(base(full)+'#candidate='+other);await page.locator('#detail h2').waitFor();
 check('新版恢复所选博主',await page.locator('#detail h2').innerText()===frozen.rows[1].name);
 check('合成资料没有冒充平台验收',(await page.locator('body').innerText()).includes('合成验收资料'));
 await page.locator('#legacy-link').click();await page.locator('#candidate-list').waitFor();
 check('新版切旧版保留候选',await page.locator('.detail:visible').getAttribute('data-id')===other);
 await page.locator('#new-result-link').click();await page.locator('#detail h2').waitFor();
 check('旧版切新版保留候选',await page.locator('#detail h2').innerText()===frozen.rows[1].name);
 await page.locator('#workbench-link').click();await page.locator('#feedback-section').waitFor();
 check('返回反馈定位原批次和所选博主',await page.locator('#candidate').inputValue()===other&&(await page.locator('#result-link').getAttribute('href')).includes(full));
 await page.locator('#note').fill('合成验收反馈，不是实际人员判断');await page.locator('#save-feedback').click();await page.waitForFunction(()=>document.getElementById('feedback-message').textContent.includes('已保存'));
 const feedback=(await service.detail(full)).feedback;check('反馈仍绑定原版本且不写业务名单',feedback.length===1&&feedback[0].candidateId===other&&feedback[0].resultDigest===service.record(full).resultDigest&&feedback[0].shortlistConfirmed===false);
 await page.locator('.choose[data-id="'+runs.stopped+'"]').click();await page.waitForFunction(id=>document.getElementById('result-link').href.includes(id),runs.stopped);
 check('换批次不携带旧反馈',(await service.detail(runs.stopped)).feedback.length===0&&await page.locator('#note').inputValue()==='');
 for(const state of ['stopped','needs_attention','failed']){await page.goto(base(runs[state]));await page.locator('#partial-banner').waitFor();check(state+'依据业务状态标记部分结果',(await page.locator('#partial-banner').innerText()).includes('部分结果'));await page.goto(base(runs[state])+'legacy/');check(state+'旧版仍标记部分结果',(await page.locator('body').innerText()).includes('部分结果'));}
 await page.goto(base(runs.empty));check('空结果页面可用且无旧详情',await page.locator('#empty').isVisible()&&!await page.locator('#detail').isVisible());
 const a=await(await fetch(base(full)+'report.json')).json(),b=await(await fetch(base(full)+'legacy/report.json')).json();check('新旧版读取完全相同的结果',JSON.stringify(a)===JSON.stringify(b));
 const offline=await fs.readFile(path.join(root,'runs',full,'comparison.html'),'utf8'),legacy=await fs.readFile(path.join(root,'runs',full,'result.html'),'utf8');check('新批次保存双版离线产物',offline.includes('博主对比')&&offline.includes('href="result.html"')&&legacy.includes('博主候选统一结果'));
 // Exercise a new batch through the actual form, rather than just seeding history.
 await page.goto(app.url);await page.locator('[name="keywords"]').fill('completed');const pending=page.waitForResponse(r=>r.url().endsWith('/api/runs')&&r.request().method()==='POST');await page.locator('#start').click();const response=await pending;const created=await response.json();await page.waitForFunction(id=>document.getElementById('result-link').href.includes(id)&&!document.getElementById('result-link').hidden,created.id);
 check('后续表单新批次自动链接新版',response.status()===202&&created.id!==full);
 await page.goto(base(created.id));await page.locator('#comparison').waitFor();check('新批次无需手工导出即有作品图',await page.locator('#rows tr').count()===frozen.rows.length);
 await page.screenshot({path:path.join(root,'integrated-result.png'),fullPage:true});
 const before=calls;await app.close();service=await MediaService.openDiscoveryTrials({root,adapter});app=await startDiscoveryRunnerServer(service);await page.goto(base(full)+'#candidate='+other);await page.locator('#detail h2').waitFor();
 check('重启恢复双版历史且不重采集',calls===before&&(await service.detail(full)).feedback.length===1&&(await fetch(base(full)+'legacy/')).status===200);
 check('无脚本错误',errors.length===0);
 await fs.writeFile(path.join(root,'verification.json'),JSON.stringify({checks,errors,sourceKind:'synthetic_control_flow_using_saved_public_snapshot',realPlatformCalls:0,realFeedbackWrites:0},null,2));console.log(JSON.stringify({checks}));
}finally{await browser.close();await app.close();}
