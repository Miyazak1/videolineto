import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {prepareIsolation,parseOptions} from './lib/isolation.mjs';
const args=parseOptions(process.argv.slice(2),['--run-id','--deployment','--sidebar']);
const {manifest:m,file}=prepareIsolation({runId:args['--run-id'],runtimeRoot:'E:/CodexData/build/videoline/m0-20261125/release-runtime',esbuildModule:'E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js'});
const profile='media-chat',profileDir=path.join(m.hostHome,'profiles',profile),grantRef=path.join(m.dataRoot,'chat-grants.json');
const config={dataRoot:m.dataRoot,grantRef,pwModule:'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1205-35-0_26.1205.35.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright',browserProfile:'E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',ocrConfigRef:'E:/CodexData/build/videoline/diagnostic-workbench-20261206-01/runtime-config.json',previousWorkbenchRefs:['evidence-actions-workbench-20261207-02','evidence-actions-workbench-20261207-01','decision-summary-workbench-20261207-01','sampling-budget-workbench-20261207-01','login-recovery-workbench-20261207-03','access-session-workbench-20261206-01','session-workbench-20261206-01','slow-response-workbench-20261206-01','diagnostic-workbench-20261206-01'].map(x=>`E:/CodexData/build/videoline/${x}/server.json`)};
if(args['--deployment']==='daily'){config.interactiveAuthorization=true;config.restrictToSearchTools=false;}
if(args['--sidebar']){if(args['--sidebar']!=='enabled')throw Error('unsupported sidebar mode');config.headless=true;config.sidebarEnabled=true;}
await fs.writeFile(path.join(m.runRoot,'chat-config.json'),JSON.stringify(config,null,2),{flag:'wx'});
await fs.writeFile(grantRef,JSON.stringify({version:1,grants:[]},null,2),{flag:'wx'});
await fs.mkdir(profileDir,{recursive:true});
await fs.writeFile(path.join(profileDir,'package.json'),JSON.stringify({name:'media-chat-verification',private:true,dependencies:{},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app']}}},null,2),{flag:'wx'});
await fs.writeFile(path.join(profileDir,'pnpm-workspace.yaml'),'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n',{flag:'wx'});
const probe=pathToFileURL(path.join(m.runRoot,'chat-probe.mjs')).href;
await fs.writeFile(path.join(profileDir,'cordis.patch.yml'),`- id: hmr\n  disabled: true\n- id: session-telemetry-otel\n  disabled: true\n- id: session-title-llm\n  disabled: true\n- id: web-runtime\n  config:\n    openBrowser: false\n    printUrl: false\n    surfaceContext: true\n- insert:\n    - id: media-chat-probe\n      name: ${JSON.stringify(probe)}\n      config:\n        manifestFile: ${JSON.stringify(file)}\n        workspaceRoot: ${JSON.stringify(process.cwd())}\n`,{flag:'wx'});
await fs.writeFile(path.join(m.runRoot,'empty.npmrc'),'');
console.log(JSON.stringify({manifest:file,configRef:path.join(m.runRoot,'chat-config.json'),pluginRoot:m.pluginRoot,profileDir}));
