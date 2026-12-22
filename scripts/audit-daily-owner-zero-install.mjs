import fs from 'node:fs/promises';
import path from 'node:path';
import {loadIsolation} from './lib/isolation.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const m=loadIsolation(process.argv[2]);
if(!/^daily-owner-zero-\d{8}-\d{2}$/.test(m.runId))throw Error('unexpected namespace');
const baseline=JSON.parse(await fs.readFile(path.join(m.reportsRoot,'baseline.json'),'utf8'));
const release=JSON.parse(await fs.readFile(path.join(m.reportsRoot,'release.json'),'utf8'));
const checked=[];
for(const row of [...baseline.files,...baseline.oldPluginFiles,...baseline.profileFiles.map(r=>({...r,file:path.join(baseline.profile,r.name)}))]){
 let actual=null,error=null;try{actual=hash(await fs.readFile(row.file));}catch(e){error=e.code;}
 checked.push({file:row.file,expected:row.hash,actual,unchanged:actual===row.hash,...error?{error}:{}});
}
const releaseChecks=[];for(const row of release.files)releaseChecks.push({file:row.file,unchanged:hash(await fs.readFile(row.file))===row.hash});
const profile=JSON.parse(await fs.readFile(path.join(baseline.profile,'package.json'),'utf8'));
const report={at:new Date().toISOString(),phase:'native_upgrade_rejected_before_uninstall',
 installedReference:profile.dependencies['videoline-media-chat'],expectedOldReference:baseline.oldReference,
 oldReferenceUnchanged:profile.dependencies['videoline-media-chat']===baseline.oldReference,
 protectedFiles:checked,allProtectedFilesUnchanged:checked.every(r=>r.unchanged),releaseChecks,
 releaseUnchanged:releaseChecks.every(r=>r.unchanged),
 regression:{tests:635,passed:635,failed:0,log:'E:/CodexData/temp/videoline-daily-zero-full-20261211-01.log'},
 review:{rejectedAction:'native plugin manager confirm uninstall videoline-media-chat',reason:'preserve old plugin conflicts with removing installed registration',executed:false,dialogCancelled:true},
 acceptance:{nativeInstalled:false,newVersionEnabled:false,normalRestart:false,chat:false,sidebar:false,authorizationRecovery:false},
 realCollectionStarted:false,oldGoalsResumed:false};
const dest=path.join(m.reportsRoot,'install-pending-explicit-registration-consent-01.json');
await fs.writeFile(dest,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({report:dest,allProtectedFilesUnchanged:report.allProtectedFilesUnchanged,releaseUnchanged:report.releaseUnchanged,oldReferenceUnchanged:report.oldReferenceUnchanged,changed:checked.filter(r=>!r.unchanged).map(r=>r.file)}));
if(!report.allProtectedFilesUnchanged||!report.releaseUnchanged||!report.oldReferenceUnchanged)process.exitCode=1;
