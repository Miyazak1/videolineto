import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const pilotReleaseHash='e29af49611e047ba0d23c84da5e64c35e25531ff56145425ea2f1cc3132976dd';
const releasedHashes=Object.freeze({'0.2.0-pilot.1':pilotReleaseHash,'0.2.0-pilot.2':'83e7d5d976fe1a7322822d3538917b0e8b50720b7940c6a8cef0d485ac43d464'});
export function inspectPilotRelease(releaseDir,{tar='tar.exe'}={}){
 const checks=[];
 const check=(name,fn)=>{try{if(!fn())throw new Error('mismatch');checks.push({name,status:'passed'});}catch{checks.push({name,status:'failed'});}};
 let manifest,archive,expectedHash;
 check('Node >=24.9',()=>{const [major,minor]=process.versions.node.split('.').map(Number);return major>24||major===24&&minor>=9;});
 check('pinned release manifest',()=>{manifest=JSON.parse(fs.readFileSync(path.join(releaseDir,'release.json'),'utf8'));expectedHash=Object.hasOwn(releasedHashes,manifest.version)?releasedHashes[manifest.version]:null;return expectedHash&&manifest.sha256===expectedHash;});
 check('delivered archive SHA256',()=>{if(!expectedHash)return false;archive=path.join(releaseDir,`videoline-media-ops-${manifest.version}.tgz`);return createHash('sha256').update(fs.readFileSync(archive)).digest('hex')===expectedHash;});
 // Only the byte-identical reviewed release may be passed to tar. No extraction to disk.
 if(checks[1].status==='passed'&&checks[2].status==='passed'){
  const read=name=>execFileSync(tar,['-xOf',archive,`package/${name}`],{windowsHide:true,maxBuffer:32*1024*1024});
  check('locked host and package version',()=>{const p=JSON.parse(read('package.json'));return p.name==='videoline-media-ops'&&p.version===manifest.version&&p.engines.dsh==='0.2.1-rc.3';});
  check('empty inactive configuration',()=>read('cordis.patch.yml').toString().replaceAll('\r','')==='- insert:\n    - id: videoline-media-ops\n      name: videoline-media-ops\n      config: {}\n');
  check('four runtime and eleven SQL asset hashes',()=>Object.keys(manifest.files).length===15&&Object.entries(manifest.files).every(([f,h])=>/^lib\/(?:[a-z]+\.js|sql\/[a-z0-9-]+\.sql)$/.test(f)&&createHash('sha256').update(read(f)).digest('hex')===h));
  check('third-party notices',()=>read('lib/THIRD_PARTY_NOTICES.txt').length>1000);
 }
 return {kind:'offline-pilot-release-preflight',version:expectedHash?manifest.version:null,checks,passed:checks.length===7&&checks.every(c=>c.status==='passed'),productionReady:false,realEnvironmentChecked:false,credentialFilesRead:false,networkCalls:0,remainingGates:['named-maintainer-and-members','host-isolation-and-origin','explicit-database-and-credential-references','least-privilege-provisioning','deployment-backup-restore-drill','real-manual-pilot-acceptance']};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const args=process.argv.slice(2);if(args.length!==4||args[0]!=='--release-dir'||args[2]!=='--out-dir'||!path.isAbsolute(args[1])||!path.isAbsolute(args[3]))throw new Error('arguments');
  const out=path.resolve(args[3]),root=path.resolve('E:/CodexData/build/videoline'),relative=path.relative(root,out);
  if(!relative||relative==='..'||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative)||fs.existsSync(out))throw new Error('fresh isolated output required');
  // Resolve the existing parent so a junction cannot redirect report writes.
  const parent=fs.realpathSync(path.dirname(out)),relParent=path.relative(root,parent);
  if(relParent==='..'||relParent.startsWith(`..${path.sep}`)||path.isAbsolute(relParent))throw new Error('output parent outside build root');
  const report=inspectPilotRelease(args[1]);fs.mkdirSync(out);fs.writeFileSync(path.join(out,'readiness.json'),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({passed:report.passed,productionReady:false,report:path.join(out,'readiness.json')}));if(!report.passed)process.exitCode=1;
 }catch{console.error('预检未完成：请核对绝对发布目录、Node24和全新隔离输出目录。不会读取凭据或修改部署。');process.exitCode=1;}
}
