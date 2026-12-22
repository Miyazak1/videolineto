import fs from 'node:fs/promises';
import path from 'node:path';
import {loadIsolation,parseOptions,within,canonicalPath} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--original-manifest','--next-manifest','--profile-manifest']),old=loadIsolation(o['--original-manifest']),next=loadIsolation(o['--next-manifest']);
if(!old.runId.startsWith('durable-chat-live-')||!next.runId.startsWith('durable-chat-live-'))throw Error('isolated acceptance profiles only');
const profileManifest=o['--profile-manifest']?loadIsolation(o['--profile-manifest']):old;
if(!profileManifest.runId.startsWith('durable-chat-live-'))throw Error('isolated profile required');
const bound=JSON.parse(await fs.readFile(path.join(profileManifest.runRoot,'chat-config.json'),'utf8'));const active=JSON.parse(await fs.readFile(path.join(old.runRoot,'chat-config.json'),'utf8'));for(const key of ['dataRoot','durableGoalDatabase','durableGoalConnector','grantRef'])if(bound[key]!==active[key])throw Error('profile scope differs');
const profile=path.join(profileManifest.hostHome,'profiles','media-chat'),pkgRef=path.join(profile,'package.json'),link=path.join(profile,'node_modules','videoline-media-chat'),backup=path.join(next.reportsRoot,'profile-before-switch');
const c=JSON.parse(await fs.readFile(path.join(next.runRoot,'chat-config.json'),'utf8')),previous=JSON.parse(await fs.readFile(path.join(old.runRoot,'chat-config.json'),'utf8'));
for(const key of ['dataRoot','durableGoalDatabase','durableGoalConnector','grantRef'])if(c[key]!==previous[key])throw Error('persistent goal scope differs');
const pkg=JSON.parse(await fs.readFile(pkgRef,'utf8'));if(pkg.dependencies['videoline-media-chat']!=='link:'+old.pluginRoot.replaceAll('\\','/'))throw Error('original isolated plugin reference changed');
if(canonicalPath(link).toLowerCase()!==canonicalPath(old.pluginRoot).toLowerCase()||!within(path.dirname(link),profileManifest.runRoot))throw Error('isolated junction identity differs');
// The caller must have observed the owned host's exit and idle worker exit.
// Do not rewrite running package contents or any default desktop profile.
await fs.mkdir(backup,{recursive:false});await fs.copyFile(pkgRef,path.join(backup,'package.json'));await fs.writeFile(path.join(backup,'binding.json'),JSON.stringify({profile,link,target:await fs.readlink(link),newTarget:next.pluginRoot},null,2));
const retained=path.join(profile,'node_modules','videoline-media-chat-before-'+next.runId);if(!within(path.dirname(retained),profileManifest.runRoot))throw Error('junction backup path outside original isolation');
await fs.rename(link,retained);await fs.symlink(next.pluginRoot,link,'junction');pkg.dependencies['videoline-media-chat']='link:'+next.pluginRoot.replaceAll('\\','/');await fs.writeFile(pkgRef,JSON.stringify(pkg,null,2));
console.log(JSON.stringify({profile,plugin:next.pluginRoot,retainedJunction:retained,dataRoot:c.dataRoot,goalScopePreserved:true}));
