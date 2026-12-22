import fs from'node:fs/promises';import path from'node:path';import{createRequire}from'node:module';
const[root,pw]=process.argv.slice(2),info=JSON.parse(await fs.readFile(path.join(root,'server.json'),'utf8')),{chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true}),page=await browser.newPage({viewport:{width:1440,height:1000}}),checks=[],check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
async function untilState(predicate,ms=30000){const end=Date.now()+ms;while(Date.now()<end){const state=await(await page.request.get(info.url+'/api/state')).json();if(predicate(state))return state;await page.waitForTimeout(250);}throw Error('state_wait_timeout');}
try{await page.goto(info.url);const before=await(await page.request.get(info.url+'/api/state')).json();
 if(!await page.locator('#login-help').evaluate(e=>e.open))await page.locator('#login-help summary').click();await page.locator('#login').click();
 await untilState(s=>s.loginReady);
 check('实际专用浏览器窗口可打开',true);check('登录窗口打开时禁止采集',await page.locator('#start').isDisabled());
 check('打开登录窗口不启动批次',(await(await page.request.get(info.url+'/api/state')).json()).runs.length===before.runs.length);
 await page.locator('#close-login').click();await untilState(s=>!s.loginOpen);await page.waitForFunction(()=>document.getElementById('start').disabled===false);check('可关闭本任务登录窗口',true);
 await page.locator('[name="keywords"]').fill('英国 本科 留学');await page.locator('[name="authors"]').fill('1');await page.locator('[name="works"]').fill('2');await page.locator('[name="minutes"]').fill('2');
 const pending=page.waitForResponse(r=>r.url().endsWith('/api/runs')&&r.request().method()==='POST');await page.locator('#start').click();const created=await(await pending).json();
 await untilState(s=>(s.runs.find(r=>r.id===created.id)?.progress.accounts??0)>=1,60000);
 await page.locator('#stop').click();await untilState(s=>s.runs.find(r=>r.id===created.id)?.state==='stopped');
 const detail=await(await page.request.get(info.url+'/api/runs/'+created.id)).json();check('实际采集中停止保持停止状态',detail.record.state==='stopped'&&detail.record.stopReason==='cancelled');check('停止后部分资料已保存',Boolean(detail.record.resultDigest));check('没有把停止标为成功',detail.record.state!=='completed');check('没有真人反馈被自动写入',detail.feedback.length===0);
 await fs.writeFile(path.join(root,'acceptance','live-controls.json'),JSON.stringify({checks,runId:created.id,sourceKind:'live_browser',credentialsEntered:false,securityChallengeSolved:false},null,2));await page.screenshot({path:path.join(root,'acceptance','stopped-run.png'),fullPage:true});console.log(JSON.stringify({checks,runId:created.id}));
}finally{await browser.close();}
