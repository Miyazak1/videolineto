import fs from 'node:fs/promises';import path from 'node:path';import {createRequire}from'node:module';
const[out,pw,mode]=process.argv.slice(2),info=JSON.parse(await fs.readFile(path.join(out,'server.json'),'utf8'));
const{chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}}),checks=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
try{
 await page.goto(info.url);check('需求表单可打开',await page.locator('#need').isVisible());
 if(mode==='start'){
  await page.locator('[name="authors"]').fill('3');await page.locator('[name="works"]').fill('6');
  await page.locator('#start').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('状态：'),{timeout:15000});
  check('真实需求经表单提交',!(await page.locator('#error').innerText()));
 }
 await page.waitForTimeout(1000);const status=await(await page.request.get(info.url+'/status')).json();
 check('独立运行作用域',status.run?.scope.projectId==='isolated_search_trial');
 check('排除历史16个作者',status.run.excludedHistoricalCreatorIds.length===16);
 check('同一时刻只运行一轮',await page.locator('#start').isDisabled()===status.active);
 check('无业务名单写入',status.run.businessWrites===0&&status.run.paidCalls===0);
 const foreign=await page.request.post(info.url+'/runs',{data:{}});check('拒绝无授权来源请求',foreign.status()===403);
 check('页面无脚本错误',errors.length===0);
 await page.screenshot({path:path.join(out,mode==='start'?'form.png':'results-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,mode==='start'?'form-mobile.png':'results-mobile.png'),fullPage:true});
 check('移动端无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await fs.writeFile(path.join(out,'ui-'+mode+'.json'),JSON.stringify({checks,errors,runState:status.run.state,active:status.active},null,2));console.log(JSON.stringify({checks,state:status.run.state}));
}finally{await browser.close();}
