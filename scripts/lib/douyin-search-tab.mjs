import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';

// Read-only navigation. Each click is bounded and gate-checked; never force a
// click through a login overlay or treat an unfinished tab as an empty search.
export async function openDouyinUserTab({page,guard,access,signal,now=Date.now,timeoutMs=30000}){
 const tab=page.getByText('用户',{exact:true}).filter({visible:true});
 let lastFailure=null;
 const result=await waitForEvidence({signal,guard,now,timeoutMs,stableSamples:1,read:async()=>{
  guard();await access();
  try{await tab.waitFor({timeout:1200});await tab.click({timeout:3000});}catch(e){lastFailure={name:e.name,diagnostic:String(e.message??'').replace(/\x1b\[[0-9;]*m/g,'').replace(/https?:\/\/\S+/g,'[url]').slice(0,1800)};await access();throw e;}
  await access();return {clicked:true};
 },ready:r=>r.clicked===true});
 return {...result,lastFailure};
}
