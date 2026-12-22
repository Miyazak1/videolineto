import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const out=process.argv[2];if(!out||!path.resolve(out).replaceAll('\\','/').toLowerCase().startsWith('e:/codexdata/build/videoline/owner-consent-zero-build-'))throw Error('explicit isolated output required');
await fs.mkdir(out,{recursive:false});const require=createRequire(import.meta.url),esbuild=require('E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js');
const files=[];
try{for(const [entry,name,platform] of [['src/chat-index.mjs','main.mjs','node'],['src/search-sidebar-client.jsx','client.cjs','browser'],['scripts/run-durable-goal-worker.mjs','worker.mjs','node']]){
 await esbuild.build({entryPoints:[entry],outfile:path.join(out,name),bundle:true,format:platform==='node'?'esm':'cjs',platform,target:'es2022',...(platform==='node'?{packages:'external'}:{external:['react'],loader:{'.css':'text'},jsxFactory:'React.createElement',jsxFragment:'React.Fragment'})});const b=await fs.readFile(path.join(out,name));files.push({name,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')});
}await fs.writeFile(path.join(out,'build.json'),JSON.stringify({at:new Date().toISOString(),version:'0.8.14-owner-consent.15',files,installed:false,deployable:false,configurationBound:false,nativeDesktopAccepted:false,noRealGoalOrAccountReferences:true,platformRequests:0},null,2));console.log(JSON.stringify({out,files,installed:false}));}finally{esbuild.stop();}
