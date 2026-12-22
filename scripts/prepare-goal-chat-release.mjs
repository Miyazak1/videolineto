import fs from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {prepareIsolation,parseOptions} from './lib/isolation.mjs';
const args=parseOptions(process.argv.slice(2),['--run-id','--config-ref','--mode']);
if(!['isolated','daily'].includes(args['--mode']))throw Error('explicit isolated or daily mode required');
const {manifest:m,file}=prepareIsolation({runId:args['--run-id'],runtimeRoot:'E:/CodexData/build/videoline/m0-20261125/release-runtime',esbuildModule:'E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js'});
const original=JSON.parse(await fs.readFile(args['--config-ref'],'utf8')),config={...original};
if(args['--mode']==='isolated'){config.dataRoot=m.dataRoot;config.grantRef=path.join(m.dataRoot,'chat-grants.json');config.browserProfile=path.join(m.runRoot,'isolated-browser');config.previousWorkbenchRefs=[];await fs.writeFile(config.grantRef,JSON.stringify({version:1,grants:[]}),{flag:'wx'});}
await fs.writeFile(path.join(m.runRoot,'chat-config.json'),JSON.stringify(config,null,2),{flag:'wx'});
if(args['--mode']==='isolated'){
 const dir=path.join(m.hostHome,'profiles','media-chat');await fs.mkdir(dir,{recursive:true});
 await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name:'media-chat-goal-verification',private:true,dependencies:{'videoline-media-chat':'link:'+m.pluginRoot.replaceAll('\\','/')},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','videoline-media-chat']}}},null,2),{flag:'wx'});
 await fs.writeFile(path.join(dir,'cordis.yml'),'[]\n',{flag:'wx'});
 await fs.mkdir(path.join(dir,'node_modules'),{recursive:true});await fs.symlink(m.pluginRoot,path.join(dir,'node_modules','videoline-media-chat'),'junction');
 const probe=pathToFileURL(path.join(m.runRoot,'chat-probe.mjs')).href;
 await fs.writeFile(path.join(dir,'cordis.patch.yml'),`- id: hmr\n  disabled: true\n- id: session-telemetry-otel\n  disabled: true\n- id: session-title-llm\n  disabled: true\n- id: web-runtime\n  config:\n    openBrowser: false\n    printUrl: false\n    surfaceContext: true\n- insert:\n    - id: media-chat-probe\n      name: ${JSON.stringify(probe)}\n      config:\n        manifestFile: ${JSON.stringify(file)}\n        workspaceRoot: ${JSON.stringify(process.cwd())}\n`,{flag:'wx'});
}
await fs.writeFile(path.join(m.runRoot,'empty.npmrc'),'');console.log(JSON.stringify({manifest:file,configRef:path.join(m.runRoot,'chat-config.json'),pluginRoot:m.pluginRoot,mode:args['--mode']}));
