import {classifyDouyinAccess} from '../../src/discovery/douyin-browser-evidence.mjs';

// A real login-full-panel was observed intercepting clicks before its text loaded.
// Inspect visibility and pointer interception; merely existing/hidden DOM is insufficient.
export async function inspectDouyinAccess(page){
 const text=await page.locator('body').innerText({timeout:2500}).catch(()=>''),textCode=classifyDouyinAccess(text);
 let location=null;try{const u=new URL(page.url());location=u.origin+u.pathname;}catch{}
 const title=typeof page.title==='function'?await page.title().catch(()=>''):'';
 const titleGate=location?.startsWith('https://www.douyin.com/')&&/^(?:验证码中间页|安全验证|抖音安全验证|请完成验证)$/.test(title.trim());
 let visibleVerificationFrames=0;
 if(location?.startsWith('https://www.douyin.com/')&&typeof page.frames==='function')for(const frame of page.frames().filter(f=>f!==page.mainFrame()).slice(0,8)){
  try{const element=await frame.frameElement();if(!await element.isVisible())continue;
   const frameText=await frame.locator('body').innerText({timeout:600});
   if(classifyDouyinAccess(frameText)==='security_verification_required'){visibleVerificationFrames++;break;}
  }catch{/* A detached/unreadable frame is not proof of a challenge. */}
 }
 const panels=location?.startsWith('https://www.douyin.com/')?await page.locator('[id^="login-full-panel-"],[id^="login-full-panel-"] *').filter({visible:true}).evaluateAll(nodes=>nodes.slice(0,100).map(n=>{const box=n.getBoundingClientRect(),style=getComputedStyle(n);return {width:box.width,height:box.height,pointerEvents:style.pointerEvents,visibility:style.visibility};}).filter(n=>n.width>0&&n.height>0&&n.pointerEvents!=='none'&&n.visibility==='visible')):[];
 // The image challenge can render without any main-document text or readable
 // child frame. Its observed overlay still intercepts ordinary page input.
 const verification=location?.startsWith('https://www.douyin.com/')?await page.locator('#captcha_container,#captcha_container *').filter({visible:true}).evaluateAll(nodes=>nodes.slice(0,100).map(n=>{const box=n.getBoundingClientRect(),style=getComputedStyle(n);return {width:box.width,height:box.height,pointerEvents:style.pointerEvents,visibility:style.visibility};}).filter(n=>n.width>0&&n.height>0&&n.pointerEvents!=='none'&&n.visibility==='visible')):[];
 return {code:titleGate||visibleVerificationFrames||verification.length||textCode==='security_verification_required'?'security_verification_required':textCode==='login_prompt'||panels.length?'login_prompt':'no_explicit_access_prompt',
  method:titleGate?'explicit_verification_page_title':visibleVerificationFrames?'visible_verification_frame':verification.length?'visible_verification_container':panels.length?'visible_intercepting_login_panel':'visible_text',title,visibleVerificationFrames,visibleVerificationSurfaces:verification.length,visibleLoginSurfaces:panels.length,textCode,location,observedAt:new Date().toISOString(),authenticationVerified:false};
}
export async function readDouyinAccess(page){return (await inspectDouyinAccess(page)).code;}
