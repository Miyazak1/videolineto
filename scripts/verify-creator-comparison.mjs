import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {comparisonModel} from './lib/creator-comparison-page.mjs';
const [out,pw,url]=process.argv.slice(2),report=JSON.parse(await fs.readFile(path.join(out,'report.json'),'utf8')),model=comparisonModel(report);
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1050}}),checks=[],errors=[],requests=[];
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push({url:r.url(),method:r.method()}));
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
try{
 await page.goto(url);await page.locator('#rows tr').first().waitFor();
 check('本轮三位账号与快照一致',await page.locator('#rows tr').count()===model.rows.length);
 check('缺失粉丝明确说明',await page.locator('#rows').innerText().then(t=>t.includes('本轮没有粉丝字段')));
 const target=model.rows.find(r=>r.sampleCount>0);await page.locator('.open[data-id="'+target.id+'"]').click();
 check('对象详情切换正确',await page.locator('#detail h2').innerText()===target.name);
 check('指标卡片有效缺失数一致',await page.locator('.cards').innerText().then(t=>t.includes('有效 '+target.metrics.likes.validCount+' / 缺失 '+target.metrics.likes.missingCount+' 条')));
 check('点赞图柱数与有效样本一致',await page.locator('.bar').count()===target.metrics.likes.validCount);
 const expected=[...target.works].sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
 check('图表按发布时间排列',JSON.stringify(await page.locator('.bar').evaluateAll(ns=>ns.map(n=>n.dataset.work)))===JSON.stringify(expected.filter(w=>w.metrics.likes.value!==null).map(w=>w.workId)));
 await page.locator('.bar').first().click();check('点击作品图定位明细',await page.locator('.work-focus').getAttribute('id')==='work-'+expected[0].workId);
 await page.selectOption('#chart-metric','plays');check('缺失播放不绘制零柱',await page.locator('.bar').count()===target.metrics.plays.validCount&&await page.locator('#chart').innerText().then(t=>t.includes('无法绘图')));
 await page.selectOption('#chart-metric','comments');check('切换指标使用对应有效数',await page.locator('.bar').count()===target.metrics.comments.validCount);
 const empty=model.rows.find(r=>r.sampleCount===0);if(empty){await page.locator('.open[data-id="'+empty.id+'"]').click();check('无指标样本显示空态而非零',await page.locator('#chart').innerText().then(t=>t.includes('尚无纳入统计窗口')));}
 await page.selectOption('#sort','likes');const likeOrder=await page.locator('#rows tr').evaluateAll(ns=>ns.map(n=>n.dataset.id));
 check('数值排序缺失置后',likeOrder.at(-1)===empty.id);
 await page.selectOption('#stat','max');const largest=model.rows.reduce((a,b)=>BigInt(a.metrics.likes.max??'-1')>=BigInt(b.metrics.likes.max??'-1')?a:b);
 check('统计口径改变同步排序',await page.locator('#rows tr').first().getAttribute('data-id')===largest.id);
 await page.locator('#query').fill('no-such-account');check('空筛选隐藏旧详情',await page.locator('#empty').isVisible()&&!await page.locator('#detail').isVisible());await page.locator('#reset').click();
 await page.selectOption('#stat','median');await page.locator('.open[data-id="'+target.id+'"]').click();await page.reload();
 check('刷新恢复候选书签',await page.locator('#detail h2').innerText()===target.name);
 await page.selectOption('#owner','personal_with_team');check('团队账号筛选独立于指标',await page.locator('#rows tr').count()===model.rows.filter(r=>r.ownerState==='personal_with_team').length);await page.locator('#reset').click();
 await page.locator('.open[data-id="'+target.id+'"]').click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
 await page.locator('#detail').screenshot({path:path.join(out,'detail.png')});
 await page.setViewportSize({width:390,height:844});check('手机无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
 check('页面无脚本错误',errors.length===0);check('预览不请求外部平台或变更API',requests.every(r=>r.method==='GET'&&new URL(r.url).origin===new URL(url).origin));
 check('服务拒绝业务写入',(await page.request.post(url)).status()===405);check('不暴露任意文件',(await page.request.get(url+'source.json')).status()===404);
 await fs.writeFile(path.join(out,'browser-verification.json'),JSON.stringify({checks,errors,requests,sourceKind:'live_browser_saved_snapshot',platformRequests:0,businessWrites:0},null,2));console.log(JSON.stringify({checks}));
}finally{await browser.close();}
