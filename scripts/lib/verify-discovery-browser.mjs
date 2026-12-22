import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export async function verifyDiscoveryBrowser({ playwrightModule,userData,entry,member,projectP,projectQ,emptyProject,batchP,batchOld,revokeProjectP,restoreProjectP,restart=false,screenshot,keep=false,headless }) {
 const {chromium}=createRequire(import.meta.url)(playwrightModule);
 const context=await chromium.launchPersistentContext(userData,{channel:'msedge',headless:headless??!keep,viewport:{width:1500,height:1050},args:['--disable-background-networking','--disable-component-update','--no-first-run']});
 context.setDefaultTimeout(30000);
 const errors=[],external=[],checks=[];let retained=false;
 try{
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin===entry.origin)return route.continue();external.push(new URL(route.request().url()).hostname);return route.abort();});
  await context.routeWebSocket(/.*/,socket=>{const u=new URL(socket.url());u.protocol=u.protocol==='wss:'?'https:':'http:';if(u.origin===entry.origin)socket.connectToServer();else{external.push(u.hostname);socket.close();}});
  const page=context.pages()[0]??await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(entry.authenticatedUrl,{waitUntil:'domcontentloaded'});
  const preview=page.getByRole('button',{name:'继续',exact:true});try{await preview.waitFor({state:'visible',timeout:6000});await preview.click();}catch(e){if(e.name!=='TimeoutError')throw e;}
  const welcome=page.getByText('开始使用',{exact:true});await welcome.waitFor({state:'visible',timeout:2000}).catch(()=>{});if(await welcome.isVisible()){await page.keyboard.press('Escape');await welcome.waitFor({state:'hidden',timeout:1500}).catch(async()=>page.getByRole('button',{name:/关闭|close/i}).last().click());}
  await page.getByText('新媒体运营',{exact:true}).first().click();const root=page.locator('.media-pilot');
  await root.getByLabel('业务空间',{exact:true}).fill(member.spaceId);await root.getByLabel('业务账号',{exact:true}).fill(member.login);await root.getByLabel('密码',{exact:true}).fill(member.password);await root.getByRole('button',{name:'登录业务工作台',exact:true}).click();await root.getByRole('button',{name:'退出业务账号',exact:true}).waitFor();
  await root.getByLabel('当前项目',{exact:true}).selectOption(projectP);await root.getByRole('button',{name:'发现结果',exact:true}).click();
  const discovery=root.getByRole('region',{name:'持久化发现结果',exact:true});await discovery.getByText(new RegExp(`批次 ${batchP}`)).waitFor();
  await discovery.getByLabel('批次内需求',{exact:true}).selectOption('undergraduate');
  assert.equal(await discovery.getByRole('table',{name:'发现候选列表'}).locator('tbody tr').count(),10);
  await discovery.getByRole('button',{name:'查看 a_profile',exact:true}).click();await discovery.getByRole('img',{name:'原生跨作品累计表现'}).waitFor();
  await discovery.getByRole('img',{name:'原生同作品累计观察'}).waitFor();checks.push(restart?'new-host-restores-persisted-results':'native-batches-candidates-stats-and-charts');
  await discovery.getByLabel('结果平台',{exact:true}).selectOption('bilibili');await discovery.getByRole('columnheader',{name:'投币',exact:true}).waitFor();await discovery.getByRole('columnheader',{name:'弹幕',exact:true}).waitFor();
  await discovery.getByLabel('结果平台',{exact:true}).selectOption('xiaohongshu');await discovery.getByText('不提供',{exact:true}).first().waitFor();checks.push('platform-specific-metrics');
  await discovery.getByLabel('结果平台',{exact:true}).selectOption('douyin');await discovery.getByLabel('查找候选',{exact:true}).fill('d_synonym');await discovery.getByText('尚未采集指标，不是0。',{exact:true}).waitFor();
  await discovery.getByLabel('查找候选',{exact:true}).fill('g_profile');await discovery.getByText(/数据积累中：需至少两个可靠独立观察点/).waitFor();
  await discovery.getByLabel('查找候选',{exact:true}).fill('');checks.push('unknown-zero-and-incomplete-growth');
  await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await discovery.getByText(new RegExp(`批次 ${batchP}`)).waitFor();checks.push('refresh-restores-same-batch');
  if(!restart){
   let release,intercepted,delivered;const waiting=new Promise(r=>intercepted=r),gate=new Promise(r=>release=r),done=new Promise(r=>delivered=r);
   const late=async route=>{const body=route.request().postDataJSON();if(body.payload?.command==='discoveryResult'&&body.payload.input.batchId===batchOld){const response=await route.fetch();intercepted();await gate;await route.fulfill({response});delivered();}else await route.continue();};
   await page.route(`${entry.origin}/api/mediaops.command`,late);
   try{await discovery.getByLabel('发现批次',{exact:true}).selectOption(batchOld);await waiting;await root.getByLabel('当前项目',{exact:true}).selectOption(projectQ);await root.getByRole('heading',{name:'隔离项目Q',exact:true}).waitFor();release();await done;await discovery.getByText(/批次 /).first().waitFor();assert.ok(!(await discovery.innerText()).includes(batchOld));}
   finally{release();await page.unroute(`${entry.origin}/api/mediaops.command`,late);}
   checks.push('late-old-project-result-cannot-enter-new-project');
   await root.getByLabel('当前项目',{exact:true}).selectOption(emptyProject);await discovery.getByText('当前项目尚无已保存发现批次。',{exact:true}).waitFor();assert.equal(await discovery.getByRole('table',{name:'发现候选列表'}).count(),0);checks.push('empty-project-hides-previous-results');
   await root.getByLabel('当前项目',{exact:true}).selectOption(projectP);await discovery.getByText(new RegExp(`批次 ${batchP}`)).waitFor();
   let failed=false;const failure=async route=>{const body=route.request().postDataJSON();if(body.payload?.command==='discoveryResult'&&!failed){failed=true;await route.fulfill({status:503,body:'synthetic lost read'});}else await route.continue();};
   await page.route(`${entry.origin}/api/mediaops.command`,failure);await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await discovery.getByRole('alert').waitFor();assert.equal(await discovery.getByRole('table',{name:'发现候选列表'}).count(),0);await page.unroute(`${entry.origin}/api/mediaops.command`,failure);
   await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await discovery.getByText(new RegExp(`批次 ${batchP}`)).waitFor();checks.push('read-failure-clears-stale-data-and-refresh-recovers');
   let releaseOld,oldSeen,oldDelivered,held=false;const oldGate=new Promise(r=>releaseOld=r),seenOld=new Promise(r=>oldSeen=r),deliveredOld=new Promise(r=>oldDelivered=r);
   const revokedLate=async route=>{const body=route.request().postDataJSON();if(!held&&body.payload?.command==='discoveryResult'&&body.payload.input.batchId===batchP){held=true;const response=await route.fetch();oldSeen();await oldGate;await route.fulfill({response});oldDelivered();}else await route.continue();};
   await page.route(`${entry.origin}/api/mediaops.command`,revokedLate);
   try{await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await seenOld;await revokeProjectP();await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await discovery.getByRole('alert').waitFor();releaseOld();await deliveredOld;assert.equal(await discovery.getByRole('table',{name:'发现候选列表'}).count(),0);await discovery.getByRole('alert').waitFor();}
   finally{releaseOld();await page.unroute(`${entry.origin}/api/mediaops.command`,revokedLate);await restoreProjectP();}
   await discovery.getByRole('button',{name:'刷新发现结果',exact:true}).click();await discovery.getByText(new RegExp(`批次 ${batchP}`)).waitFor();checks.push('revocation-refresh-blocks-late-authorized-result');
  }
  await discovery.getByLabel('批次内需求',{exact:true}).selectOption('undergraduate');await discovery.getByRole('button',{name:'查看 a_profile',exact:true}).click();
  await page.screenshot({path:screenshot,fullPage:true});
  await root.evaluate(e=>{e.scrollTop=850;});await page.screenshot({path:screenshot.replace(/\.png$/,'-detail.png'),fullPage:true});
  await root.evaluate(e=>{e.scrollTop=e.scrollHeight;});await page.screenshot({path:screenshot.replace(/\.png$/,'-growth.png'),fullPage:true});
  await root.evaluate(e=>{e.scrollTop=0;});assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  if(keep){await page.bringToFront();retained=true;}
  return {checks,errors,external,context:retained?context:undefined};
 }finally{if(!retained)await context.close();}
}
