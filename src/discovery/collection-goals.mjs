import {projectDouyinWork} from './douyin-browser-evidence.mjs';
import {normalizeDouyinEvidenceText as norm} from './douyin-description.mjs';
import {summarizeWorks} from './analytics.mjs';
export const goalPolicy={version:'creator-collection-goals.1',recentTarget:20,windowDays:180,minimumMetricSample:10,maxProfilePages:4,maxContentDetails:4,detailAuditCount:3};
export function needsRecentContentSearch(works,{contentKeyword,windowDays=180},asOf){
 if(!contentKeyword)return false;
 const cutoff=Date.parse(asOf)-windowDays*86400000;
 return new Set((works??[]).filter(w=>w.titleComplete===true&&typeof w.title==='string'&&w.title.toLocaleLowerCase().includes(contentKeyword.toLocaleLowerCase())&&Date.parse(w.publishedAt)>=cutoff&&Date.parse(w.publishedAt)<=Date.parse(asOf)).map(w=>w.workId)).size<2;
}
export function selectUnboundContentDetails(row,policy,asOf){
 const source=row.content.searchWorks?.length?row.content.searchWorks:row.recent.works;
 const cutoff=Date.parse(asOf)-policy.windowDays*86400000;
 return source.filter(w=>(policy.recentContentOnly===false||(Date.parse(w.publishedAt)>=cutoff&&Date.parse(w.publishedAt)<=Date.parse(asOf)))&&!row.content.works.some(c=>c.workId===w.workId)).slice(0,policy.maxContentDetails);
}
export function bindSemanticProfileName(nodes,expected){if(typeof expected!=='string'||!expected.trim()||!Array.isArray(nodes))return null;return nodes.find(n=>typeof n.text==='string'&&norm(n.text)===norm(expected))??null;}
export function profileContentAccess(text){const t=String(text??'');return /(?:^|\n)\s*私密(?:账号|帐号)\s*(?:\n|$)/.test(t)&&/发起关注请求[，,]?\s*通过后(?:即)?可查看/.test(t)?{state:'private_account',contentAvailable:false,followRequestSent:false,evidence:'页面显示私密账号；需通过关注请求才能查看内容'}:{state:'no_explicit_content_restriction',contentAvailable:null,followRequestSent:false};}
export const exactCounter=v=>{const s=typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;return typeof s==='string'&&/^(0|[1-9][0-9]*)$/.test(s)&&BigInt(s)<=9223372036854775807n?s:null;};
export function inspectGoalWork(raw,options){
 const work=projectDouyinWork(raw,options);if(!work)return null;
 const image=Array.isArray(raw.images)&&raw.images.length>0||Boolean(raw.image_post_info?.images?.length);
 const video=!image&&(raw.aweme_type===0||Number.isFinite(raw.video?.duration)&&raw.video.duration>0&&Boolean(raw.video?.play_addr?.url_list?.length));
 const workType=image?'image':video?'video':'unknown';
 const stat=raw.statistics??{};
 return{...work,workType,sourceUrl:`https://www.douyin.com/${workType==='image'?'note':'video'}/${work.workId}`,
  typeEvidence:{rawType:raw.aweme_type??null,hasImages:Boolean(image),hasTimedVideo:Boolean(video)},
  playProbe:{path:options.sourcePath,fields:['play_count','view_count','playCount','vv_count'].map(field=>({field,present:Object.hasOwn(stat,field),value:exactCounter(stat[field])})),keys:Object.keys(stat).filter(k=>/play|view|vv/i.test(k)).slice(0,20),decision:'not_page_verified_not_used'},
  // A returned play_count can be a default zero. Expose probes; only a separately
  // verified public play counter can be promoted to an available metric.
  publicMetricSemanticsVerified:false};
}
export function bindFollowers(responseValue,headerText){
 const value=exactCounter(responseValue),text=String(headerText??'').replace(/,/g,'');
 const match=text.match(/粉丝\s*[:：]?\s*(\d+(?:\.\d+)?\s*[万亿]?)/)||text.match(/(\d+(?:\.\d+)?\s*[万亿]?)\s*粉丝/);
 const pageText=match?.[1]?.replace(/\s/g,'')??null;
 if(value===null)return{value:null,status:'not_provided',pageText};
 if(!pageText)return{value,status:'response_only_page_counter_unbound',pageText};
 if(/^\d+$/.test(pageText))return{value,status:BigInt(pageText)===BigInt(value)?'exact_page_match':'page_response_conflict',pageText};
 const m=pageText.match(/^(\d+(?:\.\d+)?)([万亿])$/),scale=m?.[2]==='亿'?100000000:10000,shown=m?Number(m[1])*scale:NaN;
 const unit=m?scale/10**(m[1].split('.')[1]?.length??0):NaN;
 return{value,status:Number.isFinite(shown)&&Math.abs(Number(value)-shown)<unit?'rounded_page_compatible':'page_response_conflict',pageText};
}
export function selectProfileFollowers(response,headerText,identityBound){
 if(!identityBound)return{value:null,status:'identity_not_bound'};
 const candidates=['follower_count','mplatform_followers_count'].filter(field=>exactCounter(response[field])!==null).map(field=>({field,...bindFollowers(response[field],headerText)}));
 const matching=candidates.filter(c=>['exact_page_match','rounded_page_compatible'].includes(c.status));
 return{...(matching.find(c=>c.status==='exact_page_match')??matching[0]??candidates[0]??{value:null,status:'not_provided'}),metric:'public_profile_display_followers',candidates};
}
export function parseDetailCounterLines(infoText,expectedTitle){
 const before=String(infoText??'').split(/举报|发布时间/)[0],lines=before.split(/\n/).map(t=>t.trim()).filter(Boolean),tail=lines.slice(-4);
 if(typeof expectedTitle!=='string'||norm(lines.slice(0,-4).join(''))!==norm(expectedTitle))return null;
 if(tail.length!==4||tail.some(v=>!/^\d+(?:\.\d+)?[万亿]?$/.test(v)))return null;
 return Object.fromEntries(['likes','comments','favorites','shares'].map((k,i)=>[k,tail[i]]));
}
export function detailControlsReady(infoText,expectedTitle){
 return Boolean(detailCounterTokens(infoText,expectedTitle));
}
export function bindVisibleCounterTokens(values){const labels=[['点赞'],['评论','抢首评'],['收藏'],['分享']];if(!Array.isArray(values)||values.length!==4)return null;const tail=values.map(v=>String(v??'').trim());return tail.every((v,i)=>/^\d+(?:\.\d+)?[万亿]?$/.test(v)||labels[i].includes(v))?Object.fromEntries(['likes','comments','favorites','shares'].map((k,i)=>[k,tail[i]])):null;}
export function detailMetricsReady(s){return Boolean(s.urlBound&&(s.response||s.pageIdentityBound)&&(s.controlsReady||s.legacyTokens));}
export function detailCounterTokens(infoText,expectedTitle){
 const lines=String(infoText??'').split(/举报|发布时间/)[0].split(/\n/).map(t=>t.trim()).filter(Boolean),tail=lines.slice(-4);
 if(typeof expectedTitle!=='string'||norm(lines.slice(0,-4).join(''))!==norm(expectedTitle)||tail.length!==4)return null;
 return bindVisibleCounterTokens(tail);
}
export function selectRecentWorks(works,asOf,policy=goalPolicy){const cutoff=Date.parse(asOf)-policy.windowDays*86400000;return [...new Map(works.map(w=>[w.workId,w])).values()].filter(w=>w.publishedAt&&Date.parse(w.publishedAt)>=cutoff&&Date.parse(w.publishedAt)<=Date.parse(asOf)).sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||a.workId.localeCompare(b.workId)).slice(0,policy.recentTarget);}
export function summarizeGoalPerformance(row,asOf,policy=goalPolicy){
 const works=row.recent?.works??[],creatorId=row.creatorId,fields=['platform','creatorId','workId','sourceUrl','publishedAt','observedAt','providerDataAt','freshness','metrics','workType'];
 const input=works.map(w=>Object.fromEntries(fields.map(k=>[k,w[k]])));
 const byType=Object.fromEntries(['video','image'].map(workType=>[workType,summarizeWorks(input,{platform:'douyin',creatorId,asOf,workType,windowDays:policy.windowDays,maxWorks:policy.recentTarget})]));
 const counted=works.filter(w=>['video','image'].includes(w.workType)),enough=counted.length>=policy.recentTarget;
 return{target:policy.recentTarget,observedInWindow:works.length,typedCount:counted.length,unknownTypeCount:works.filter(w=>w.workType==='unknown').length,
  coverage:enough?'bounded_target_reached':'target_not_reached',stopReason:row.recent?.stopReason??'not_started',fullAccountCoverageVerified:false,
  metricCoverage:Object.fromEntries(['likes','comments','favorites','shares','plays'].map(k=>[k,{valid:counted.filter(w=>w.metrics[k]?.status==='available').length,total:counted.length}])),
  byType,statisticsAcceptance:Object.values(byType).some(s=>s.sampleCount>=policy.minimumMetricSample&&['likes','comments','favorites','shares'].every(k=>s.metrics[k].validCount===s.sampleCount))?'minimum_sample_available_page_audit_still_required':'insufficient_sample_or_metrics',minimumSamplesByType:Object.fromEntries(Object.entries(byType).map(([k,s])=>[k,s.sampleCount>=policy.minimumMetricSample])),
  trendAcceptance:Object.fromEntries(Object.entries(byType).map(([k,v])=>[k,v.comparisons.likes.state])),playAvailability:counted.some(w=>w.metrics.plays.status==='available')?'observed':'not_verified',
  caveat:'chronological_public_sample_not_full_account_or_same_work_growth'};
}
