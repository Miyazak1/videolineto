import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {parseOptions,loadIsolation,canonicalPath,within} from './lib/isolation.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const options=parseOptions(process.argv.slice(2),['--out-dir','--isolation-manifest','--config-ref','--deployment','--persistent-config-ref','--discovery-buffer-target','--qualification-review-plan','--native-verification-window']);
const nativeWindowOptIn=options['--native-verification-window']==='enabled';
if(options['--native-verification-window']!==undefined&&(!nativeWindowOptIn||options['--deployment']!=='isolated-continuation'))throw Error('explicit_isolated_native_window_opt_in_required');
const explicitBuffer=options['--discovery-buffer-target']===undefined?null:Number(options['--discovery-buffer-target']);
if(explicitBuffer!==null&&(!Number.isSafeInteger(explicitBuffer)||explicitBuffer<1||explicitBuffer>1000||options['--deployment']!=='isolated-continuation'||!options['--persistent-config-ref']))throw Error('explicit isolated discovery buffer required');
if(!options['--out-dir']||!options['--isolation-manifest']||!options['--config-ref'])throw Error('out-dir, isolation-manifest, config-ref required');
const isolation=loadIsolation(options['--isolation-manifest']),out=path.resolve(options['--out-dir']);
if(out.toLowerCase()!==isolation.pluginRoot.toLowerCase())throw Error('output must match isolated plugin root');
const config=JSON.parse(await fs.readFile(options['--config-ref'],'utf8'));
if(options['--persistent-config-ref']){
 if(!['daily','isolated-continuation'].includes(options['--deployment']))throw Error('persistent binding requires explicit deployment mode');
 const continuation=options['--deployment']==='isolated-continuation';
 const originalRef=canonicalPath(options['--persistent-config-ref']);
 if(!within(originalRef,'E:/CodexData/build/videoline')||within(originalRef,isolation.runRoot))throw Error('explicit existing daily reference required');
 const original=JSON.parse(await fs.readFile(originalRef,'utf8'));
 if(original.interactiveAuthorization!==true||original.restrictToSearchTools!==false)throw Error('existing daily authorization configuration required');
 for(const key of new Set([...Object.keys(original),...Object.keys(config)])){
  if(['headless','sidebarEnabled',...(continuation?['durableWorkerConfig']:[])].includes(key))continue;
  if(JSON.stringify(original[key])!==JSON.stringify(config[key]))throw Error('persistent daily configuration differs: '+key);
 }
 if(!within(config.dataRoot,'E:/CodexData/build/videoline')||within(config.dataRoot,isolation.runRoot)||canonicalPath(config.grantRef)!==canonicalPath(path.join(config.dataRoot,'chat-grants.json')))throw Error('invalid existing daily data binding');
 await fs.access(config.grantRef);
 if(continuation){
  if(!original.durableGoalDatabase||!original.durableWorkerConfig)throw Error('explicit durable goal continuation required');
  const oldWorker=JSON.parse(await fs.readFile(original.durableWorkerConfig,'utf8')),newWorker=JSON.parse(await fs.readFile(config.durableWorkerConfig,'utf8')),oldAdapter=JSON.parse(await fs.readFile(oldWorker.adapterConfig,'utf8')),newAdapter=JSON.parse(await fs.readFile(newWorker.adapterConfig,'utf8'));
  if(options['--qualification-review-plan']){const ref=canonicalPath(options['--qualification-review-plan']),q=newAdapter.qualificationReview;if(!within(ref,'E:/CodexData/build/videoline')||!q||canonicalPath(q.planRef)!==ref||!(within(q.root,isolation.runRoot)||JSON.stringify(q)===JSON.stringify(oldAdapter.qualificationReview))||hash(JSON.parse(await fs.readFile(ref,'utf8')))!==q.planDigest)throw Error('explicit qualification binding required');}
  if(explicitBuffer!==null&&newAdapter.discoveryBufferTarget!==explicitBuffer)throw Error('explicit discovery buffer differs from prepared config');
  if(nativeWindowOptIn&&newAdapter.nativeVerificationWindow!==true)throw Error('native_window_config_missing');
  for(const key of new Set([...Object.keys(oldAdapter),...Object.keys(newAdapter)]))if(key!=='manualBridgeRef'&&!(key==='nativeVerificationWindow'&&nativeWindowOptIn)&&!(key==='qualificationReview'&&options['--qualification-review-plan'])&&!(key==='discoveryBufferTarget'&&explicitBuffer!==null)&&JSON.stringify(oldAdapter[key])!==JSON.stringify(newAdapter[key]))throw Error('continued collector binding changed: '+key);
  if(!within(newAdapter.manualBridgeRef,isolation.runRoot))throw Error('manual bridge reference must be isolated');
 }
}else if(path.resolve(config.dataRoot)!==path.resolve(isolation.dataRoot))throw Error('isolated dataRoot required');
const require=createRequire(import.meta.url),esbuild=require(isolation.dependencies.esbuildModule);
await fs.mkdir(path.join(out,'lib'),{recursive:true});
await esbuild.build({entryPoints:['src/chat-index.mjs'],outfile:path.join(out,'lib/index.js'),bundle:true,format:'esm',platform:'node',target:'node24',packages:'external'});
if(config.sidebarEnabled){
 const client=await esbuild.build({entryPoints:['src/search-sidebar-client.jsx'],bundle:true,format:'cjs',platform:'browser',target:'es2022',external:['react'],write:false,loader:{'.css':'text'},jsxFactory:'React.createElement',jsxFragment:'React.Fragment'});
 await fs.writeFile(path.join(out,'lib/client.js'),'window.__ModuleLoader__.load({id:"videoline-media-chat",factory:function(require){var module={exports:{}};var exports=module.exports;\n'+client.outputFiles[0].text+'\nreturn module.exports;}});\n');
}
await esbuild.build({entryPoints:['scripts/chat-cli-probe.mjs'],outfile:path.join(isolation.runRoot,'chat-probe.mjs'),bundle:true,format:'esm',platform:'node',target:'node24',packages:'external'});
// Bundled OCR URLs resolve one level above lib/index.js.
for(const file of ['windows-ocr.ps1','local_metric_ocr.py'])await fs.copyFile(path.join('scripts',file),path.join(out,file));
if(config.durableWorkerConfig){
 const worker=JSON.parse(await fs.readFile(config.durableWorkerConfig,'utf8'));
 for(const key of ['workerScript','adapterModule','logRoot'])if(!within(worker[key],isolation.runRoot))throw Error('worker output must remain in this isolated root');
 await fs.mkdir(path.dirname(worker.workerScript),{recursive:true});
 await esbuild.build({entryPoints:['scripts/run-durable-goal-worker.mjs'],outfile:worker.workerScript,bundle:true,format:'esm',platform:'node',target:'node24',packages:'external'});
 await esbuild.build({entryPoints:['scripts/lib/durable-browser-adapter.mjs'],outfile:worker.adapterModule,bundle:true,format:'esm',platform:'node',target:'node24',packages:'external'});
 for(const file of ['windows-ocr.ps1','local_metric_ocr.py'])await fs.copyFile(path.join('scripts',file),path.join(path.dirname(path.dirname(worker.adapterModule)),file));
}
const pkg={name:'videoline-media-chat',version:'0.1.0-chat.1',private:true,type:'module',exports:{'.':'./lib/index.js','./package.json':'./package.json'},files:['lib','cordis.patch.yml','windows-ocr.ps1','local_metric_ocr.py'],dsh:{bundle:{patch:'./cordis.patch.yml'}},engines:{node:'>=24.9.0',dsh:'0.2.1-rc.3'},peerDependencies:{'@deepseek-ai/dsh-tools':'0.2.1-rc.3','@deepseek-ai/schemastery':'*'}};
if(options['--deployment']==='daily'){if(config.interactiveAuthorization!==true||config.restrictToSearchTools!==false)throw Error('daily deployment requires interactive consent and preserves ordinary tools');pkg.version='0.2.0-daily.1';}
if(config.sidebarEnabled){if(config.headless!==true)throw Error('sidebar requires silent browser mode');pkg.version='0.5.0-ownership.2';pkg.exports['./client']='./lib/client.js';pkg.dsh.client={platform:'web',inject:['@deepseek-ai/dsh-client-ui-sidebar-right','@deepseek-ai/dsh-client-ui-conversation']};}
if(config.durableGoalDatabase){if(!path.isAbsolute(config.durableGoalDatabase)||!config.interactiveAuthorization)throw Error('durable goal preflight requires explicit database and native consent');pkg.version='0.6.0-discovery-preflight.1';}
if(config.durableWorkerConfig)pkg.version=options['--qualification-review-plan']?'0.7.25-worker-gate-diagnostics.1':'0.7.18-worker-manual-reopen.1';
if(config.durableWorkerConfig){const activeWorker=JSON.parse(await fs.readFile(config.durableWorkerConfig,'utf8')),activeConfig=JSON.parse(await fs.readFile(activeWorker.adapterConfig,'utf8'));if(activeConfig.recentFirst)pkg.version='0.8.14-owner-consent.15';}
await fs.writeFile(path.join(out,'package.json'),JSON.stringify(pkg,null,2));
await fs.writeFile(path.join(out,'cordis.patch.yml'),'- insert:\n    - id: videoline-media-chat\n      name: videoline-media-chat\n      config:\n'+Object.entries(config).map(([k,v])=>'        '+k+': '+JSON.stringify(v)).join('\n')+'\n');
console.log(JSON.stringify({pluginRoot:out,entry:config.sidebarEnabled?'chat-and-native-sidebar':'chat-only',hostVersion:'0.2.1-rc.3',frontend:Boolean(config.sidebarEnabled)}));
