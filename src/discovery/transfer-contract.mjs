import { demand, text, normalizeRows, digest } from '../domain.mjs';
export function normalizeTransferRequest(command,input){
 const preview=command==='previewDiscoveryTransfer';
 const keys=preview?['projectId','batchId','queryId','candidateKeys']:['operationId','projectId','batchId','queryId','candidateKeys','previewDigest','expectedProductVersion','expectedConfigVersion','reviewAcknowledged','reviewNote'];
 demand(input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)),'invalid_input','转入请求字段无效');
 const r=JSON.parse(JSON.stringify(input));
 for(const k of ['projectId','batchId',...(preview?[]:['operationId'])])demand(typeof r[k]==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r[k]),'invalid_input','项目、批次或原操作编号无效');
 demand(typeof r.queryId==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(r.queryId),'invalid_input','需求编号无效');
 demand(Array.isArray(r.candidateKeys)&&r.candidateKeys.length>0&&r.candidateKeys.length<=20&&new Set(r.candidateKeys).size===r.candidateKeys.length&&r.candidateKeys.every(k=>typeof k==='string'&&/^(douyin|xiaohongshu|bilibili):[A-Za-z0-9_-]{1,200}$/.test(k)),'invalid_input','每次选择1—20位不重复候选');r.candidateKeys.sort();
 if(!preview){for(const k of ['expectedProductVersion','expectedConfigVersion'])demand(Number.isSafeInteger(r[k])&&r[k]>0&&r[k]<2147483647,'invalid_input','核查版本无效');demand(typeof r.previewDigest==='string'&&/^[a-f0-9]{64}$/.test(r.previewDigest)&&r.reviewAcknowledged===true,'review_required','需先预览并由人员核查');r.reviewNote=text(r.reviewNote,'转入核查说明',2000);}
 return r;
}

export function discoveryTransferMaterial(candidate,evidence,source){
 demand(candidate.profile.state==='consistent'&&candidate.profile.name,'source_conflict','源资料存在冲突或没有名称，先核查源资料');
 demand(!candidate.flags.includes('work_owner_conflict'),'source_conflict','作品归属冲突，不能直接转入');
 demand(!candidate.summary.works.some(w=>w.titleState==='conflicting'),'source_conflict','作品标题冲突，先核查源资料');
 const profile=normalizeRows([{platform:candidate.platform,stableId:candidate.creatorId,name:candidate.profile.name,
  profileUrl:evidence[0]?.creatorUrl,works:[]}])[0];
 const byWork=new Map();
 for(const e of evidence)if(e.work&&e.workAttribution==='consistent'&&!byWork.has(e.work.id))byWork.set(e.work.id,e);
 const selected=[...byWork.values()].sort((a,b)=>(b.work.publishedAt??'').localeCompare(a.work.publishedAt??'')||a.work.id.localeCompare(b.work.id)).slice(0,20);
 const works=selected.map(e=>{
  const stat=candidate.summary.works.find(w=>w.workId===e.work.id),plays=stat?.metrics.plays;
  const exact=plays?.status==='available'?plays.value:null;
  demand(Date.parse(stat?.observedAt??e.observedAt)<=Date.now(),'invalid_input','观察时间不能在未来');
  return {externalId:e.work.id,title:e.work.title||'标题未提供',url:e.work.url,observedAt:stat?.observedAt??e.observedAt,
   views:exact!==null&&BigInt(exact)<=BigInt(Number.MAX_SAFE_INTEGER)?Number(exact):null,viewsExact:exact,
   excerpt:`合成发现来源；内容规则：${candidate.match.state}；样本${candidate.summary.sampleCount}条。需人员另做带证据分析，不能视为名单确认。`,
   source:`发现批次 ${source.batchId} / ${source.queryId}`,verification:'synthetic_discovery_transfer',
   discovery:{...source,sourceEvidenceIds:evidence.filter(v=>v.work?.id===e.work.id).map(v=>v.evidenceId).sort(),
    metrics:stat?.metrics??null,summary:candidate.summary.metrics,match:candidate.match.state}};
 });
 return {profile,works,sourceDigest:digest({candidate,evidence,source}),omittedWorks:Math.max(0,byWork.size-20)};
}
