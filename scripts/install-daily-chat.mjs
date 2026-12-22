import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
const args=parseOptions(process.argv.slice(2),['--isolation-manifest']),m=loadIsolation(args['--isolation-manifest']);
const pkg=JSON.parse(await fs.readFile(path.join(m.pluginRoot,'package.json'),'utf8')),config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
if(pkg.name!=='videoline-media-chat'||!['0.2.0-daily.1','0.3.0-sidebar.1','0.3.0-sidebar.2','0.4.0-goal.1','0.5.0-ownership.1','0.5.0-ownership.2'].includes(pkg.version)||config.interactiveAuthorization!==true||config.restrictToSearchTools!==false)throw Error('reviewed daily package required');
if((pkg.version.startsWith('0.3.0-sidebar.')||['0.4.0-goal.1','0.5.0-ownership.1','0.5.0-ownership.2'].includes(pkg.version))&&(config.headless!==true||config.sidebarEnabled!==true))throw Error('silent native sidebar configuration required');
const profile='C:/Users/pc/.dsh/profiles/desktop',backup=path.join(m.reportsRoot,'daily-profile-before');
try{await fs.access(path.join(backup,'manifest.json'));}catch(e){if(e.code!=='ENOENT')throw e;await fs.mkdir(backup,{recursive:true});const files=[];for(const name of ['package.json','cordis.patch.yml','cordis.yml','pnpm-workspace.yaml']){const bytes=await fs.readFile(path.join(profile,name));await fs.writeFile(path.join(backup,name),bytes,{flag:'wx'});files.push({name,sha256:createHash('sha256').update(bytes).digest('hex')});}await fs.writeFile(path.join(backup,'manifest.json'),JSON.stringify({profile,files},null,2),{flag:'wx'});}
// The desktop profile is exclusively managed by the real Electron application.
// Preparation and auditing must never fall back to editing its package/config.
const after=JSON.parse(await fs.readFile(path.join(profile,'package.json'),'utf8')),currentReference=after.dependencies?.['videoline-media-chat'],installed=Boolean(currentReference?.replaceAll('\\','/').toLowerCase()===('link:'+m.pluginRoot.replaceAll('\\','/')).toLowerCase()&&after.dsh.profile.bundles.includes('videoline-media-chat'));
const result={profile,pluginRoot:m.pluginRoot,dataRoot:config.dataRoot,grantRef:config.grantRef,version:pkg.version,backup,installed,currentReference,installationMethod:'desktop_native_plugin_manager',instructions:'日常Harness：插件 → 安装第三方插件 → 本地目录 → 立即启用。desktop不支持CLI安装。'};
await fs.writeFile(path.join(m.reportsRoot,'daily-registration.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
