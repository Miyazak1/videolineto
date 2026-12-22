import React,{useEffect,useRef,useState} from 'react';

export function OwnerConsentPanel({api,onConfirmed}){
 const [requests,setRequests]=useState([]),[prepared,setPrepared]=useState(null),[text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const client=useRef(null),alive=useRef(true),locked=useRef(false);
 useEffect(()=>{alive.current=true;let pending=false;async function refresh(){if(pending)return;pending=true;try{const r=await api('owner-consent-list',{});if(alive.current)setRequests(r.requests);}catch{if(alive.current){setRequests([]);setPrepared(null);setError('确认来源暂不可验证，保持未批准，不会启动。');}}finally{pending=false;}}refresh();const timer=setInterval(refresh,5000);return()=>{alive.current=false;clearInterval(timer);};},[api]);
 async function act(event,r,submit=false){
  // This guard reduces accidental programmatic UI submissions. Server-side
  // authorization relies on the scoped, expiring capability, not isTrusted.
  if(!event.isTrusted||locked.current)return;
  client.current??=crypto.randomUUID();locked.current=true;setBusy(true);setError('');
  try{
   if(submit){const result=await api('owner-consent-submit',{requestId:r.requestId,clientId:client.current,token:prepared.token,confirmation:text,decision:'approve'});if(alive.current){setPrepared(null);setText('');setRequests(rows=>rows.filter(x=>x.requestId!==r.requestId));if(result.goal?.id===r.goalId)onConfirmed?.(result.goal);}}
   else {const p=await api('owner-consent-prepare',{requestId:r.requestId,clientId:client.current});if(alive.current){setPrepared({...p,id:r.requestId});setText('');}}
  }catch{if(alive.current){setPrepared(null);setText('');setError('本次确认未完成或已失效，未启动；请重新核对，勿重复提交旧入口。');}}
  finally{locked.current=false;if(alive.current)setBusy(false);}
 }
 return <section aria-label="独立业务批准"><h2>需要你本人确认</h2><p>聊天只能申请。展示、隐藏、到期或问答返回都不会批准。核对后由你主动确认，系统才允许执行。</p>
 {requests.length===0&&<p>当前没有有效的待批准请求。</p>}
 {requests.map(r=><article key={r.requestId}><h3>{r.kind==='attach'?'接入已有目标':'批准新的搜索目标'}</h3><p>目标 {r.goalId}</p>
 {r.goal&&<><p>搜索词：{r.goal.criteria.keywords.join('、')}；目标 {r.goal.criteria.desiredCount} 位。</p><p>粉丝至少 {r.goal.criteria.minFollowers}；{r.goal.criteria.windowDays}天内至少 {r.goal.criteria.minSamples}条有效视频；点赞中位至少 {r.goal.criteria.minMedianLikes}；采样目标 {r.goal.criteria.recentSampleTarget}。</p><p>内容各组均需满足：{r.goal.criteria.topics.map(g=>g.join(' 或 ')).join('；并且 ')}。</p><p>{r.goal.criteria.acceptPersonalWithTeam?'允许个人IP和个人带团队':'仅个人IP'}；个人定位与近期内容先预检。规则 {r.goal.criteria.preflightPolicy??r.goal.criteria.policyVersion}。不发消息、不关注、不发布、不收费、不统计不可见播放量、不写业务名单。</p></>}
 <p>条件版本 {r.digest}；入口到期：{new Date(r.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}（北京时间）。重启后需重新申请；可随时暂停或撤销。</p>
 {prepared?.id!==r.requestId?<button disabled={busy} onClick={e=>act(e,r)}>我已核对，准备确认</button>:<><p>请亲自输入：<strong>{prepared.phrase}</strong>。仅作用于本目标。</p><label>本次确认文字<input value={text} autoComplete="off" onChange={e=>setText(e.target.value)}/></label><button disabled={busy||text!==prepared.phrase} onClick={e=>act(e,r,true)}>确认并{r.kind==='attach'?'接入':'启动'}</button><button disabled={busy} onClick={()=>{setPrepared(null);setText('');}}>返回核对</button></>}
 </article>)}{error&&<p role="alert">{error}</p>}</section>;
}
