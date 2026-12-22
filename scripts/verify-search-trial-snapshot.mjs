import fs from 'node:fs/promises';import path from 'node:path';import {pathToFileURL}from'node:url';import {createRequire}from'node:module';
const[out,pw]=process.argv.slice(2),run=JSON.parse(await fs.readFile(path.join(out,'latest.json'),'utf8'));
const{chromium}=createRequire(import.meta.url)(pw),browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}}),checks=[],errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(new URL(r.url()).origin);});
const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name);};
try{await page.goto(pathToFileURL(path.join(out,'preview.html')).href);await page.selectOption('#view','all');await page.locator('article').first().waitFor();
 check('快照全部作者均可读取',await page.locator('article').count()===run.result.authors.length);
 await page.selectOption('#view','personal');check('个人IP候选与内容推荐分别展示',await page.locator('article').count()===run.result.authors.filter(a=>a.accountType?.state==='personal_ip_candidate').length);
 await page.selectOption('#view','excluded');check('机构排除区数量与决策一致',await page.locator('article').count()===run.result.authors.filter(a=>a.accountType?.excluded).length);
 await page.selectOption('#view','recommended');check('推荐区不混入官方或待核查账号',await page.locator('article').count()===run.result.authors.filter(a=>a.decision?.recommendable).length);
 await page.selectOption('#view','review');check('待核查区独立展示',await page.locator('article').count()===run.result.authors.filter(a=>a.decision?.state==='account_type_review').length);
 await page.selectOption('#view','all');
 check('只读快照隐藏采集表单',!await page.locator('#need').isVisible());
 check('只读快照无外部请求',network.length===0);check('无脚本错误',errors.length===0);
 const works=page.locator('article details').filter({has:page.getByText('作品与判断依据',{exact:true})}).filter({has:page.getByText('响应点赞',{exact:false})}).first();
 if(await works.count()){await works.locator('summary').click();check('作品详情可展开',await page.getByText('响应点赞',{exact:false}).filter({visible:true}).count()>0);}
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,'snapshot-overview.png')});await page.screenshot({path:path.join(out,'snapshot-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});
 check('手机快照无横向溢出',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(out,'snapshot-mobile.png'),fullPage:true});
 await fs.writeFile(path.join(out,'snapshot-verification.json'),JSON.stringify({checks,errors,network},null,2));console.log(JSON.stringify({checks}));
}finally{await browser.close();}
