import assert from 'node:assert/strict';
import fs from 'node:fs';
import {verifyDiscoveryBrowser} from './verify-discovery-browser.mjs';
export async function verifyDiscoveryTransferBrowser(options){
 const session=await verifyDiscoveryBrowser({...options,projectP:options.bridge.uiProject,batchP:options.bridge.uiBatch,restart:true,keep:true,headless:!options.keep});
 const context=session.context,page=context.pages()[0],root=page.locator('.media-pilot'),checks=[];let retained=false,passed=false;
 try{
  if(!options.restart){
   const transfer=root.getByRole('region',{name:'发现候选转入',exact:true});
   await transfer.getByLabel('转入 a_profile',{exact:true}).check();await transfer.getByRole('button',{name:'预览转入（1）',exact:true}).click();
   await transfer.getByText(/新建待评估候选/).waitFor();await transfer.getByLabel('转入核查说明',{exact:true}).fill('合成UI验收：已核查当前产品与配置，转入不等于名单确认。');await transfer.getByLabel('我已核查当前版本适配性',{exact:true}).check();
   let transferWrites=0;const routeErrors=[];const lost=async route=>{try{const body=route.request().postDataJSON();if(body.payload?.command==='transferDiscoveryCandidates'){transferWrites++;const upstream=await route.fetch({timeout:15000});assert.equal((await upstream.json()).result.ok,true);await route.fulfill({status:503,body:'synthetic lost committed response'});}else await route.continue();}catch(e){routeErrors.push(e.message);await route.fulfill({status:503,body:'synthetic interception failed'}).catch(()=>{});}};
   await page.route(options.entry.origin+'/api/mediaops.command',lost);
   await transfer.getByRole('button',{name:'确认转入候选池',exact:true}).click();await transfer.getByRole('button',{name:'核查原转入结果',exact:true}).waitFor();
   await page.waitForFunction(e=>e.value.length===36,await transfer.getByLabel('原转入操作编号',{exact:true}).elementHandle(),{timeout:15000});
   await page.waitForFunction(e=>!e.matches(':disabled'),await transfer.getByRole('button',{name:'核查原转入结果',exact:true}).elementHandle(),{timeout:25000});
   await page.unroute(options.entry.origin+'/api/mediaops.command',lost);await transfer.getByRole('button',{name:'核查原转入结果',exact:true}).click();await transfer.getByRole('button',{name:'打开人工候选：已提交候选（1）',exact:true}).waitFor();assert.equal(transferWrites,1);assert.deepEqual(routeErrors,[]);checks.push('lost-commit-response-recovers-original-target-without-resubmit');
   checks.push('native-select-preview-human-check-and-transfer');
   await transfer.getByRole('button',{name:'打开人工候选：已提交候选（1）',exact:true}).click();await root.getByLabel('带证据分析理由（引用上列作品）',{exact:true}).waitFor();
   assert.ok((await root.innerText()).includes('待评估'));checks.push('direct-scoped-target-jump-without-auto-confirmation');
   await root.getByLabel('带证据分析理由（引用上列作品）',{exact:true}).fill('合成UI核查：作品内容与当前已确认产品需求相符，来源可追溯。');await root.getByLabel('局限、未知指标与待核查项',{exact:true}).fill('这是合成样本；无真实受众画像或转化结论。');
   await root.getByRole('button',{name:'保存带证据分析',exact:true}).click();await root.getByText(/合成UI核查：作品内容/).first().waitFor();
   await root.getByLabel('决定原因',{exact:true}).fill('合成人员基于本次有效分析明确确认名单。');await root.getByRole('button',{name:'提交人员决定',exact:true}).click();await root.getByText(/当前名单依据有效/).waitFor();checks.push('independent-human-analysis-and-shortlist-confirmation');
   await root.getByRole('button',{name:'连接设置',exact:true}).click();await root.getByLabel('账号名称',{exact:true}).fill('合成协作账号');await root.getByLabel('公开账号标识',{exact:true}).fill('synthetic-collaboration');await root.getByLabel('账号平台',{exact:true}).selectOption('douyin');await root.getByRole('button',{name:'登记己方账号',exact:true}).click();await root.getByText(/合成协作账号 · douyin/).waitFor();
   await root.getByRole('button',{name:'内容生产',exact:true}).click();await root.getByLabel('文稿类型',{exact:true}).selectOption('invitation');await root.getByLabel('收件候选（邀约必选）',{exact:true}).selectOption({label:'合成·校园观察'});await root.getByLabel('己方账号（邀约须与平台一致）',{exact:true}).selectOption({label:'合成协作账号 · douyin'});
   await root.getByLabel('文稿标题',{exact:true}).fill('发现来源邀约准备（合成）');await root.getByLabel('正文',{exact:true}).fill('合成邀约正文，只验证准备，不实际发送。');await root.getByRole('button',{name:'保存草稿',exact:true}).click();await root.getByRole('heading',{name:'发现来源邀约准备（合成） · v1',exact:true}).waitFor();
   await root.getByRole('button',{name:'申请当前版本审核',exact:true}).click();await root.getByRole('button',{name:'人员批准文稿准备',exact:true}).click();await root.getByRole('button',{name:'准备人工交接',exact:true}).click();checks.push('version-bound-draft-review-and-manual-handoff-preparation');
  }
  await root.getByRole('button',{name:'任务中心',exact:true}).click();await root.getByRole('heading',{name:'独立在途交接',exact:true}).waitFor();await root.getByText(/待人工执行/).first().waitFor();checks.push(options.restart?'prepared-handoff-and-approval-survive-new-host':'handoff-is-prepared-not-sent');
  await root.getByRole('button',{name:'博主发现',exact:true}).click();await root.getByRole('button',{name:/合成·校园观察 · douyin · 已确认/}).click();await root.getByText(/当前名单依据有效/).waitFor();
  await root.getByRole('button',{name:'查看原发现批次并核查',exact:true}).click();const discovery=root.getByRole('region',{name:'持久化发现结果',exact:true});await discovery.getByText(new RegExp(`批次 ${options.bridge.uiBatch}`)).waitFor();
  assert.equal(await discovery.getByLabel('批次内需求',{exact:true}).inputValue(),'undergraduate');checks.push('target-backlink-opens-exact-source-batch-and-query');
  await root.evaluate(e=>{e.scrollTop=e.scrollHeight;});await page.screenshot({path:options.screenshot.replace(/\.png$/,'-transfer.png'),fullPage:true});await root.evaluate(e=>{e.scrollTop=0;});
  assert.deepEqual(session.errors,[]);assert.deepEqual(session.external,[]);
  if(options.keep){retained=true;await page.bringToFront();}
  passed=true;
  return {checks,errors:session.errors,external:session.external,context:retained?context:undefined};
 }catch(error){await page.screenshot({path:options.screenshot.replace(/\.png$/,'-failure.png'),fullPage:true}).catch(()=>{});throw error;}
 finally{fs.writeFileSync(options.screenshot.replace(/\.png$/,'-checks.json'),JSON.stringify({checks,passed},null,2));if(!retained)await context.close();}
}
