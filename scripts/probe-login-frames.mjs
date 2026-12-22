import fs from 'node:fs/promises';import path from 'node:path';import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
const[out,pw]=process.argv.slice(2),plan=JSON.parse(await fs.readFile(path.join(out,'plan.json'),'utf8')),targets=JSON.parse(await fs.readFile(path.join(out,'public-targets.json'),'utf8')).targets;
const session=await CreatorBrowserSession.open({pw,profile:path.join(plan.roots.gate,'anonymous-browser')});
const snapshot=async label=>({label,at:new Date().toISOString(),frames:await Promise.all(session.page.frames().map(async f=>{let location;try{const u=new URL(f.url());location=u.origin+u.pathname;}catch{location='unavailable';}return {location,body:(await f.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(0,7000)};}))});
try{await session.page.goto('https://www.douyin.com/user/'+targets[0].creatorId,{waitUntil:'commit',timeout:18000});await session.page.locator('[data-e2e="user-info-fans"]').waitFor({timeout:18000}).catch(()=>{});const results=[];results.push(await snapshot('before_click'));
 const login=session.page.getByText('登录',{exact:true}).filter({visible:true});if(await login.count())await login.first().click();await new Promise(r=>setTimeout(r,2500));results.push(await snapshot('after_ready_click'));
 await fs.writeFile(path.join(out,'login-frame-observation.json'),JSON.stringify({sourceKind:'real_anonymous_visible_text_only_no_credentials_or_qr',results},null,2));for(const r of results)console.log(JSON.stringify(r));
}finally{await session.close();}
