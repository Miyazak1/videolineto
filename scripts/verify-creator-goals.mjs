import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';
import {hash} from '../src/discovery/candidates.mjs';import {detailCounterTokens,bindFollowers} from '../src/discovery/collection-goals.mjs';
const [root,pw,url]=process.argv.slice(2),read=async file=>JSON.parse(await fs.readFile(path.join(root,file),'utf8'));
const capture=await read('capture.json'),report=await read('report.json'),source=await read('separated-source.json'),audit=await read('counter-audit-readiness-06/audit.json'),checks=[],errors=[];
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
check('5账号真实采集与独立结果一致',capture.rows.length===5&&report.rows.length===5&&capture.sourceKind==='live_browser');
check('规范化来源摘要可重算',hash(source)===report.sourceRunDigest);
check('基础资料5账号有页面兼容的粉丝证据',report.rows.every(r=>r.basicData.identityBound&&['rounded_page_compatible','exact_page_match'].includes(r.basicData.followers.status)));
check('两位各20条近期视频',capture.rows.filter(r=>r.performance.byType.video.sampleCount===20).length===2);
const mixed=report.rows.find(r=>r.statisticsByType.image.sampleCount>0);check('图文与视频分开且样本未丢弃',mixed.statisticsByType.video.sampleCount===3&&mixed.statisticsByType.image.sampleCount===13);
check('旧内容补搜不进入近期统计',source.observations.length===56&&source.observations.every(w=>Date.parse(report.asOf)-Date.parse(w.publishedAt)<=180*86400000));
check('播放量未将原始默认0当作已取得',report.rows.every(r=>Object.values(r.statisticsByType).every(s=>s.metrics.plays.validCount===0))&&capture.rows.some(r=>r.timeline.some(w=>w.playProbe.fields.some(f=>f.field==='play_count'&&f.value==='0'))));
check('6个详情等待到具体字段稳定',audit.works.length===6&&audit.works.every(w=>w.readiness.state==='ready'&&w.readiness.attempts>=3));
let exact=0,zeroHints=0,unbound=0;const metricAudit=[];
for(const w of audit.works){const tokens=detailCounterTokens(w.detailInfoText,w.work?.title),fields={};for(const k of ['likes','comments','favorites','shares']){const token=tokens?.[k],v=w.work?.metrics[k]?.value;if(token&&/^\d/.test(token)){const comparison=bindFollowers(v,'粉丝 '+token);fields[k]=comparison.status;if(comparison.status==='exact_page_match')exact++;else unbound++;}else if(token&&v==='0'){fields[k]='zero_label_consistent_not_exact_numeric';zeroHints++;}else{fields[k]='unbound';unbound++;}}metricAudit.push({creatorId:w.creatorId,workId:w.workId,readinessMs:w.readiness.elapsedMs,fields});}
check('3作者字段核对可追溯，零提示单列',new Set(metricAudit.map(w=>w.creatorId)).size===3&&exact>=16&&exact+zeroHints+unbound===24);
await fs.writeFile(path.join(root,'counter-verification.json'),JSON.stringify({exactNumericMatches:exact,zeroLabelConsistent:zeroHints,unbound,metricAudit,workAuditRecord:'counter-audit-readiness-06/audit.json'},null,2));
const {chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(e.message));
try{await page.goto(url);await page.locator('#rows tr').first().waitFor();check('结果中粉丝值可见',await page.locator('#rows').innerText().then(t=>t.includes('338,369')&&t.includes('980,867')));
 const video=report.rows.find(r=>r.statisticsByType.video.sampleCount===20);await page.locator('.open[data-id="'+video.candidateId+'"]').click();check('20条作品可绘图且不挤成单屏',await page.locator('.bar').count()===20&&Number((await page.locator('#chart svg').getAttribute('viewBox')).split(' ')[2])>=1800);
 check('前后5条作品典型值可查看',await page.locator('#chart-count').innerText().then(t=>t.includes('较早5条')));
 await page.locator('.open[data-id="'+mixed.candidateId+'"]').click();await page.selectOption('#work-type','image');check('切换图文展示13条而非误报0',await page.locator('.bar').count()===13&&await page.locator('.works tbody tr').count()===13);
 await page.screenshot({path:path.join(root,'mixed-detail.png'),fullPage:true});await page.selectOption('#work-type','video');await page.locator('.open[data-id="'+video.candidateId+'"]').click();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(root,'desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});check('手机版无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(root,'mobile.png'),fullPage:true});check('页面无脚本错误',errors.length===0);
 check('只读预览拒绝写请求',(await page.request.post(url)).status()===405);
 await fs.writeFile(path.join(root,'verification.json'),JSON.stringify({checks,errors,sourceKind:'real_browser_capture_and_read_only_replay',exactNumericMatches:exact,zeroLabelConsistent:zeroHints,unbound,businessWrites:0,paidCalls:0},null,2));console.log(JSON.stringify({passed:checks.length,exact,zeroHints,unbound}));
}finally{await browser.close();}
