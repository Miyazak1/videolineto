import {hash} from './candidates.mjs';
const metrics=['likes','comments','favorites','shares','plays'];
const counter=m=>m?.status==='available'&&typeof m.value==='string'&&/^(0|[1-9][0-9]*)$/.test(m.value)?BigInt(m.value):null;
export function compareObservedCaptures(before,after){
 if(before?.sourceKind!=='live_browser'||after?.sourceKind!=='live_browser'||!Array.isArray(before.rows)||!Array.isArray(after.rows))throw Error('explicit live-browser snapshots required');
 const unique=rows=>{const map=new Map();for(const r of rows){if(map.has(r.creatorId))throw Error('duplicate creator snapshot');map.set(r.creatorId,r);}return map;},old=unique(before.rows),fresh=unique(after.rows),rows=[];
 for(const [creatorId,current] of fresh){const prior=old.get(creatorId);if(!prior)throw Error('foreign creator cannot be compared');
  const workMap=list=>{const map=new Map();for(const w of list??[]){if(w.creatorId!==creatorId||map.has(w.workId))throw Error('mixed or duplicate work snapshot');map.set(w.workId,w);}return map;},a=workMap(prior.recent?.works),b=workMap(current.recent?.works),works=[];
  for(const [workId,next] of b){const prev=a.get(workId);if(!prev)continue;
   const reason=prev.workType!==next.workType?'work_type_conflict':prev.publishedAt!==next.publishedAt?'publication_time_conflict':!Number.isFinite(Date.parse(prev.observedAt))||!Number.isFinite(Date.parse(next.observedAt))||Date.parse(next.observedAt)<=Date.parse(prev.observedAt)?'observation_order_invalid':null;
   works.push({workId,sourceUrl:next.sourceUrl,title:next.title,workType:next.workType,beforeAt:prev.observedAt,afterAt:next.observedAt,elapsedMs:Date.parse(next.observedAt)-Date.parse(prev.observedAt),sourceEntryChanged:prev.sourcePath!==next.sourcePath,excludedReason:reason,
    metrics:Object.fromEntries(metrics.map(k=>{const x=counter(prev.metrics?.[k]),y=counter(next.metrics?.[k]);return[k,{before:x?.toString()??null,after:y?.toString()??null,delta:!reason&&x!==null&&y!==null?(y-x).toString():null,state:reason?'excluded':x===null||y===null?'missing_pair':y<x?'observed_decrease_requires_review':'observed_change'}];}))});
  }
  rows.push({creatorId,name:current.name,matchedWorks:works.length,beforeWorkCount:a.size,afterWorkCount:b.size,newWorkIds:[...b.keys()].filter(id=>!a.has(id)),notObservedAgainIds:[...a.keys()].filter(id=>!b.has(id)),works,
   summaries:Object.fromEntries(metrics.map(k=>{const valid=works.filter(w=>w.metrics[k].delta!==null),sum=field=>valid.reduce((n,w)=>n+BigInt(w.metrics[k][field]),0n).toString();return[k,{comparable:valid.length,matched:works.length,missingOrExcluded:works.length-valid.length,before:valid.length?sum('before'):null,after:valid.length?sum('after'):null,delta:valid.length?sum('delta'):null,decreases:valid.filter(w=>w.metrics[k].state==='observed_decrease_requires_review').length}];})),
   providerDataTimeVerified:false,dailyGrowth:null,comparisonMeaning:'difference_between_two_browser_observations_not_daily_growth'});
 }
 return{version:'browser-observation-changes.1',beforeDigest:hash(before),afterDigest:hash(after),rows,actualPlatformDataFreshnessVerified:false,businessWrites:0,paidCalls:0};
}
