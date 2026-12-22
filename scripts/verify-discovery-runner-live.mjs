import fs from'node:fs/promises';import path from'node:path';import{createRequire}from'node:module';
const[root,pw,mode='start',keyword='英国 本科 留学']=process.argv.slice(2),info=JSON.parse(await fs.readFile(path.join(root,'server.json'),'utf8'));
const{chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true}),page=await browser.newPage({viewport:{width:1440,height:1000}}),checks=[],errors=[];page.on('pageerror',e=>errors.push(e.message));const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
const out=path.join(root,'acceptance');await fs.mkdir(out,{recursive:true});
try{await page.goto(info.url);check('需求表单可打开',await page.locator('#demand').isVisible());
 if(mode==='start'){
  await page.locator('[name="keywords"]').fill(keyword);await page.locator('[name="authors"]').fill('2');await page.locator('[name="works"]').fill('3');await page.locator('[name="minutes"]').fill('3');
  const response=page.waitForResponse(r=>r.url().endsWith('/api/runs')&&r.request().method()==='POST');await page.locator('#start').click();const started=await response;check('需求表单成功提交',started.status()===202);const data=await started.json();
  await fs.writeFile(path.join(out,'latest-start.json'),JSON.stringify({id:data.id,keyword,need:data.need,createdAt:data.createdAt},null,2));
  await page.waitForFunction(()=>document.getElementById('stop').disabled===false);check('运行时开始按钮被禁用',await page.locator('#start').isDisabled());check('运行时停止可用',await page.locator('#stop').isEnabled());
  await page.screenshot({path:path.join(out,data.id+'-running.png'),fullPage:true});console.log(JSON.stringify({id:data.id,keyword,checks}));
 }else{
  const state=await(await page.request.get(info.url+'/api/state')).json(),completed=state.runs.filter(r=>r.sourceKind==='live_browser'&&r.state==='completed');check('存在至少两轮完成的真实批次',completed.length>=2);
  check('完成的真实需求不同且独立保存',new Set(completed.map(r=>r.need.keywords.join('|'))).size>=2);
  check('完成批次有结果，失败批次保留',completed.every(r=>r.resultDigest)&&state.runs.every(r=>r.id&&r.need));
  const newest=completed[0];await page.locator(`.choose[data-id="${newest.id}"]`).click();await page.waitForFunction(id=>document.getElementById('result-link').href.includes(id),newest.id);
  const report=await(await page.request.get(info.url+'/api/runs/'+newest.id+'/result')).json();check('统一结果与本轮绑定',report.workflowRunId===newest.id&&report.scope.runId===newest.id);
  check('没有自动写入真人反馈',(await(await page.request.get(info.url+'/api/runs/'+newest.id)).json()).feedback.length===0);
  check('反馈区可用但不批准名单',await page.locator('#feedback-section').isVisible()&&report.shortlistConfirmed===false);
  await page.locator('#copy-need').click();check('复制需求不自动启动',await page.locator('[name="keywords"]').inputValue()===newest.need.keywords.join('\n')&&!(await(await page.request.get(info.url+'/api/state')).json()).activeRunId);
  await page.screenshot({path:path.join(out,'workbench-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});check('手机无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'workbench-mobile.png'),fullPage:true});
  const resultPage=await browser.newPage();await resultPage.goto(info.url+'/runs/'+newest.id+'/result/');check('可从工作台打开统一结果',await resultPage.locator('#comparison tbody tr').count()===report.candidateCount);await resultPage.screenshot({path:path.join(out,'latest-result.png')});await resultPage.close();
  await fs.writeFile(path.join(out,'live-verification.json'),JSON.stringify({checks,errors,runs:state.runs.map(r=>({id:r.id,need:r.need,state:r.state,sourceKind:r.sourceKind}))},null,2));console.log(JSON.stringify({checks}));
 }
 check('无页面脚本错误',errors.length===0);
}finally{await browser.close();}

