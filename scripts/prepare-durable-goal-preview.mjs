import fs from 'node:fs/promises';
import path from 'node:path';
import {prepareIsolation,loadIsolation,parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--run-id','--baseline-manifest','--baseline-config','--worker']);
for(const key of ['--run-id','--baseline-manifest','--baseline-config'])if(!o[key])throw Error(key+' required');
const base=loadIsolation(o['--baseline-manifest']),previous=JSON.parse(await fs.readFile(o['--baseline-config'],'utf8'));
const {file,manifest}=prepareIsolation({runId:o['--run-id'],runtimeRoot:base.dependencies.runtimeRoot,esbuildModule:base.dependencies.esbuildModule});
const config={...previous,dataRoot:manifest.dataRoot,grantRef:path.join(manifest.dataRoot,'chat-grants.json'),browserProfile:path.join(manifest.runRoot,'isolated-browser-no-login'),previousWorkbenchRefs:[],durableGoalDatabase:path.join(manifest.dataRoot,'durable-goals.sqlite'),durableGoalConnector:'douyin-isolated-preview',interactiveAuthorization:true,headless:true,sidebarEnabled:true,restrictToSearchTools:false};
if(o['--worker']){
 if(o['--worker']!=='enabled')throw Error('unsupported worker mode');const workerRoot=path.join(manifest.runRoot,'worker'),adapterConfig=path.join(workerRoot,'runtime-config.json');await fs.mkdir(workerRoot);
 await fs.writeFile(adapterConfig,JSON.stringify({dataRoot:path.join(workerRoot,'data'),browserProfile:previous.browserProfile,pwModule:previous.pwModule,ocrConfigRef:previous.ocrConfigRef,discoveryBufferTarget:2},null,2),{flag:'wx'});
 const workerConfig={nodePath:'E:/DSH/resources/runtime/primary-runtime/dependencies/node/bin/node.exe',workerScript:path.join(workerRoot,'lib','goal-worker.mjs'),adapterModule:path.join(workerRoot,'lib','browser-adapter.mjs'),adapterConfig,logRoot:path.join(workerRoot,'logs')};
 config.durableWorkerConfig=path.join(manifest.runRoot,'worker-config.json');await fs.writeFile(config.durableWorkerConfig,JSON.stringify(workerConfig,null,2),{flag:'wx'});
}
const ref=path.join(manifest.runRoot,'chat-config.json');await fs.writeFile(ref,JSON.stringify(config,null,2),{flag:'wx'});
console.log(JSON.stringify({manifest:file,config:ref,outDir:manifest.pluginRoot,installed:false,browserProfile:'isolated; no existing login reused'}));
