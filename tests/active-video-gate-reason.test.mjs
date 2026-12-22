import test from 'node:test';import assert from 'node:assert/strict';
import {discoverActiveVideos} from '../scripts/lib/active-video-discovery.mjs';

for(const code of ['manual_wait_time_limit','manual_takeover_expired','manual_takeover_cancelled'])test('recent video discovery preserves '+code+' while the challenge remains visible',async()=>{
 let released=0,entered=0,saved;
 const locator={innerText:async()=>'请完成安全验证',filter(){return this;},evaluateAll:async()=>[]};
 const page={url:()=> 'https://www.douyin.com/search/fixture',title:async()=>'安全验证',frames:()=>[],locator:()=>locator,on(){},off(){}};
 const session={borrow:async()=>({page}),release(){released++;},assertLive(){}};
 const result=await discoverActiveVideos({session,keyword:'离线门禁夹具',manualWaitMs:240000,onAccessGate:async()=>{entered++;throw Object.assign(Error(code),{code});},save:async r=>{saved=structuredClone(r);}});
 assert.equal(result.state,'needs_attention');assert.equal(result.reason,code);assert.equal(result.failureOperation.gateDetected,'security_verification_required');assert.equal(result.failureOperation.stopCode,code);assert.equal(entered,1);assert.equal(released,1);assert.equal(saved.reason,code);assert.equal(result.works.length,0);
});
