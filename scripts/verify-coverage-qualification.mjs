import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';
const [root,pw,url]=process.argv.slice(2),report=JSON.parse(await fs.readFile(path.join(root,'report.json'),'utf8')),checks=[],errors=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
check('7账号比较保留独立来源且同一项目',report.rows.length===7&&report.rows.every(r=>r.originalScope.projectId===report.scope.projectId&&r.originalReportDigest));
check('4账号取得20条近期视频',report.rows.filter(r=>r.statisticsByType.video.sampleCount===20).length===4);
check('播放未验证时不能标为整体达标',report.rows.every(r=>r.dataFitness.allRequiredMetricsSatisfied===false));
check('两份旧快照按明确规则保留替代引用',report.snapshotResolutions.length===2&&report.snapshotResolutions.every(r=>r.retainedAlternative&&r.selected));
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
try{await page.goto(url);await page.locator('#rows tr').first().waitFor();check('页面显示7账号及未达标状态',await page.locator('#rows tr').count()===7&&(await page.locator('#rows').innerText()).includes('播放数据 尚未达标'));
 await page.selectOption('#readiness','ready_for_review');check('基础内容互动可复核筛选准确',await page.locator('#rows tr').count()===report.rows.filter(r=>r.dataFitness.state==='ready_for_review').length);
 await page.selectOption('#readiness','replace_candidate');check('近期不足账号进入替代队列',await page.locator('#rows tr').count()===report.rows.filter(r=>r.dataFitness.state==='replace_candidate').length);
 await page.selectOption('#readiness','loading_pending');check('加载未完成独立空态',await page.locator('#empty').isVisible());await page.locator('#reset').click();check('重置恢复全部账号',await page.locator('#rows tr').count()===7);
 await page.screenshot({path:path.join(root,'desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});check('手机无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(root,'mobile.png'),fullPage:true});check('无页面脚本错误',errors.length===0);check('没有名单确认或付费执行入口',await page.getByRole('button',{name:/确认名单|付费调用/}).count()===0);await fs.writeFile(path.join(root,'verification.json'),JSON.stringify({checks,errors,businessWrites:0,paidCalls:0},null,2));console.log(JSON.stringify({passed:checks.length}));
}finally{await browser.close();}
