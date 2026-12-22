import http from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {inspectDouyinAccess} from './read-douyin-access.mjs';

// Acceptance-only, loopback, human input relay to the SAME headless page.
// No browser launch, navigation, JS evaluation, CAPTCHA solving or automatic input.
export async function openSilentManualTakeover({page,signal,timeoutMs=300000}){
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1000||timeoutMs>300000)throw Error('invalid_manual_timeout');
 const originalTarget=new URL(page.url());if(originalTarget.origin!=='https://www.douyin.com')throw Error('manual_target_origin_required');
 const token=randomBytes(32).toString('hex'),nonce=randomBytes(18).toString('base64');let origin,ended=false,queue=Promise.resolve(),resolve,reject;
 const done=new Promise((a,b)=>{resolve=a;reject=b;});done.catch(()=>{});
 const finish=(error,value)=>{if(ended)return;ended=true;error?reject(error):resolve(value);};
 const authorized=req=>{const value=req.headers['x-manual-token'];return typeof value==='string'&&value.length===token.length&&timingSafeEqual(Buffer.from(value),Buffer.from(token));};
 const reply=(res,status,value,type='application/json')=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'});res.end(type==='application/json'?JSON.stringify(value):value);};
 const html=()=>`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>本轮静默浏览器人工接管</title><style>body{margin:0;background:#101722;color:#eef3ff;font:15px system-ui}header{position:sticky;top:0;background:#172235;padding:14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}button,input{font:inherit;padding:8px;border-radius:7px}main{padding:12px}img{display:block;max-width:100%;height:auto;touch-action:none;user-select:none}small{display:block;color:#b9c8dc}#status{color:#ffe0a6}</style><header><strong>人工接管 · 同一个无头会话</strong><button id="continue">验证完成，继续采集</button><button id="cancel">取消本轮</button><span id="status">连接中</span><small>这是隔离验收入口。请亲自完成验证，必要时登录并点击“用户”。不要关闭专用会话；完成后点击继续。系统不会替你解验证码。</small></header><main><img id="view" draggable="false" alt="正在获取本轮浏览器画面"><p><input id="text" placeholder="需要输入文字时在此输入"><button id="type">输入到网页当前焦点</button><button id="enter">回车</button><button id="backspace">退格</button></p></main><script nonce="${nonce}">
const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);const view=document.getElementById('view'),status=document.getElementById('status');let stopped=false,serial=Promise.resolve(),dragging=false,lastMove=0,oldUrl;
async function api(route,body){const response=await fetch(route,{method:body?'POST':'GET',headers:{'x-manual-token':token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});if(!response.ok){let error;try{error=await response.json();}catch{}throw Error(error?.error||'连接不可用');}return response;}
function input(body){serial=serial.then(()=>api('/input',body)).catch(e=>{status.textContent=e.message;});return serial;}
function point(event){const r=view.getBoundingClientRect();return{x:Math.max(0,Math.min(view.naturalWidth-1,(event.clientX-r.left)*view.naturalWidth/r.width)),y:Math.max(0,Math.min(view.naturalHeight-1,(event.clientY-r.top)*view.naturalHeight/r.height))};}
view.onpointerdown=event=>{if(event.button!==0)return;event.preventDefault();view.setPointerCapture(event.pointerId);dragging=true;input({action:'down',...point(event)});};
view.onpointermove=event=>{if(!dragging||performance.now()-lastMove<35)return;lastMove=performance.now();input({action:'move',...point(event)});};
view.onpointerup=event=>{if(!dragging)return;dragging=false;input({action:'up',...point(event)});};view.onpointercancel=event=>{if(dragging){dragging=false;input({action:'up',...point(event)});}};
view.onwheel=event=>{event.preventDefault();input({action:'wheel',...point(event),delta:Math.max(-900,Math.min(900,event.deltaY))});};
document.getElementById('type').onclick=()=>{input({action:'type',text:document.getElementById('text').value});document.getElementById('text').value='';};document.getElementById('enter').onclick=()=>input({action:'key',key:'Enter'});document.getElementById('backspace').onclick=()=>input({action:'key',key:'Backspace'});
document.getElementById('continue').onclick=async()=>{try{await serial;const result=await(await api('/continue',{})).json();stopped=true;status.textContent='已交还采集程序，可以关闭本页。';}catch(e){status.textContent=e.message;}};document.getElementById('cancel').onclick=async()=>{try{await api('/cancel',{});}finally{stopped=true;status.textContent='已取消';}};
async function frame(){if(stopped)return;try{const blob=await(await api('/frame')).blob(),url=URL.createObjectURL(blob);view.onload=()=>{if(oldUrl)URL.revokeObjectURL(oldUrl);oldUrl=url;};view.src=url;status.textContent=dragging?'正在人工操作':'请完成验证后点击继续';}catch(e){status.textContent=e.message;}if(!stopped)setTimeout(frame,650);}frame();
</script></html>`;
 const server=http.createServer(async(req,res)=>{try{
  if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin)return reply(res,403,{error:'foreign_origin'});
  if(req.method==='GET'&&req.url==='/manual'){res.setHeader('content-security-policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; frame-ancestors 'none'`);return reply(res,200,html(),'text/html; charset=utf-8');}
  if(!authorized(req))return reply(res,401,{error:'manual_access_denied'});
  if(ended)return reply(res,409,{error:'manual_takeover_ended'});
  if(req.method==='GET'&&req.url==='/frame')return reply(res,200,await page.screenshot({type:'png',scale:'css',timeout:5000}),'image/png');
  if(req.method!=='POST'||req.headers.origin!==origin||!req.headers['content-type']?.startsWith('application/json'))return reply(res,403,{error:'manual_input_origin_required'});
  let bytes=0,body='';for await(const chunk of req){bytes+=chunk.length;if(bytes>2048)return reply(res,413,{error:'input_too_large'});body+=chunk;}let data;try{data=JSON.parse(body);}catch{return reply(res,400,{error:'invalid_input'});}
  if(req.url==='/cancel'){reply(res,200,{cancelled:true});finish(Error('manual_takeover_cancelled'));return;}
  if(req.url==='/continue'){
   for(let n=0;n<3;n++){const currentTarget=new URL(page.url());if(currentTarget.origin!==originalTarget.origin||currentTarget.pathname!==originalTarget.pathname)return reply(res,409,{error:'请回到本轮原网页后再交还控制'});const access=await inspectDouyinAccess(page);if(access.code!=='no_explicit_access_prompt')return reply(res,409,{error:'验证尚未解除，请在画面中完成后再继续'});const selector=originalTarget.pathname.startsWith('/user/')?'[data-e2e="user-info"]':'a[href*="/user/MS4"]',ready=await page.locator(selector).count();if(!ready)return reply(res,409,{error:'目标内容尚未就绪，请先显示博主列表或原账号资料'});if(n<2)await new Promise(r=>setTimeout(r,300));}
   reply(res,200,{continued:true});finish(null,{state:'human_returned_control',checkedAt:new Date().toISOString(),authenticationVerified:false});return;
  }
  if(req.url!=='/input')return reply(res,404,{error:'not_found'});
  const validActions=['down','up','move','wheel','type','key'];if(!validActions.includes(data.action))return reply(res,400,{error:'unsupported_input'});
  const viewport=page.viewportSize();if(['down','up','move','wheel'].includes(data.action)&&(!viewport||!Number.isFinite(data.x)||!Number.isFinite(data.y)||data.x<0||data.y<0||data.x>=viewport.width||data.y>=viewport.height))return reply(res,400,{error:'input_outside_viewport'});
  if(data.action==='key'&&!['Enter','Backspace','Tab','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(data.key)||data.action==='type'&&(typeof data.text!=='string'||data.text.length>200)||data.action==='wheel'&&(!Number.isFinite(data.delta)||Math.abs(data.delta)>1000))return reply(res,400,{error:'invalid_input'});
  queue=queue.catch(()=>{}).then(async()=>{if(ended)throw Error('manual_takeover_ended');if(['down','up','move','wheel'].includes(data.action))await page.mouse.move(data.x,data.y);if(data.action==='down')await page.mouse.down();if(data.action==='up')await page.mouse.up();if(data.action==='wheel')await page.mouse.wheel(0,data.delta);if(data.action==='type')await page.keyboard.insertText(data.text);if(data.action==='key')await page.keyboard.press(data.key);});await queue;reply(res,200,{ok:true});
 }catch(error){reply(res,503,{error:'manual_page_unavailable'});}});
 await new Promise((a,b)=>{server.once('error',b);server.listen(0,'127.0.0.1',a);});origin='http://127.0.0.1:'+server.address().port;
 const abort=()=>finish(Error('manual_takeover_aborted'));signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(()=>finish(Error('manual_takeover_expired')),timeoutMs);
 const close=async()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);finish(Error('manual_takeover_closed'));server.closeAllConnections();await new Promise(r=>server.close(r));};
 return{url:origin+'/manual#'+token,done,close};
}
