const core=['likes','comments','favorites','shares'];
export function diagnoseCreatorSample(row,{asOf,windowDays=180,target=20}={}){
 const works=row.recent?.works??[],timeline=row.timeline??[],latest=timeline.map(w=>w.publishedAt).filter(t=>Number.isFinite(Date.parse(t))).sort().at(-1)??null,cutoff=Date.parse(asOf)-windowDays*86400000,last=row.pages?.at(-1),reasons=[];
 const add=(code,evidence)=>reasons.push({code,evidence});
 if(row.basic?.readiness?.state==='loading_timeout'||row.basic?.state==='loading_timeout'||/loading_timeout/.test(row.recent?.stopReason??''))add('loading_not_completed',{basic:row.basic?.state,readiness:row.basic?.readiness?.state,stopReason:row.recent?.stopReason});
 if(!row.basic?.identityBound)add('profile_identity_not_bound',{state:row.basic?.state});
 if(!['exact_page_match','rounded_page_compatible','ocr_exact_page_display'].includes(row.basic?.followers?.status))add('followers_not_verified',{status:row.basic?.followers?.status??'not_attempted'});
 if(row.contentAccess?.state==='private_account')add('private_account_content_unavailable',{evidence:row.contentAccess.evidence,followRequestSent:false});
 else if(!works.length&&timeline.length&&latest&&Date.parse(latest)<cutoff)add('observed_works_outside_window',{latestObserved:latest,windowDays,observedTimeline:timeline.length,observedEnd:last?.hasMore===false,fullAccountConclusion:false});
 else if(!works.length)add('no_eligible_sample_observed',{timeline:timeline.length,stopReason:row.recent?.stopReason,fullAccountConclusion:false});
 if(works.length<target&&/page_limit|scroll_limit/.test(row.recent?.stopReason??''))add('pagination_budget_reached',{observed:works.length,target,lastHasMore:last?.hasMore??null});
 else if(works.length>0&&works.length<target&&last?.hasMore===false)add('observed_list_ended_below_target',{observed:works.length,target,fullAccountConclusion:false});
 const missing=[];for(const w of works)for(const metric of core)if(w.metrics?.[metric]?.status!=='available')missing.push({workId:w.workId,metric,status:w.metrics?.[metric]?.status??'not_observed'});
 const detailTimeouts=(row.issues??[]).filter(x=>x.startsWith('detail_loading_timeout:')).map(x=>x.split(':')[1]);if(detailTimeouts.length)add('detail_audit_not_ready',{workIds:detailTimeouts,selectedFieldLossObserved:missing.length>0,causalLinkVerified:false});
 if(missing.length)add('missing_selected_metric_fields',{fields:missing});
 if(row.content?.searchIssue)add('content_search_not_ready',{issue:row.content.searchIssue,doesNotInvalidateInteractionSnapshot:true});
 const unavailableOcr=(row.issues??[]).filter(x=>x.startsWith('local_metric_ocr_unavailable:')||x==='local_follower_ocr_unavailable');if(unavailableOcr.length)add('local_ocr_unavailable',{count:unavailableOcr.length});
 const rejected=(row.visualMetrics??[]).flatMap(v=>(v.results??[]).filter(r=>!r.accepted&&!['existing_value_preserved'].includes(r.state)).map(r=>({workId:v.workId,metric:r.metric,state:r.state})));if(rejected.length)add('visual_value_not_accepted',{fields:rejected});
 const diagnostics=row.responseIssues??[];for(const category of [...new Set(diagnostics.map(d=>d.category))])add(category,{count:diagnostics.filter(d=>d.category===category).length,selectedFieldLossObserved:missing.length>0,causalLinkVerified:false,diagnostics:diagnostics.filter(d=>d.category===category)});
 const slowRecovered=(row.responseReads??[]).filter(r=>r.slow&&r.state==='processed');if(slowRecovered.length)add('response_slow_recovered',{count:slowRecovered.length,readIds:slowRecovered.map(r=>r.id),maxElapsedMs:Math.max(...slowRecovered.map(r=>r.elapsedMs)),hardTimeoutsNotIncluded:true});
 if(row.recent?.pagination?.cycle)add('pagination_cursor_stalled',{nextCursor:row.recent.pagination.nextCursor});
 const opaque=(row.issues??[]).filter(x=>x==='bounded_response_unreadable').length-diagnostics.length;if(opaque>0)add('legacy_response_issue_not_attributable',{count:opaque,rootCauseVerified:false});
 const visual=works.flatMap(w=>(w.visualMetricEvidence??[]).filter(e=>e.accepted).map(e=>({workId:w.workId,metric:e.metric}))),counterTypes=Object.fromEntries(core.map(k=>[k,{available:works.filter(w=>w.metrics?.[k]?.status==='available').length,total:works.length}]));
 return{creatorId:row.creatorId,name:row.name,followers:row.basic?.followers,identityBound:row.basic?.identityBound===true,recent:works.length,video:works.filter(w=>w.workType==='video').length,image:works.filter(w=>w.workType==='image').length,latestObserved:latest,stopReason:row.recent?.stopReason,reasons,metrics:counterTypes,missingFields:missing,naturalOcrFilled:visual.length,naturalOcrEvidence:visual,fullAccountCoverageVerified:false};
}
export function summarizeOcrStability(visits){
 const fields=visits.flatMap(v=>(v.checks??[]).map(c=>({...c,pass:v.pass,creatorId:v.creatorId,workId:v.workId}))),exact=fields.filter(c=>c.displayKind==='exact_display'),rounded=fields.filter(c=>c.displayKind==='rounded_display'),labels=fields.filter(c=>c.displayKind==='unreadable');
 return{visits:visits.length,authors:new Set(visits.map(v=>v.creatorId)).size,passes:[...new Set(visits.map(v=>v.pass))],fieldAttempts:fields.length,exactVisible:exact.length,exactRecovered:exact.filter(c=>c.accepted&&c.displayMatches).length,exactConflicts:exact.filter(c=>c.accepted&&!c.displayMatches&&!c.counterChangedDuringObservation),exactUnfilled:exact.filter(c=>!c.accepted),roundedDisplays:rounded.length,roundedMatched:rounded.filter(c=>c.displayMatches).length,nonNumericDisplays:labels.length,followersMatched:visits.filter(v=>v.followerMatches).length,followersAttempted:visits.length,results:fields,naturalMissingData:false};
}
