import {hash,mergeSearchHits} from './candidates.mjs';
import {triageCandidates} from './triage.mjs';
import {hasTerm} from './matching.mjs';

// Content-only selection. Never changes statistical samples or account ownership.
export function supplementSavedBoundTitles({row,raw,criteria,asOf}){
 if(raw.creatorId!==row.creatorId||raw.sourceUrl!==row.profileUrl||!Number.isFinite(Date.parse(asOf)))throw Error('saved_content_identity_mismatch');
 const groups=criteria.topics.map((terms,i)=>({id:'topic'+i,terms}));
 const candidates=(raw.content?.works??[]).filter(w=>w.creatorId===row.creatorId&&w.titleComplete===true&&['bound_profile_card','bound_detail_description'].includes(w.titleBinding)&&typeof w.title==='string'&&w.title.length>0&&w.title.length<=2000&&/^\d{10,30}$/.test(w.workId)&&w.sourceUrl===`https://www.douyin.com/${w.workType==='image'?'note':'video'}/${w.workId}`);
 const scope={projectId:'isolated_pending_evidence',runId:'saved_'+hash({creator:row.creatorId,asOf}).slice(0,24),queryId:'content'};
 const profile=row.profile?.creatorId===row.creatorId&&row.profile.sourceUrl===row.profileUrl?row.profile:null;
 const relevant=w=>groups.some(g=>g.terms.some(t=>hasTerm(w.title,t)))&&Date.parse(w.publishedAt)>=Date.parse(asOf)-criteria.windowDays*86400000;
 // Preserve every version of a selected work so conflicts cannot be hidden.
 const ids=[...new Set([...candidates].sort((a,b)=>Number(relevant(b))-Number(relevant(a))||(b.publishedAt??'').localeCompare(a.publishedAt??'')).map(w=>w.workId))].slice(0,30);
 const selected=candidates.filter(w=>ids.includes(w.workId));
 const hits=selected.map((w,i)=>({scope,hitId:'saved_'+i,platform:'douyin',creatorId:row.creatorId,creatorUrl:row.profileUrl,name:row.name,bio:profile?.bioBound?profile.bio:null,observedAt:w.observedAt,source:{kind:'browser_profile_work',keyword:'已保存完整标题补证',pageToken:null,rank:i+1,url:w.sourceUrl},work:{id:w.workId,url:w.sourceUrl,title:w.title,publishedAt:w.publishedAt}}));
 if(!hits.length)return {content:row.content,changed:false,eligibleBoundTitles:0,newSupportIds:[],selection:'topic_evidence_only_not_metric_sampling'};
 const merged=mergeSearchHits({scope,sourceKind:'live_browser',asOf,hits});
 const quality={scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:true,profileComplete:profile?.bioBound===true?true:null}))),coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'curated',contiguous:false,workIds:ids}))};
 const content=triageCandidates(merged,{groups,minimumSupportingWorks:2},quality).results[0];
 const previous=new Set((row.content?.works??[]).filter(w=>w.supporting&&w.recent&&w.complete&&!w.conflict).map(w=>w.workId));
 const newSupportIds=content.works.filter(w=>w.supporting&&w.recent&&w.complete&&!w.conflict&&!previous.has(w.workId)).map(w=>w.workId);
 // This supplement cannot revoke an existing complete content result.
 const better=content.eligibleSupportingWorkCount>(row.content?.eligibleSupportingWorkCount??0)&&content.state!=='needs_review';
 return {content:better?content:row.content,changed:better,eligibleBoundTitles:candidates.length,newSupportIds,selectedWorkIds:ids,selection:'topic_evidence_only_not_metric_sampling'};
}

export function planPendingEvidence({row,diagnostics,raw,contentSupplement}){
 const gaps=[];
 if(contentSupplement?.changed)gaps.push({field:'content',category:'system',action:'recover_saved_bound_titles',state:'completed',reason:'完整标题已在原始回执，恢复内容判断；不重算互动样本'});
 if(row.ownership.state==='needs_review')gaps.push({field:'ownership',category:'manual',action:'verify_public_operator_relationship',state:'pending',reason:diagnostics.ownership==='public_company_certification_operator_unresolved'?'公司认证不能确认实际运营者，需核对本人/团队与机构关系':'现有公开简介和标题不足以确认个人运营者'});
 if(raw.basic?.response?.bio===''&&!diagnostics.completeBiographyBound)gaps.push({field:'biography',category:'unavailable',action:'retain_empty_public_biography',state:'unresolved',reason:'本轮主页返回的简介字段为空，未发现可核对的完整简介；不得凭昵称生成'});
 const needsContent=row.content.state!=='recommendable',needsSamples=diagnostics.validVideoLikes<diagnostics.requiredVideoLikes;
 if(needsContent||needsSamples){
  const incomplete=(raw.content?.searchWorks??[]).filter(w=>w.creatorId===row.creatorId&&Date.parse(w.publishedAt)>=Date.parse(raw._asOf)-180*86400000&&!raw.content.works.some(v=>v.workId===w.workId&&v.titleComplete));
  if(incomplete.length)gaps.push({field:'content',category:'system',action:'bind_known_recent_search_work_descriptions',state:'pending',workIds:[...new Set(incomplete.map(w=>w.workId))],reason:'已观察到同账号近期搜索作品，尚需打开详情核对完整标题'});
  if(needsContent&&!raw.content?.searchReadiness&&!raw.content?.searchIssue)gaps.push({field:'content',category:'system',action:'search_public_author_works_once',state:'pending',reason:'历史采集未执行作者作品搜索；旧标题曾错误抑制近期补证，可搜索原关键词并绑定详情，不保证有近期结果'});
  if(needsContent&&(raw.content?.searchIssue||raw.content?.searchReadiness&&raw.content.searchReadiness.state!=='ready'))gaps.push({field:'content',category:'system',action:'retry_incomplete_author_search_once',state:'pending',reason:'作者搜索的控件或响应未就绪，应有界复查并保留失败，不能当作零结果'});
  if(/timeout|stalled/.test(diagnostics.sourceStopReason??''))gaps.push({field:'content_and_samples',category:'system',action:'retry_incomplete_page_once',state:'pending',reason:'有明确加载或游标异常，可有界复查原页'});
  if(diagnostics.pagination.state==='page_limit'&&diagnostics.pagination.inWindow>0&&needsSamples)gaps.push({field:'samples',category:'system',action:'continue_visible_profile_pages',state:'pending',reason:'已有近期作品但有限分页尚未取得5条视频，可继续普通网页分页；不保证新增'});
  if((needsSamples&&!gaps.some(g=>g.field==='samples'&&g.category==='system'))||!gaps.some(g=>g.category==='system'&&g.state==='pending'))gaps.push({field:needsSamples?'samples':'content',category:'unavailable',action:'retain_gap_until_new_public_evidence',state:'unresolved',reason:diagnostics.pagination.state==='observed_list_end'?'本次公开列表已结束，现有作品不足以补齐近期证据；不代表全账号无作品':'本次有限页面仅有旧作或不相关内容，未证明还有可补近期作品；不能靠重试制造数据'});
 }
 return gaps;
}
