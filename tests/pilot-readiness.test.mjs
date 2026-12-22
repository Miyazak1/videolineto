import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {inspectPilotRelease,pilotReleaseHash} from '../scripts/pilot-readiness.mjs';

test('preflight fails closed before invoking archive reader for an untrusted package',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'media-readiness-'));
 try{
  fs.writeFileSync(path.join(dir,'release.json'),JSON.stringify({version:'0.2.0-pilot.1',sha256:pilotReleaseHash}));
  fs.writeFileSync(path.join(dir,'videoline-media-ops-0.2.0-pilot.1.tgz'),'not the reviewed release');
  const r=inspectPilotRelease(dir,{tar:'nonexistent-reader-must-not-run'});
  assert.equal(r.passed,false);assert.equal(r.checks.length,3);assert.equal(r.checks[2].status,'failed');
  assert.equal(r.productionReady,false);assert.equal(r.credentialFilesRead,false);assert.equal(r.networkCalls,0);
 }finally{fs.unlinkSync(path.join(dir,'release.json'));fs.unlinkSync(path.join(dir,'videoline-media-ops-0.2.0-pilot.1.tgz'));fs.rmdirSync(dir);}
});
