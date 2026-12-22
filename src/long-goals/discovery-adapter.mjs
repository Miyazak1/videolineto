import {requireValue} from './contract.mjs';

// One durable step is one observed source page or one author operation. Buffer
// size is backpressure, not a business termination/page/round limit.
export function createContinuousDiscoveryAdapter({store,discoverPage,collectAuthor,bufferTarget=100,maxSourceRestarts=2}){
 requireValue(typeof discoverPage==='function'&&typeof collectAuthor==='function'&&Number.isSafeInteger(bufferTarget)&&bufferTarget>=1&&bufferTarget<=1000);
 requireValue(Number.isSafeInteger(maxSourceRestarts)&&maxSourceRestarts>=0&&maxSourceRestarts<=2);
 return async({lease,signal,assertActive})=>{
  assertActive();const work=store.workState(lease),d=lease.checkpoint.discovery??{keywordIndex:0,requestCursor:'0',replay:[],exhausted:false},phase=lease.cursor.phase??'discover';
  const base={observations:[],sourceKind:lease.criteria.sourceKind,checkpoint:{...lease.checkpoint,discovery:d},nextCursor:{phase:'discover'}};
  if(work.author&&(phase==='collect'||d.exhausted||work.pending>=bufferTarget)){
   const author=work.author;const outcome=await collectAuthor({lease,author,signal,assertActive,bindChild:childId=>store.bindChild(lease,author.creatorId,childId)});assertActive();
   if(!outcome?.row)return {...base,disposition:'wait',reason:outcome?.reason??'author_result_requires_reconciliation',nextCursor:{phase:'collect'}};
   requireValue(outcome.row.creatorId===author.creatorId,'goal_collected_author_mismatch');
   return {...base,observations:[outcome.row],collectedCreatorId:author.creatorId,checkpoint:{...base.checkpoint,lastAuthor:{creatorId:author.creatorId,operationKey:author.operationKey,source:outcome.source??null}},nextCursor:{phase:work.pending>1?'collect':'discover'},disposition:d.exhausted&&work.pending===1?'exhausted':'continue',reason:d.exhausted&&work.pending===1?(d.gaps?.length?'search_partial_sources_require_review':'search_exhausted'):'author_collected'};
  }
  if(d.exhausted)return {...base,disposition:'exhausted',reason:d.gaps?.length?'search_partial_sources_require_review':'search_exhausted'};
  const keyword=lease.criteria.keywords[d.keywordIndex];requireValue(typeof keyword==='string','goal_discovery_position_invalid');
  let page;try{page=await discoverPage({lease,keyword,position:{requestCursor:d.requestCursor,replay:d.replay,searchEpoch:String(d.searchEpoch??0)},signal,assertActive});}catch(e){
   if((e.code??e.message)!=='search_resume_changed')throw e;assertActive();
   if((d.restarts??0)>=maxSourceRestarts){
    if(d.keywordIndex+1>=lease.criteria.keywords.length)return {...base,disposition:'wait',reason:'search_resume_changed_requires_review'};
    const gap={keyword,keywordIndex:d.keywordIndex,requestCursor:d.requestCursor,replay:d.replay,searchEpoch:d.searchEpoch??0,restarts:d.restarts??0,reason:'search_resume_changed_requires_review',continuousCoverageVerified:false};
    const next={keywordIndex:d.keywordIndex+1,requestCursor:'0',replay:[],searchEpoch:0,restarts:0,noNewPages:0,exhausted:false,gaps:[...(d.gaps??[]),gap]};
    return {...base,checkpoint:{...base.checkpoint,discovery:next},nextCursor:{phase:work.pending?'collect':'discover'},disposition:'continue',reason:'search_keyword_deferred_requires_review'};
   }
   const next={...d,requestCursor:'0',replay:[],searchEpoch:(d.searchEpoch??0)+1,restarts:(d.restarts??0)+1};return {...base,checkpoint:{...base.checkpoint,discovery:next},sourceRestart:{keyword,fromEpoch:d.searchEpoch??0,toEpoch:next.searchEpoch,previousCursor:d.requestCursor,reason:'search_resume_changed',oldPagesRetained:true,continuousCoverageVerified:false},disposition:'continue',reason:'search_restarted_after_order_change'};
  }assertActive();page={...page,searchEpoch:String(d.searchEpoch??0)};
  requireValue(page&&page.keyword===keyword&&page.requestCursor===d.requestCursor,'goal_discovery_page_binding_mismatch');
  const ids=[...new Set(page.authors.map(a=>a.creatorId))],known=new Set(store.knownAuthors(lease,ids)),noNewPages=ids.some(id=>!known.has(id))?0:(d.noNewPages??0)+1;
  const next=page.hasMore?{...d,requestCursor:page.nextCursor,replay:[...d.replay,{requestCursor:page.requestCursor,nextCursor:page.nextCursor,identityDigest:page.identityDigest}]}:{keywordIndex:d.keywordIndex+1,requestCursor:'0',replay:[],searchEpoch:0,restarts:0,gaps:d.gaps??[],exhausted:d.keywordIndex+1>=lease.criteria.keywords.length};
  next.noNewPages=noNewPages;
  if(noNewPages>=3&&page.hasMore&&d.keywordIndex+1<lease.criteria.keywords.length){
   const gap={keyword,keywordIndex:d.keywordIndex,requestCursor:next.requestCursor,replay:next.replay,searchEpoch:d.searchEpoch??0,restarts:d.restarts??0,reason:'search_no_new_authors_requires_review',continuousCoverageVerified:false};
   const following={keywordIndex:d.keywordIndex+1,requestCursor:'0',replay:[],searchEpoch:0,restarts:0,noNewPages:0,exhausted:false,gaps:[...(d.gaps??[]),gap]};
   return {...base,discoveryPage:page,checkpoint:{...base.checkpoint,discovery:following},nextCursor:{phase:work.pending?'collect':'discover'},disposition:'continue',reason:'search_keyword_deferred_requires_review'};
  }
  return {...base,discoveryPage:page,checkpoint:{...base.checkpoint,discovery:next},nextCursor:{phase:next.exhausted||work.pending+page.authors.length>=bufferTarget?'collect':'discover'},disposition:noNewPages>=3?'wait':!page.authors.length&&!work.pending&&next.exhausted?'exhausted':'continue',reason:noNewPages>=3?'search_no_new_authors_requires_review':!page.authors.length&&!work.pending&&next.exhausted?(next.gaps?.length?'search_partial_sources_require_review':'search_exhausted'):'discovery_page_saved'};
 };
}
