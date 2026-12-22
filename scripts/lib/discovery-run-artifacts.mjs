import fs from'node:fs/promises';import path from'node:path';import{unifiedCandidatesPage}from'./unified-candidates-page.mjs';
import{creatorComparisonPage}from'./creator-comparison-page.mjs';
export async function saveDiscoveryRunArtifacts(dir,report){
 if(report.version!=='unified-candidate-results.1')throw Error('unified result required');
 let html=unifiedCandidatesPage(report).replace('href="report.json"','href="result.json"');
 if(report.workflowState&&report.workflowState!=='completed'&&report.workflowState!=='empty')html=html.replace('<h1>博主候选统一结果</h1>','<p class="notice">此批次未完整完成，下面仅为已保存的部分结果。</p><h1>博主候选统一结果</h1>');
 await fs.writeFile(path.join(dir,'result.html'),html);
 await fs.writeFile(path.join(dir,'comparison.html'),creatorComparisonPage(report,{workbenchHref:null,reportHref:'result.json',legacyHref:'result.html',partial:Boolean(report.workflowState&&!['completed','empty'].includes(report.workflowState)),stateLabel:report.workflowState??'',sourceLabel:report.sourceKind==='synthetic'?'合成验收资料（非真实平台数据）':'已保存的批次资料（来源见结果快照）'}));
 if(report.collectionDiagnostics)await fs.writeFile(path.join(dir,'collection-diagnostics.json'),JSON.stringify(report.collectionDiagnostics,null,2));
 await fs.writeFile(path.join(dir,'human-review-template.json'),JSON.stringify({version:'discovery-run-human-review.1',sourceRunDigest:report.sourceRunDigest,evidenceDigest:report.evidenceDigest,independentLabelsVerified:false,rows:report.rows.map(r=>({candidateId:r.candidateId,name:r.name,profile:r.profile,contentLabel:null,ownershipLabel:null,reason:null,reviewer:null,reviewedAt:null}))},null,2));
}
