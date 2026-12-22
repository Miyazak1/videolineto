import {hash} from './candidates.mjs';
export const priorityLabels={review_blocker:'先核查阻断',complete_fields:'先补已有字段',refresh_evidence:'先更新观察',expand_sample:'再扩近期样本',verify_relevance:'先确认相关性',manual_review:'等待人员复核'};
const ranks={review_blocker:0,complete_fields:1,refresh_evidence:2,expand_sample:3,verify_relevance:4,manual_review:5};
export function prioritizeEvidence(candidate){
 const c=candidate;if(!c||!['needs_review','needs_evidence','potentially_relevant','unclassified','recommendable'].includes(c.state)||!Array.isArray(c.gaps)||!Array.isArray(c.actions)||!/^[a-f0-9]{64}$/.test(c.basisDigest))throw new TypeError('bound triage preview candidate required');
 const gaps=new Set(c.gaps.map(g=>g.code));let code,reason,now,later;
 if(c.state==='needs_review'){
  code='review_blocker';reason='归属、文本或排除语境有阻断，先核清，不能靠扩样绕过。';now=['核查作者归属、文本冲突和排除词语境'];later=['解决冲突后，以新证据重新分层，再决定是否补字段或扩样'];
 }else if(['potentially_relevant','unclassified'].includes(c.state)){
  code='verify_relevance';reason=c.state==='unclassified'?'当前没有足够主题线索；先核查是否值得补证，不自动扩大取数。':'仅有部分主题线索；先核查完整主题和表达，再决定是否扩样。';now=['核查需求维度、公开简介和已有标题，保留不确定'];later=['主题线索得到核实后重新分层，再补缺失字段或近期样本'];
 }else if(c.state==='recommendable'){
  code='manual_review';reason=c.policyVersion==='content-evidence.2'?'内容依据已足够；覆盖提示仍保留，名单和商业适配另行复核。':'内容规则条件已满足，本次不继续补证；仍需人员独立核查。';now=['复核现有内容依据，另行决定是否确认名单'];later=[c.policyVersion==='content-evidence.2'?'可选补充覆盖和表现样本；只有影响内容判断的缺口才阻断推荐':'仅在依据失效或新增问题后重新制定补证计划'];
 }else if(c.policyVersion==='content-evidence.2'){
  if(gaps.has('titles_incomplete_or_unknown')){code='complete_fields';reason='尚缺可核实的独立内容证据，先补全已有标题。';now=['核实已有标题原文及作者归属'];later=['仍缺内容支持时再补不同作品，不要求先取得全量或连续10条'];}
  else if(gaps.has('observations_stale')){code='refresh_evidence';reason='有效内容支持不足且观察已过期，先更新观察。';now=['更新已有作品观察，保留新旧证据'];later=['按内容依据重新评估；覆盖缺口继续作为提示'];}
  else{code='expand_sample';reason='已有主题方向但独立作品支持不足；补内容证据，不以全量覆盖为前提。';now=['补充至少两条不同作品的可核实主题证据，或按更高业务阈值执行'];later=['内容足够即可推荐；表现统计继续标注样本范围'];}
 }else if(gaps.has('titles_incomplete_or_unknown')||gaps.has('profile_completeness_unknown_or_truncated')){
  code='complete_fields';reason='主题已有线索，但已有资料被截断或缺失；先核实原资料，避免直接扩大样本。';now=[];if(gaps.has('titles_incomplete_or_unknown'))now.push('补全已有作品标题，并核对原作品归属');if(gaps.has('profile_completeness_unknown_or_truncated'))now.push('核实完整简介；若完整标题已能独立支持主题，简介可保留为非阻断提示');later=['字段补全后重新分层；观察过期先更新，样本仍不足再扩样'];
 }else if(gaps.has('observations_stale')){
  code='refresh_evidence';reason='现有观察已经过期，先更新核实，旧观察不能充作当前有效支持。';now=['更新已有资料的观察时点，保留旧观察与新证据的对应关系'];later=['更新后重新分层，仍缺连续近期作品时再制定扩样范围'];
 }else{
  code='expand_sample';reason='主题线索和现有字段已可核查，下一步补近期连续样本；不按未知调用成本排序。';now=['核实按时间连续的近期10条独立作品，必要时最多30条'];later=['补证后重新分层，未达条件继续保留待补证，不自动确认'];
 }
 return {version:'evidence-priority.1',code,label:priorityLabels[code],rank:ranks[code],reason,now,later,basisDigest:hash({candidateKey:c.key,state:c.state,gaps:c.gaps,planBasisDigest:c.basisDigest}),costEstimate:null,executionAllowed:false,automaticPromotion:false};
}
