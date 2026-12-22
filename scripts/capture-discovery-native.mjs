import fs from 'node:fs';import path from 'node:path';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
import {verifyDiscoveryBrowser} from './lib/verify-discovery-browser.mjs';
const args=parseOptions(process.argv.slice(2),['--manifest','--capture-id']);
if(!/^capture-[A-Za-z0-9_-]+$/.test(args['--capture-id']??''))throw new Error('new capture id required');
const m=loadIsolation(args['--manifest'],{workspaceRoot:process.cwd()});
const report=JSON.parse(fs.readFileSync(path.join(m.reportsRoot,'discovery-native.json'),'utf8'));
if(!report.passed||report.sourceKind!=='synthetic'||report.realMembers!==false||report.providerCalls!==0)throw new Error('owned verified synthetic fixture required');
const privateEntry=JSON.parse(fs.readFileSync(path.join(m.dataRoot,'browser-entry.json'),'utf8'));
const out=path.join(m.reportsRoot,args['--capture-id']);fs.mkdirSync(out);
const browser=await verifyDiscoveryBrowser({playwrightModule:'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright',
 userData:path.join(out,'browser-profile'),entry:{...privateEntry,origin:new URL(privateEntry.authenticatedUrl).origin},
 member:{spaceId:'discovery-fixture',login:'operator',password:fs.readFileSync(path.join(m.dataRoot,'member-password'),'utf8').trim()},
 projectP:report.projectP,projectQ:report.projectQ,emptyProject:report.emptyProject,batchP:report.batchP,batchOld:report.batchOld,
 restart:true,keep:false,screenshot:path.join(out,'native.png')});
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({checks:browser.checks,errors:browser.errors,external:browser.external,sourceKind:'synthetic',providerCalls:0},null,2));
console.log(JSON.stringify({passed:browser.checks.length,out}));
