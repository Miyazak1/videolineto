const metrics=new Set(['followers','likes','comments','favorites','shares']);
export function parseVisualCounter(text){
 const compact=String(text??'').replace(/粉\s*丝|点\s*赞|评\s*论|收\s*藏|分\s*享/g,'').trim();const m=compact.match(/^(\d[\d,]*(?:\.\d+)?\s*[万亿]?)$/);if(!m)return{state:'unreadable',value:null};
 const token=m[1].replace(/\s/g,'');if(token.includes(',')&&!/^\d{1,3}(,\d{3})+$/.test(token))return{state:'unreadable',value:null};
 const raw=token.replace(/,/g,'');if(/^\d+$/.test(raw)&&BigInt(raw)<=9223372036854775807n)return{state:'exact_display',value:BigInt(raw).toString(),display:raw};
 if(/^\d+(?:\.\d+)?[万亿]$/.test(raw))return{state:'rounded_display',value:null,display:raw};return{state:'unreadable',value:null};
}
export function reconcileVisualCounter({metric,identityBound,reads,existing={value:null,status:'not_provided'},evidence}){
 if(!metrics.has(metric))throw Error('only visible core counters supported');
 let bound=false;try{const u=new URL(evidence?.sourceUrl);bound=u.protocol==='https:'&&u.hostname==='www.douyin.com'&&!u.search&&!u.hash&&/^MS4[A-Za-z0-9_-]{7,197}$/.test(evidence.creatorId)&&evidence.metric===metric&&/^[a-f0-9]{64}$/.test(evidence.imageDigest)&&Number.isFinite(Date.parse(evidence.observedAt))&&(metric==='followers'?u.pathname==='/user/'+evidence.creatorId:/^\d{10,30}$/.test(evidence.workId)&&new RegExp('^/(video|note)/'+evidence.workId+'$').test(u.pathname));}catch{}
 if(!identityBound||!bound)return{state:'unbound',metric,accepted:false,existing};
 if(!Array.isArray(reads)||reads.length<2)return{state:'insufficient_reads',metric,accepted:false,existing};
 const parsed=reads.map(parseVisualCounter),first=parsed[0];if(first.state==='unreadable'||parsed.some(p=>p.state!==first.state||p.display!==first.display))return{state:'recognition_disagreement',metric,accepted:false,existing};
 if(existing.status==='available'&&existing.value!==null)return{state:first.state==='exact_display'&&first.value!==existing.value?'existing_value_conflict':'existing_value_preserved',metric,accepted:false,existing,visual:first,evidence};
 return{state:first.state,metric,accepted:first.state==='exact_display',replacement:first.state==='exact_display'?{value:first.value,status:'available'}:null,visual:first,evidence,confidenceAvailable:false,agreementMeaning:'same_local_engine_two_scales_not_independent_verification'};
}
export function applyVisualCounters(work,results){
 const updated=structuredClone(work),filled=[];
 for(const r of results??[]){if(!['likes','comments','favorites','shares'].includes(r.metric)||!r.accepted||r.evidence?.creatorId!==work.creatorId||r.evidence?.workId!==work.workId||updated.metrics[r.metric]?.status==='available')continue;
  const verified=reconcileVisualCounter({metric:r.metric,identityBound:true,reads:r.reads,evidence:r.evidence,existing:updated.metrics[r.metric]});if(!verified.accepted||verified.replacement.value!==r.replacement?.value)continue;
  updated.metrics[r.metric]=verified.replacement;filled.push(r.metric);(updated.visualMetricEvidence??=[]).push({...verified,evidence:r.evidence});
 }
 return{work:updated,filled};
}
