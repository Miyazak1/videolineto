import test from 'node:test';
import assert from 'node:assert/strict';
import {createContinuousDiscoveryAdapter} from '../src/long-goals/discovery-adapter.mjs';
import {hash} from '../src/discovery/candidates.mjs';
test('100-author backpressure discovers ten pages before collecting and drains the buffer without reloading the search',async()=>{
 const pending=[],known=new Set();let checkpoint={},cursor={},searches=0,collections=0;
 const store={workState:()=>({pending:pending.length,author:pending[0]??null}),knownAuthors:(_lease,ids)=>ids.filter(id=>known.has(id))};
 const execute=createContinuousDiscoveryAdapter({store,bufferTarget:100,discoverPage:async({keyword,position})=>{searches++;const start=Number(position.requestCursor),authors=Array.from({length:10},(_,i)=>({creatorId:'MS4author_'+(start+i)}));return{keyword,requestCursor:String(start),nextCursor:String(start+10),hasMore:true,authors,identityDigest:hash(authors.map(a=>a.creatorId)),sourceKind:'synthetic'};},collectAuthor:async({author})=>{collections++;return{row:{creatorId:author.creatorId}};}});
 const tick=async()=>{const outcome=await execute({lease:{criteria:{keywords:['留学'],sourceKind:'synthetic'},checkpoint,cursor},signal:new AbortController().signal,assertActive:()=>{}});if(outcome.discoveryPage)for(const a of outcome.discoveryPage.authors)if(!known.has(a.creatorId)){known.add(a.creatorId);pending.push(a);}if(outcome.collectedCreatorId)assert.equal(pending.shift().creatorId,outcome.collectedCreatorId);checkpoint=outcome.checkpoint;cursor=outcome.nextCursor;};
 for(let i=0;i<10;i++)await tick();assert.equal(searches,10);assert.equal(collections,0);assert.equal(pending.length,100);
 for(let i=0;i<100;i++)await tick();assert.equal(searches,10);assert.equal(collections,100);assert.equal(pending.length,0);assert.equal(cursor.phase,'discover');assert.equal(checkpoint.discovery.requestCursor,'100');
});
