import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import{createRequire}from'node:module';import{pathToFileURL}from'node:url';
const out=process.argv[2];if(!path.isAbsolute(out??''))throw new Error('absolute report directory required');
const report=JSON.parse(await fs.readFile(path.join(out,'report.json'),'utf8'));
const capture=JSON.parse(await fs.readFile(path.join(out,'..','cohort.json'),'utf8'));
assert.equal(report.sourceKind,'live_browser');assert.equal(capture.plan.samples.length,16);assert.equal(report.primaryNotAttempted.length,0);
assert.equal(report.results.filter(r=>r.cohort==='new').length,12);assert.equal(report.results.filter(r=>r.cohort==='historical_recheck').length,4);
assert.equal(new Set(report.results.map(r=>r.creatorId)).size,16);
for(const r of report.results.filter(r=>r.state==='confirmed_absent_from_observed_profile')){
 const raw=capture.samples.find(s=>s.sampleId===r.sampleId);assert.equal(raw.seedAfter.response.workId,r.seedWorkId);assert.equal(raw.seedAfter.response.creatorId,r.creatorId);
 assert.equal(raw.seedAfter.access,'no_explicit_access_prompt');assert.equal(raw.control.response.creatorId,r.creatorId);
 assert.ok(raw.profile.domWorkIds.includes(raw.control.workId));
}
const{chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true});const checks=['fixed_sixteen_unique_authors','new_and_historical_denominators_separate','absent_seeds_and_controls_reverified'];
try{const page=await browser.newPage({viewport:{width:1500,height:1000}});const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.name));page.on('request',r=>requests.push(r.url()));
 await page.goto(pathToFileURL(path.join(out,'preview.html')).href);
 assert.equal(await page.locator('#new tr[data-sample]').count(),12);assert.equal(await page.locator('#historical tr[data-sample]').count(),4);checks.push('sixteen_rows_rendered');
 const statuses=await page.locator('#new tr[data-sample] td:nth-child(4)').allInnerTexts();
 assert.equal(statuses.filter(t=>t==='确认在已覆盖主页中缺席').length,report.newSamples.confirmedAbsent);checks.push('absence_count_matches_evidence');
 assert.ok((await page.locator('body').innerText()).includes('不是全抖音发生率'));checks.push('sampling_boundary_visible');
 assert.equal(await page.locator('script,input,form,button').count(),0);checks.push('read_only_no_mutation_controls');
 assert.deepEqual(errors,[]);assert.ok(requests.every(u=>u.startsWith('file:')));checks.push('no_errors_or_network_calls');
 await page.screenshot({path:path.join(out,'desktop.png')});await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);checks.push('mobile_width_contained');await page.screenshot({path:path.join(out,'mobile.png')});
}finally{await browser.close();}
await fs.writeFile(path.join(out,'browser-verification.json'),JSON.stringify({passed:checks.length,checks},null,2));console.log(JSON.stringify({passed:checks.length,checks}));
