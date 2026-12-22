import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {ChatDiscoveryService} from '../src/application/chat-discovery-service.mjs';
import {SearchSidebarService,sidebarCandidate} from '../src/application/search-sidebar-service.mjs';
import {DiscoveryRunService} from '../src/application/discovery-run-service.mjs';
import {createSearchSidebarHttp} from '../src/search-sidebar-http.mjs';

test('preflight title evidence retains a bound same-work source link without metric samples',()=>{
 const id='7654321098765432100',url='https://www.douyin.com/video/'+id,row={creatorId:'MS4synthetic_preflight',content:{works:[{workId:id,title:'英国本科生活',complete:true,recent:true,sourceUrl:url},{workId:'7654321098765432101',title:'wrong work',sourceUrl:url},{workId:'7654321098765432102',title:'foreign host',sourceUrl:'https://example.com/video/7654321098765432102'}]},statistics:null,activeFirst:{phase:'preflight',preflightState:'held',reasons:['recent_complete_content_below_two']}};
 const candidate=sidebarCandidate(row);assert.equal(candidate.evidence[0].url,url);assert.equal(candidate.evidence[1].url,null);assert.equal(candidate.evidence[2].url,null);assert.equal(candidate.statistics.video,null);assert.equal(candidate.activeFirst.phase,'preflight');
});
test('sidebar enforces the same grants and task ownership as tools, including manual frames and stop',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'native-search-sidebar-')),a={},b={},sessions=new Map([[a,{sessionId:'session-owner-a',profileDir:'profile',cwd:'workspace'}],[b,{sessionId:'session-owner-b',profileDir:'profile',cwd:'workspace'}]]),grantRef=path.join(root,'grants.json'),grants=[...sessions.values()].map(s=>({...s,subject:'human',actions:['start','progress','results','stop'],expiresAt:new Date(Date.now()+3600000).toISOString()}));await fs.writeFile(grantRef,JSON.stringify({version:1,grants}));
 const runner=await DiscoveryRunService.open({root:path.join(root,'data'),supportedSampleTargets:[20,40,80],adapter:async()=>({state:'completed',report:{rows:[],paidCalls:0,businessWrites:0}})}),service=new ChatDiscoveryService({runner,grantRef,resolveSession:agent=>sessions.get(agent)});let manualCalls=0;
 const ui=new SearchSidebarService({runner,service,resolveAgent:id=>id==='session-owner-a'?a:id==='session-owner-b'?b:null,manual:{snapshot:()=>null,frame:()=>{manualCalls++;return Buffer.from('never foreign');}}});
 try{const start=await service.execute(a,'start',{requestId:'test',keywords:['留学'],topics:[['留学']]});await runner.active?.promise;
  assert.equal((await ui.execute('session-owner-a','state')).tasks[0].taskId,start.taskId);assert.equal((await ui.execute('session-owner-b','state')).tasks.length,0);
  for(const command of ['state','stop','manual-frame','manual-input','manual-continue'])await assert.rejects(()=>ui.execute('session-owner-b',command,{taskId:start.taskId,...(command.startsWith('manual-')?{gateId:'foreign'}:{})}),{code:'search_scope_denied'});
  assert.equal(manualCalls,0);await assert.rejects(()=>ui.execute('session-unknown','state'),/not_ready/);
  grants[0].expiresAt='2000-01-01T00:00:00Z';await fs.writeFile(grantRef,JSON.stringify({version:1,grants}));await assert.rejects(()=>ui.execute('session-owner-a','state'),/授权/);
 }finally{await runner.close();}
});
test('human presentation strips invisible plays and unsafe links while preserving missing metrics and source types',()=>{
 const row=sidebarCandidate({creatorId:'MS4synthetic',name:'<script>untrusted</script>',profileUrl:'javascript:bad()',profile:{bio:'ordinary evidence'},content:{works:[{workId:'123',title:'title',supporting:true,complete:true,matches:[{terms:['留学']}]}]},statisticsByType:{image:{sampleCount:1,metrics:{plays:{median:999},likes:{validCount:0,missingCount:1,median:null}},works:[{workId:'123',sourceUrl:'https://www.douyin.com/note/123',metrics:{plays:{value:999},likes:{value:null,status:'not_provided'}}}]}},basicData:{followers:{value:null,status:'not_provided'}}});
 assert.equal(row.url,null);assert.equal(row.evidence[0].url,'https://www.douyin.com/note/123');assert.equal(row.statistics.image.metrics.likes.median,null);assert.equal(JSON.stringify(row).includes('plays'),false);assert.equal(row.name,'<script>untrusted</script>');
});
test('sidebar HTTP rejects cross-origin writes and limits input; binary frames remain inside authenticated route',async()=>{let calls=0;const http=createSearchSidebarHttp({origin:()=> 'http://127.0.0.1:45678',service:{execute:async(s,c)=>{calls++;return c==='manual-frame'?Buffer.from('png'):{};}}}),req=(origin,body)=>new Request('http://127.0.0.1:45678/api/media-search/sidebar',{method:'POST',headers:{host:'127.0.0.1:45678',origin,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await http(req('https://foreign.example',{}))).status,403);assert.equal(calls,0);
 assert.equal((await http(req('http://127.0.0.1:45678',{sessionId:'session-owner-a',command:'state',input:{}}))).status,200);
 const frame=await http(req('http://127.0.0.1:45678',{sessionId:'session-owner-a',command:'manual-frame',input:{}}));assert.equal(frame.headers.get('content-type'),'image/png');assert.equal(await frame.text(),'png');
});
test('authenticated Desktop native forwarding omits browser markers; foreign origin, host or fetch-site remains denied',async()=>{let calls=0;const http=createSearchSidebarHttp({origin:()=> 'http://127.0.0.1:45678',service:{execute:async()=>{calls++;return{};}}}),request=extra=>new Request('http://127.0.0.1:45678/api/media-search/sidebar',{method:'POST',headers:{host:'127.0.0.1:45678','content-type':'application/json',...extra},body:JSON.stringify({sessionId:'session-owner-a',command:'state',input:{}})});
 assert.equal((await http(request({}))).status,200);assert.equal(calls,1);
 for(const extra of [{origin:'https://foreign.example'},{host:'foreign.example'},{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-origin'}])assert.equal((await http(request(extra))).status,403);
 assert.equal(calls,1);
});
