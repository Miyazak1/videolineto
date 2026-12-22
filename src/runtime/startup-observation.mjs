import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';
// Optional local timing only. Never accepts an arbitrary destination or records
// configuration, arguments, exceptions, model/provider headers, or credentials.
export function observePluginStartup({enabled=false,root,moduleLoadedAt}){
 if(!enabled)return()=>{};if(!path.isAbsolute(root??''))throw Error('absolute_startup_diagnostic_root_required');
 const started=performance.now(),file=path.join(root,'plugin-startup-'+process.pid+'-'+randomUUID()+'.json'),events=[];
 return phase=>{if(!/^[a-z_]{1,40}$/.test(phase))throw Error('invalid_startup_phase');events.push({phase,at:new Date().toISOString(),elapsedMs:performance.now()-started});
  try{fs.mkdirSync(root,{recursive:true});fs.writeFileSync(file,JSON.stringify({version:'plugin-startup.1',pid:process.pid,moduleToApplyMs:started-moduleLoadedAt,events},null,2));}catch{/* Diagnostics must not change business initialization outcomes. */}
 };
}
