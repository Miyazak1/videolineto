import {inspectDouyinAccess} from './read-douyin-access.mjs';
import {classifyDouyinAccess} from '../../src/discovery/douyin-browser-evidence.mjs';
export async function openActualLoginGate(page,{targetUrl,timeoutMs=25000}){
 await page.goto(targetUrl,{waitUntil:'commit',timeout:18000}).catch(()=>{});
 const started=Date.now();let clicked=false,snapshot;
 while(Date.now()-started<timeoutMs){
  const text=await page.locator('body').innerText({timeout:2000}).catch(()=>''),inspection=await inspectDouyinAccess(page),code=inspection.code,login=page.getByText('登录',{exact:true}).filter({visible:true}),count=await login.count();
  snapshot={at:new Date().toISOString(),code,inspection,loginControlCount:count,markers:['扫码登录','验证码登录','请输入手机号','安全验证','登录抖音'].filter(s=>text.includes(s)),clickedActualLoginControl:clicked,location:(()=>{const u=new URL(page.url());return u.origin+u.pathname;})(),authenticationPerformed:false};
  if(code!=='no_explicit_access_prompt')return snapshot;
  if(!clicked&&count){await login.first().click({timeout:3000});clicked=true;}
  await new Promise(r=>setTimeout(r,400));
 }
 return snapshot;
}
