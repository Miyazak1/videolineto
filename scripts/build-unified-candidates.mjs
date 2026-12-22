import fs from'node:fs/promises';import path from'node:path';import{buildUnifiedCandidates}from'../src/discovery/unified-candidates.mjs';
const[sourceFile,captureFiles,out]=process.argv.slice(2);if(!path.isAbsolute(out??''))throw Error('absolute new output required');
const source=JSON.parse(await fs.readFile(sourceFile,'utf8')),files=JSON.parse(captureFiles);if(!Array.isArray(files)||files.length>30)throw Error('explicit capture file list required');
const captures=await Promise.all(files.map(async f=>JSON.parse(await fs.readFile(f,'utf8'))));const report=buildUnifiedCandidates({source,captures,asOf:new Date().toISOString()});await fs.mkdir(out);
await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({count:report.candidateCount,covered:report.ownershipCovered,counts:report.counts,priority:report.rows.filter(r=>r.action.kind==='priority_review').map(r=>r.name)}));
