import {requireValue} from './contract.mjs';
import {initialKeywordRotation,advanceKeywordRotation,reopenKeywordRotation,keywordRotationVersion} from './keyword-rotation.mjs';

// Each committed step is discovery, preflight or metrics. File receipts are
// scoped to the immutable goal/criteria/author; the SQLite lease fences promotion.
export function createRecentFirstAdapter({store,discoverPage,authors,bufferTarget=8}){
 requireValue(typeof discoverPage==='function'&&authors&&Number.isSafeInteger(bufferTarget)&&bufferTarget>=1);
 return async({lease,signal,assertActive})=>{
  assertActive();requireValue(lease.criteria.discoveryStrategy==='recent_first','recent_first_strategy_required');
  const work=store.workState(lease),phase=lease.cursor.phase??'recent_discover';
  // Existing checkpoints keep their original scheduling interpretation.
  let d=lease.checkpoint.recentDiscovery??(lease.criteria.preflightPolicy==='active-author-preflight.3'?initialKeywordRotation(lease.criteria.keywords.length):{keywordIndex:0,scanRound:0,emptyRounds:0});
  if(d.scheduler===keywordRotationVersion&&!d.draining&&!work.pending&&d.words.every(w=>w.closedReason))d=reopenKeywordRotation(d);
  const base={observations:[],sourceKind:lease.criteria.sourceKind,checkpoint:{...lease.checkpoint,recentDiscovery:d},nextCursor:{phase:'recent_discover'}};
  if(work.author&&(phase!=='recent_discover'||work.pending>=bufferTarget||d.draining)){
   const author=work.author;
   if(phase==='recent_metrics'){
    requireValue(lease.cursor.creatorId===author.creatorId,'recent_first_author_cursor_mismatch');
    const outcome=await authors.metrics({lease,author,signal,assertActive});assertActive();
    if(outcome.refreshPreflight)return {...base,disposition:'continue',reason:'recent_preflight_expired',nextCursor:{phase:'recent_preflight',creatorId:author.creatorId}};
    requireValue(outcome.row?.creatorId===author.creatorId,'recent_first_author_result_mismatch');
    return {...base,observations:[outcome.row],collectedCreatorId:author.creatorId,disposition:'continue',reason:'recent_metrics_saved',nextCursor:{phase:work.pending>1?'recent_preflight':'recent_discover'},checkpoint:{...base.checkpoint,lastRecentAuthor:{creatorId:author.creatorId,phase:'metrics',evidence:outcome.evidence}}};
   }
   const outcome=await authors.preflight({lease,author,signal,assertActive});assertActive();requireValue(outcome.row?.creatorId===author.creatorId,'recent_first_author_result_mismatch');
   const ready=outcome.row.activeFirst?.preflightState==='ready_for_metrics';
   return {...base,observations:[outcome.row],...(ready?{}:{collectedCreatorId:author.creatorId}),disposition:'continue',reason:ready?'recent_preflight_passed':'recent_preflight_held',
    nextCursor:{phase:ready?'recent_metrics':work.pending>1?'recent_preflight':'recent_discover',...(ready?{creatorId:author.creatorId}:{})},checkpoint:{...base.checkpoint,lastRecentAuthor:{creatorId:author.creatorId,phase:'preflight',evidence:outcome.evidence}}};
  }
  if(d.draining&&!work.pending)return {...base,disposition:'wait',reason:d.stopReason??'recent_source_no_new_authors_requires_review',checkpoint:{...base.checkpoint,recentDiscovery:{...d,draining:false,emptyRounds:0}},nextCursor:{phase:'recent_discover'}};
  const keyword=lease.criteria.keywords[d.keywordIndex];requireValue(typeof keyword==='string','goal_discovery_position_invalid');
  const page=await discoverPage({lease,keyword,scanRound:d.scanRound,signal,assertActive});assertActive();
  requireValue(page.keyword===keyword&&page.requestCursor===String(d.scanRound),'goal_discovery_page_binding_mismatch');
  const known=new Set(store.knownAuthors(lease,page.authors.map(a=>a.creatorId))),fresh=page.authors.filter(a=>!known.has(a.creatorId)).length;
  const empty=fresh?0:d.emptyRounds+1,lastKeyword=d.keywordIndex+1>=lease.criteria.keywords.length;
  let next=empty>=3?lastKeyword?{...d,scanRound:d.scanRound+1,emptyRounds:0,draining:true}:{keywordIndex:d.keywordIndex+1,scanRound:0,emptyRounds:0}: {...d,scanRound:d.scanRound+1,emptyRounds:empty};
  const coverageStop=page.coverage?.stopReason,rangeReason=coverageStop==='observed_video_range_end'?'recent_search_range_end_requires_review':coverageStop==='pagination_not_confirmed'?'recent_search_pagination_requires_review':null;
  if(rangeReason)next=lastKeyword?{...d,scanRound:d.scanRound+1,emptyRounds:0,draining:true,stopReason:rangeReason}:{keywordIndex:d.keywordIndex+1,scanRound:0,emptyRounds:0};
  if(d.scheduler===keywordRotationVersion)next=advanceKeywordRotation(d,{fresh,coverageStop});
  const waiting=next.draining&&!work.pending&&!page.authors.length;
  return {...base,discoveryPage:page,disposition:waiting?'wait':'continue',reason:next.draining?(next.stopReason??'recent_source_no_new_authors_requires_review'):'recent_discovery_saved',
   checkpoint:{...base.checkpoint,recentDiscovery:waiting?{...next,draining:false,emptyRounds:0}:next},nextCursor:{phase:waiting?'recent_discover':work.pending+fresh>=bufferTarget||next.draining?'recent_preflight':'recent_discover'}};
 };
}
