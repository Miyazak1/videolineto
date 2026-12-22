import fs from'node:fs/promises';import path from'node:path';import{hash}from'../src/discovery/candidates.mjs';
import{evaluateSearchRun}from'../src/discovery/search-run.mjs';import{accountTypePolicyVersion,assessAccountTypeLegacy}from'../src/discovery/account-type.mjs';
const[source,out]=process.argv.slice(2),raw=JSON.parse(await fs.readFile(path.join(source,'latest.json'),'utf8'));
if(!raw.finishedAt||raw.strategyVersion!=='expanded-personal-ip.1')throw Error('finished original trial required');await fs.mkdir(out);
const reviewed=structuredClone(raw);reviewed.analysisMode='same_evidence_offline_policy_revision';reviewed.rawRunDigest=hash(raw);reviewed.rawRunPath=path.join(source,'latest.json');
const legacyReproduction=raw.result.merged.candidates.every(c=>hash(assessAccountTypeLegacy(c,raw.accountEvidence))===hash(raw.result.authors.find(a=>a.creatorId===c.creatorId).accountType));if(!legacyReproduction)throw Error('legacy account assessment not reproduced');
reviewed.analysisNote='这批24账号资料参与了规则调试；此页为同一批资料的离线修正规则结果，不是新的平台采集或独立准确率测试。已收紧服务项目、CEO任职、公开公司认证及已核实作品里的团队线索。真实个人身份仍待人员核验。';
reviewed.result=evaluateSearchRun(reviewed);reviewed.reviewedAt=new Date().toISOString();
const count=rows=>rows.reduce((m,a)=>(m[a.accountType.state]=(m[a.accountType.state]??0)+1,m),{});
const comparison={version:'account-type-policy-comparison.1',sourceRunDigest:hash(raw),sourceObservedAt:raw.updatedAt,policyVersion:accountTypePolicyVersion,before:count(raw.result.authors),after:count(reviewed.result.authors),
 changes:reviewed.result.authors.filter(a=>raw.result.authors.find(b=>b.creatorId===a.creatorId).accountType.state!==a.accountType.state).map(a=>({creatorId:a.creatorId,name:a.name,before:raw.result.authors.find(b=>b.creatorId===a.creatorId).accountType.state,after:a.accountType.state,evidence:a.accountType.signals})),
 legacyReproduction,accuracy:'not_measured_development_sample_requires_new_holdout_and_independent_labels',identityVerified:false};
await fs.writeFile(path.join(out,'latest.json'),JSON.stringify(reviewed,null,2));await fs.writeFile(path.join(out,raw.scope.runId+'-'+accountTypePolicyVersion+'.json'),JSON.stringify(reviewed,null,2));await fs.writeFile(path.join(out,'policy-comparison.json'),JSON.stringify(comparison,null,2));
console.log(JSON.stringify({out,before:comparison.before,after:comparison.after,changes:comparison.changes.map(c=>({name:c.name,before:c.before,after:c.after}))}));
