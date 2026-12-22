import test from 'node:test';
import assert from 'node:assert/strict';
import {openSilentManualTakeover} from '../scripts/lib/silent-manual-takeover.mjs';

function fixture(){let gated=true;const inputs=[],main={},child={frameElement:async()=>({isVisible:async()=>gated}),locator:()=>({innerText:async()=> '请完成下列验证后继续'})};
 const page={url:()=> 'https://www.douyin.com/search/test',title:async()=> '抖音搜索',frames:()=>[main,child],mainFrame:()=>main,viewportSize:()=>({width:1440,height:1100}),screenshot:async options=>{assert.equal(options.scale,'css');return Buffer.from('synthetic_png');},locator:selector=>({innerText:async()=> '搜索 用户 博主',count:async()=>1,filter(){return this;},evaluateAll:async()=>[]}),mouse:{move:async(x,y)=>inputs.push(['move',x,y]),down:async()=>inputs.push(['down']),up:async()=>inputs.push(['up']),wheel:async(x,y)=>inputs.push(['wheel',x,y])},keyboard:{insertText:async text=>inputs.push(['type',text]),press:async key=>inputs.push(['key',key])}};
 return{page,inputs,clearGate:()=>{gated=false;}};
}
test('manual relay denies missing credentials and foreign origins, and never issues input by itself',async()=>{
 const f=fixture(),relay=await openSilentManualTakeover({page:f.page});const url=new URL(relay.url),origin=url.origin,headers={'x-manual-token':url.hash.slice(1),origin,'content-type':'application/json'};
 try{
  assert.equal((await fetch(origin+'/frame')).status,401);
  assert.equal((await fetch(origin+'/frame',{headers:{...headers,origin:'https://foreign.example'}})).status,403);
  assert.equal((await fetch(origin+'/frame',{headers})).status,200);assert.equal(f.inputs.length,0);
  const post=body=>fetch(origin+'/input',{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await post({action:'evaluate',js:'arbitrary()'})).status,400);
  assert.equal((await post({action:'down',x:1440,y:1})).status,400);
  assert.equal((await post({action:'down',x:25,y:40})).status,200);assert.deepEqual(f.inputs,[['move',25,40],['down']]);
  assert.equal((await fetch(origin+'/continue',{method:'POST',headers,body:'{}'})).status,409);
  f.clearGate();assert.equal((await fetch(origin+'/continue',{method:'POST',headers,body:'{}'})).status,200);
  assert.equal((await relay.done).state,'human_returned_control');
  assert.equal((await post({action:'move',x:30,y:40})).status,409);
 }finally{await relay.close();}
});
test('explicit cancellation and caller abort end the relay without browser navigation or restart',async()=>{
 for(const mode of ['cancel','abort']){const controller=new AbortController(),f=fixture(),relay=await openSilentManualTakeover({page:f.page,signal:controller.signal}),url=new URL(relay.url);
  try{if(mode==='cancel'){const response=await fetch(url.origin+'/cancel',{method:'POST',headers:{origin:url.origin,'x-manual-token':url.hash.slice(1),'content-type':'application/json'},body:'{}'});assert.equal(response.status,200);}else controller.abort();
   await assert.rejects(relay.done,mode==='cancel'?/cancelled/:/aborted/);assert.equal(f.inputs.length,0);
  }finally{await relay.close();}
 }
});
