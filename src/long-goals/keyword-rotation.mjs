import {requireValue} from './contract.mjs';
export const keywordRotationVersion='bounded-keyword-round-robin.1';
export function initialKeywordRotation(count){
 requireValue(Number.isSafeInteger(count)&&count>=1&&count<=6,'invalid_keyword_rotation');
 return {scheduler:keywordRotationVersion,keywordIndex:0,scanRound:0,emptyRounds:0,words:Array.from({length:count},()=>({scanRound:0,emptyRounds:0,closedReason:null}))};
}
export function reopenKeywordRotation(state){
 requireValue(state.scheduler===keywordRotationVersion&&state.words.every(w=>w.closedReason),'invalid_keyword_rotation');
 const words=state.words.map(w=>({...w,emptyRounds:0,closedReason:null}));
 return {...initialKeywordRotation(words.length),words,scanRound:words[0].scanRound};
}
// Rotate after each bounded discovery slice, even if that word keeps finding
// new authors. Each word retains its own cursor and empty-round budget.
export function advanceKeywordRotation(state,{fresh,coverageStop}){
 requireValue(state.scheduler===keywordRotationVersion&&Array.isArray(state.words)&&state.words.length>=1&&state.words.length<=6&&Number.isSafeInteger(fresh)&&fresh>=0,'invalid_keyword_rotation');
 const current=state.words[state.keywordIndex];requireValue(current&&!current.closedReason&&current.scanRound===state.scanRound,'invalid_keyword_rotation');
 const words=state.words.map(w=>({...w})),word=words[state.keywordIndex];word.scanRound++;word.emptyRounds=fresh?0:word.emptyRounds+1;
 if(coverageStop==='pagination_not_confirmed')word.closedReason='pagination';
 else if(coverageStop==='observed_video_range_end')word.closedReason='range_end';
 else if(word.emptyRounds>=3)word.closedReason='no_new';
 for(let offset=1;offset<=words.length;offset++){
  const keywordIndex=(state.keywordIndex+offset)%words.length;
  if(!words[keywordIndex].closedReason)return {scheduler:keywordRotationVersion,words,keywordIndex,scanRound:words[keywordIndex].scanRound,emptyRounds:words[keywordIndex].emptyRounds};
 }
 const stopReason=words.some(w=>w.closedReason==='pagination')?'recent_search_pagination_requires_review':words.every(w=>w.closedReason==='range_end')?'recent_search_range_end_requires_review':'recent_source_no_new_authors_requires_review';
 return {scheduler:keywordRotationVersion,words,keywordIndex:state.keywordIndex,scanRound:word.scanRound,emptyRounds:word.emptyRounds,draining:true,stopReason};
}
