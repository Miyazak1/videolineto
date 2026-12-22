import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {collectCreatorGoals} from './lib/collect-creator-goals.mjs';import {goalPolicy} from '../src/discovery/collection-goals.mjs';import {assessActivePreflight} from '../src/discovery/active-discovery.mjs';
const root=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-preflight-controlled-20261209-\d{2}$/.test(root??''));await fs.mkdir(root);
const config=JSON.parse(await fs.readFile('E:/CodexData/build/videoline/durable-chat-live-20261209-27/worker/runtime-config.json','utf8')),{chromium}=createRequire(import.meta.url)(config.pwModule);
const context=await chromium.launchPersistentContext(root+'/browser',{channel:'msedge',headless:true,viewport:{width:1440,height:1100},chromiumSandbox:true}),page=context.pages()[0];
const id='MS4wLjABAAAA_controlled_creator_12345',name='张老师',bio='我毕业于英国大学，分享留学生活',at=new Date().toISOString();let requests=[];
const works=[0,1,2,3,4,5].map(n=>({aweme_id:'765432109876543210'+n,aweme_type:0,author:{sec_uid:id,nickname:name},desc:'我在英国留学的生活记录'+n,create_time:Math.floor(Date.now()/1000)-86400*(n+1),statistics:{digg_count:123,comment_count:4,collect_count:5,share_count:6,play_count:9999}}));
await context.route('**/*',async route=>{const u=new URL(route.request().url());requests.push(u.pathname);
 if(u.pathname==='/user/'+id)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div data-e2e="user-info"><span>'+name+'</span><div>'+bio+'</div><span data-e2e="user-info-fans">粉丝 2000</span></div><div data-e2e="user-post-list">'+works.map(w=>'<a href="/video/'+w.aweme_id+'">'+w.desc+'</a>').join('')+'</div><script>fetch("/aweme/v1/web/user/profile/other/?sec_user_id='+id+'");fetch("/aweme/v1/web/aweme/post/?sec_user_id='+id+'&max_cursor=0");</script>'});
 if(u.pathname.includes('/user/profile/'))return route.fulfill({contentType:'application/json',body:JSON.stringify({status_code:0,user:{sec_uid:id,nickname:name,signature:bio,follower_count:2000}})});
 if(u.pathname.endsWith('/aweme/post/'))return route.fulfill({contentType:'application/json',body:JSON.stringify({status_code:0,aweme_list:works,max_cursor:123,has_more:0})});
 return route.fulfill({status:404,body:''});
});
const session={page,assertLive(){},async borrow(){return {context,page,id:'synthetic',sessionId:'synthetic',targetId:'synthetic',contextId:'synthetic'};},release(){}};
try{
 const capture=await collectCreatorGoals({targets:[{creatorId:id,name}],out:root+'/capture',pw:config.pwModule,profile:root+'/browser',browserSession:session,
  policy:{...goalPolicy,recentTarget:6,maxProfilePages:2,maxContentDetails:0,detailAuditCount:0,preflightOnly:true}});
 assert.equal(capture.state,'completed');const raw=capture.rows[0];assert.equal(raw.preflightOnly,true);assert(!raw.performance);assert(raw.timeline.length===6&&raw.timeline.every(w=>!w.metrics&&!w.playProbe));
 assert(!requests.some(p=>p.includes('/detail/')||p.includes('/home/search/')||p.startsWith('/video/')));
 const view=assessActivePreflight({raw,criteria:{topics:[['留学']],windowDays:180,minFollowers:1000,minSamples:5,minMedianLikes:50},asOf:capture.finishedAt});assert.equal(view.state,'ready_for_metrics');
 await fs.writeFile(root+'/acceptance.json',JSON.stringify({passed:true,sourceKind:'fully_local_synthetic_browser',platformCalls:0,profileRequests:requests.length,detailRequests:0,metricSnapshots:0,preflight:view,productionPlatformAcceptance:false,at},null,2));console.log(JSON.stringify({passed:true,sourceKind:'fully_local_synthetic_browser',detailRequests:0,metricSnapshots:0,preflight:view.state}));
}finally{await context.close();}
