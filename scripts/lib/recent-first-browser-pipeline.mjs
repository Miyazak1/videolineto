import fs from 'node:fs/promises';import path from 'node:path';import {hash} from '../../src/discovery/candidates.mjs';
import {rankActiveDiscoveries} from '../../src/discovery/active-discovery.mjs';import {requireValue} from '../../src/long-goals/contract.mjs';
import {createRecentFirstAdapter} from '../../src/long-goals/recent-first-adapter.mjs';import {RecentFirstAuthorStages} from './recent-first-author-stages.mjs';import {discoverActiveVideos} from './active-video-discovery.mjs';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
export async function createRecentFirstBrowserPipeline({store,config,workflow,visualOcr,onAccessGate,manualWaitMs=0}){
 const policy=config.recentFirst;requireValue(policy&&path.isAbsolute(policy.excludedCreatorsRef),'recent_first_configuration_missing');
 const excluded=await read(policy.excludedCreatorsRef);requireValue(hash(excluded)===policy.excludedCreatorsDigest&&Array.isArray(excluded.creatorIds)&&new Set(excluded.creatorIds).size===excluded.creatorIds.length,'recent_exclusion_policy_changed');
 const root=path.join(config.dataRoot,'recent-first'),authors=new RecentFirstAuthorStages({root:path.join(root,'authors'),getSession:async()=>{await workflow.beforeRun({purpose:'run'});return workflow.getOwnedSession();},config,visualOcr,onAccessGate,manualWaitMs});
 const discoverPage=async({lease,keyword,scanRound,signal,assertActive})=>{
  const source=path.join(root,'discovery',hash({goal:lease.goalId,digest:lease.criteriaDigest,keyword,scanRound,exclusionDigest:hash(excluded)}));await fs.mkdir(source,{recursive:true});assertActive();
  requireValue(lease.criteria.historyExclusionDigest===hash(excluded),'recent_history_policy_changed');
  let saved;try{saved=await read(path.join(source,'packet.json'));requireValue(saved.binding===hash({goal:lease.goalId,digest:lease.criteriaDigest,keyword,scanRound,exclusionDigest:hash(excluded)})&&hash(saved.packet)===saved.packetDigest,'recent_discovery_cache_changed');return saved.packet;}catch(e){if(e.code!=='ENOENT')throw e;}
  await workflow.beforeRun({purpose:'run'});const owner=await workflow.getOwnedSession(),session={lostSignal:owner.lostSignal,borrow:()=>{assertActive();return owner.borrow();},release:l=>owner.release(l),assertLive:()=>{assertActive();owner.assertLive();}};
  const attempt=path.join(source,'attempt-'+Date.now());await fs.mkdir(attempt);const result=await discoverActiveVideos({session,keyword,maxScrolls:2*(scanRound+1),signal,onAccessGate,manualWaitMs,
   save:async value=>{await fs.writeFile(path.join(attempt,'source.json.tmp'),JSON.stringify(value,null,2));await fs.rename(path.join(attempt,'source.json.tmp'),path.join(attempt,'source.json'));}});assertActive();
  requireValue(result.state==='completed',result.reason??'recent_search_requires_review');const ranked=rankActiveDiscoveries({works:result.works,excludeCreatorIds:excluded.creatorIds,criteria:lease.criteria,asOf:result.finishedAt}),allRecent=rankActiveDiscoveries({works:result.works,excludeCreatorIds:[],criteria:lease.criteria,asOf:result.finishedAt});
  const ids=ranked.rows.map(a=>a.creatorId),known=new Set();for(let i=0;i<ids.length;i+=100)for(const id of store.knownAuthors(lease,ids.slice(i,i+100)))known.add(id);
  const authors=ranked.rows.filter(a=>!known.has(a.creatorId)).slice(0,100).map(a=>({creatorId:a.creatorId,name:a.name,bio:null,leads:a.works.slice(0,2)}));
  const packet={version:'recent-video-discovery-page.1',sourceKind:lease.criteria.sourceKind,keyword,requestCursor:String(scanRound),nextCursor:String(scanRound+1),hasMore:result.scrollStop!=='observed_video_range_end',observedAt:result.finishedAt,authors,
   coverage:{stopReason:result.scrollStop??'bounded_scan_slice',continuousCoverageVerified:false,lastVideoResponse:result.responses.filter(r=>r.works>0&&r.facts?.pageType==='video').at(-1)?.facts??null},
   observedCreatorIds:[...new Set(result.works.map(w=>w.creatorId))],recentRelevantCreatorIds:allRecent.rows.map(a=>a.creatorId),historicalCreatorIds:allRecent.rows.filter(a=>excluded.creatorIds.includes(a.creatorId)).map(a=>a.creatorId),
   cursorKind:'local_ui_scan_round_not_platform_cursor',continuousCoverageVerified:false,sourceDigest:hash(result),sourceRef:path.join(attempt,'source.json'),exclusionDigest:hash(excluded),boundedScrollGestures:2*(scanRound+1)};
  assertActive();await fs.writeFile(path.join(source,'packet.json.tmp'),JSON.stringify({binding:hash({goal:lease.goalId,digest:lease.criteriaDigest,keyword,scanRound,exclusionDigest:hash(excluded)}),packetDigest:hash(packet),packet},null,2));assertActive();await fs.rename(path.join(source,'packet.json.tmp'),path.join(source,'packet.json'));return packet;
 };
 return createRecentFirstAdapter({store,discoverPage,authors,bufferTarget:policy.bufferTarget??8});
}
