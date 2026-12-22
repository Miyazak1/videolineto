import fs from'node:fs/promises';import path from'node:path';import{pathToFileURL}from'node:url';import{createRequire}from'node:module';
const[out,pw]=process.argv.slice(2),report=JSON.parse(await fs.readFile(path.join(out,'report.json'),'utf8'));
const{chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});
const checks=[],errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(new URL(r.url()).origin);});const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
try{await page.goto(pathToFileURL(path.join(out,'preview.html')).href);await page.locator('article').first().waitFor();
 check('22个冻结目标完整展示',await page.locator('article').count()===22&&report.targetCount===22);
 for(const kind of ['personal_ip','personal_with_team','institution_official','needs_review']){await page.selectOption('#filter',kind);check('分类筛选 '+kind,await page.locator('article:visible').count()===(report.counts[kind]??0));}
 check('个人带团队不自动排除',report.rows.filter(r=>r.ownership.state==='personal_with_team').every(r=>r.ownership.excluded===false));
 await page.selectOption('#filter','all');await page.locator('#query').fill('林林');check('昵称搜索仅筛选当前资料',await page.locator('article:visible').count()===1);
 await page.locator('#query').fill('this-account-does-not-exist');check('空筛选说明可见',await page.locator('#empty').isVisible());await page.locator('#query').fill('');
 const signals=page.locator('article:visible details.ownership-signals').first();await signals.locator('summary').click();check('归属依据可展开',await signals.locator('li:visible').count()>0);
 const works=page.locator('article:visible details.works').first();await works.locator('summary').click();check('作品来源可展开',await works.locator('li:visible').count()>0);
 const shot=page.locator('a').filter({hasText:'查看本轮主页截图'}).first();const target=new URL(await shot.getAttribute('href'),pathToFileURL(path.join(out,'preview.html')));await fs.access(decodeURIComponent(target.pathname).replace(/^\/([A-Za-z]:)/,'$1'));check('主页截图链接可追溯',true);
 check('无名单确认或发送按钮',await page.locator('button').count()===0);check('名单及身份确认保持未完成',report.businessWrites===0&&report.shortlistConfirmed===false&&report.authenticityVerified===false);
 check('无脚本错误',errors.length===0);check('离线页面无外部请求',network.length===0);
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'desktop.png')});
 await page.setViewportSize({width:390,height:844});check('手机无整页横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'mobile.png')});
 await fs.writeFile(path.join(out,'browser-verification.json'),JSON.stringify({checks,errors,network},null,2));console.log(JSON.stringify({checks}));
}finally{await browser.close();}
