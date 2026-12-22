import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const out=process.argv[2];if(!path.isAbsolute(out??''))throw new Error('absolute report directory required');
const report=JSON.parse(await fs.readFile(path.join(out,'report.json'),'utf8'));
const {chromium}=createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true});const checks=[];
try{const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[],requests=[];
 page.on('pageerror',e=>errors.push(e.name));page.on('request',r=>requests.push(r.url()));
 await page.goto(pathToFileURL(path.join(out,'preview.html')).href);
 assert.equal(await page.locator('article').count(),4);checks.push('four_authors_rendered');
 assert.equal(await page.locator('.scroll table a[href*="/video/"]').count(),40);checks.push('forty_work_sources_rendered');
 const labels=await page.locator('td small').allInnerTexts();
 assert.equal(labels.filter(t=>t==='数值一致').length,report.exactMetricMatches);checks.push('exact_metric_match_counts_rendered');
 assert.equal(await page.locator('input,button,form,script').count(),0);checks.push('no_mutation_controls_or_scripts');
 assert.equal(report.authors.filter(a=>a.coverage.windowCoverageProven).length,2);checks.push('two_windows_covered_two_held_for_missing_known_work');
 assert.equal(report.authors.flatMap(a=>a.coverage.missingKnownRecentWorks).length,2);checks.push('two_known_work_gaps_visible');
 assert.equal(report.authors.filter(a=>!a.coverage.sampleMeetsTarget).length,1);checks.push('sample_shortfall_kept_separate');
 assert.ok(report.authors.every(a=>a.verifiedVisibleStatistics.metrics.plays.validCount===0));checks.push('plays_unknown');
 assert.ok(report.authors.flatMap(a=>a.works).flatMap(w=>Object.values(w.metrics)).filter(m=>m.state!=='exact_match').every(m=>m.verifiedValue===null));checks.push('unverified_values_remain_null');
 if(process.argv.includes('--note-complete')){
   assert.ok(report.authors.flatMap(a=>a.works).every(w=>w.identityVerified));checks.push('all_forty_work_identities_bound');
   const note=report.authors.flatMap(a=>a.works).find(w=>w.workId==='7691229324816567571');
   assert.equal(note.metrics.likes.verifiedValue,'9');assert.equal(note.metrics.comments.verifiedValue,'1');assert.equal(note.metrics.favorites.verifiedValue,'2');
   assert.equal(note.metrics.shares.verifiedValue,null);checks.push('long_note_three_metrics_exact_share_unknown');
 }
 assert.ok(report.authors.every(a=>a.recommendationState.startsWith('not_promoted')));checks.push('no_recommendation_promotion');
 assert.deepEqual(errors,[]);assert.ok(requests.every(u=>u.startsWith('file:')));checks.push('no_page_errors_or_network_calls');
 await page.screenshot({path:path.join(out,'desktop.png')});
 await page.locator('article').nth(2).evaluate(e=>e.scrollIntoView({block:'start'}));
 await page.screenshot({path:path.join(out,'missing-work-wuhan.png')});
 await page.locator('article').nth(3).evaluate(e=>e.scrollIntoView({block:'start'}));
 await page.screenshot({path:path.join(out,'missing-work-yangneng.png')});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'mobile.png')});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);checks.push('mobile_document_width_contained');
}finally{await browser.close();}
await fs.writeFile(path.join(out,'browser-verification.json'),JSON.stringify({passed:checks.length,checks},null,2));console.log(JSON.stringify({passed:checks.length,checks}));
