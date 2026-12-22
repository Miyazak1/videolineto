import fs from'node:fs/promises';import path from'node:path';import{evaluateOwnershipCapture}from'../src/discovery/account-ownership.mjs';
import{ownershipPage}from'./lib/account-ownership-page.mjs';
const[sourceFile,captureFile,out]=process.argv.slice(2);if(!path.isAbsolute(out??''))throw Error('absolute report output required');
const[source,capture]=await Promise.all([sourceFile,captureFile].map(async f=>JSON.parse(await fs.readFile(f,'utf8')))),report=evaluateOwnershipCapture(source,capture);await fs.mkdir(out);
await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(out,'preview.html'),ownershipPage(report));
const review={version:'ownership-human-review.1',sourceRunDigest:report.sourceRunDigest,captureDigest:report.captureDigest,instructions:'请独立核对公开账号定位、团队关系和机构官方属性，填写证据理由；不把系统预测当标签，不凭公司认证推断个人是否控制账号。',rows:report.rows.map(r=>({creatorId:r.creatorId,name:r.name,profile:r.profile,works:r.works,label:null,reason:null,reviewer:null,reviewedAt:null}))};
await fs.writeFile(path.join(out,'human-review-template.json'),JSON.stringify(review,null,2));
console.log(JSON.stringify({counts:report.counts,profiles:report.rows.filter(r=>r.profile).length,bios:report.rows.filter(r=>r.profile?.bioBound).length,certificates:report.rows.filter(r=>r.profile?.certificate).length,newBoundWorks:report.rows.reduce((n,r)=>n+r.evidenceChange.liveCardWorks,0),priorWorks:report.rows.reduce((n,r)=>n+r.evidenceChange.priorVerifiedWorks,0),sourceRunDigest:report.sourceRunDigest}));
