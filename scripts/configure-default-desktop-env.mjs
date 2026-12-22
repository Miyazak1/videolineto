import fs from 'node:fs/promises';import path from 'node:path';
import {readDeepSeekEnv} from './lib/deepseek-env.mjs';
const [outArg]=process.argv.slice(2),out=path.resolve(outArg??'');
if(!/^E:\\CodexData\\build\\videoline\\default-desktop-env-[A-Za-z0-9-]+$/i.test(out))throw Error('isolated report directory required');
const source='E:/videoline/.env',link='C:/Users/pc/.dsh/profiles/desktop/.env';
await readDeepSeekEnv(source); // Validate only; never persist or print the value.
await fs.mkdir(out,{recursive:true});let created=false;
try{
 let stat;try{stat=await fs.lstat(link);}catch(e){if(e.code!=='ENOENT')throw e;}
 if(stat){if(!stat.isSymbolicLink()||(await fs.realpath(link)).toLowerCase()!==(await fs.realpath(source)).toLowerCase())throw Error('existing desktop .env preserved; explicit review required');}
 else{await fs.symlink(source,link,'file');created=true;}
 if((await fs.realpath(link)).toLowerCase()!==(await fs.realpath(source)).toLowerCase())throw Error('desktop .env link mismatch');
 const result={version:'default-desktop-env.1',sourceReference:source,desktopEnvReference:link,symbolicLink:true,created,secretCopied:false,shortcutTargetUnchanged:true,pluginUnchanged:true,appliesOnNextNativeLaunch:true};
 await fs.writeFile(path.join(out,'configuration.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
}catch(e){await fs.writeFile(path.join(out,'configuration-failure.json'),JSON.stringify({code:e.code??null,message:e.message,created,secretCopied:false},null,2));throw e;}
