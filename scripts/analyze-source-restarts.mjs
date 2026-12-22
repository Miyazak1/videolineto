import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--audit-ref','--data-root','--worker-config-ref','--out-file']);
for(const key of Object.keys(o))if(!path.isAbsolute(o[key])||!within(o[key],'E:/CodexData/build/videoline'))throw Error('explicit isolated analysis paths required');
const audit=JSON.parse(await fs.readFile(o['--audit-ref'],'utf8'));
const worker=JSON.parse(await fs.readFile(o['--worker-config-ref'],'utf8')),config=JSON.parse(await fs.readFile(worker.adapterConfig,'utf8'));
if(path.resolve(config.dataRoot).toLowerCase()!==path.resolve(o['--data-root']).toLowerCase())throw Error('collector scope differs');
const searches=[];
for(const t of audit.timings.filter(t=>t.kind==='search').sort((a,b)=>a.startedAt.localeCompare(b.startedAt))){
 const file=path.join(o['--data-root'],'discovery-attempts',t.runId,'source.json'),bytes=await fs.readFile(file),r=JSON.parse(bytes);
 const previous=searches.findLast(s=>s.keyword===r.need.keywords[0]&&s.browserSessionId===t.browserSessionId);
 const authorsBetween=previous?audit.timings.filter(x=>x.kind==='author'&&x.browserSessionId===t.browserSessionId&&x.startedAt>=previous.finishedAt&&x.finishedAt<=t.startedAt).length:0;
 searches.push({runId:t.runId,keyword:r.need.keywords[0],browserSessionId:t.browserSessionId,startedAt:t.startedAt,finishedAt:t.finishedAt,stopReason:t.stopReason,sameSearchPageReused:r.discoveryPageNavigation?.sameSearchPageReused??null,requestedCursor:r.discoveryPageNavigation?.requestedCursor??null,receivedCursors:r.searchPageDiagnostics?.receivedCursors??[],responseConflict:r.searchPageDiagnostics?.responseConflict??null,authorsBetweenPreviousSameKeywordSearch:authorsBetween,previousSameKeywordSearch:previous?.runId??null,sha256:createHash('sha256').update(bytes).digest('hex')});
}
const changes=searches.filter(s=>s.stopReason==='search_resume_changed');
const report={observedAt:new Date().toISOString(),source:'read-only saved real browser receipts; no new platform requests',configuredDiscoveryBufferTarget:config.discoveryBufferTarget??100,searches,summary:{searches:searches.length,orderChanges:changes.length,orderChangesOnReusedPage:changes.filter(s=>s.sameSearchPageReused===true).length,orderChangesOnRenavigatedPage:changes.filter(s=>s.sameSearchPageReused===false).length,orderChangesAfterAuthorNavigation:changes.filter(s=>s.authorsBetweenPreviousSameKeywordSearch>0).length},interpretation:'Author collection navigates the sole owned page away from search, invalidating its cache. A fresh ranked search may differ. Counts show correlation; saved digests do not identify individual changed ranks. No retry allowance or approved criteria were changed.',notProven:['platform order would remain stable on a dedicated search page','raising discovery backpressure alone guarantees long continuous collection','1000 qualified authors or 30-minute endurance']};
await fs.writeFile(o['--out-file'],JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({summary:report.summary,configuredDiscoveryBufferTarget:report.configuredDiscoveryBufferTarget}));
