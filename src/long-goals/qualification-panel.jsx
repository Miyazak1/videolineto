import React,{useEffect,useState} from 'react';
import {ownershipLabels} from '../application/ownership-presentation.mjs';
import {displayNumber} from './creator-detail.jsx';
const gaps={ownership_unverified:'公开资料仍不足以核清账号归属',content_evidence_insufficient:'近期完整作品不足以满足内容规则',likes_missing:'未取得可统计的近期视频点赞',insufficient_likes_samples:'有效视频样本未达原门槛',followers_missing:'粉丝数未取得',followers_below_threshold:'粉丝数低于原门槛',likes_below_threshold:'点赞中位数低于原门槛',institutional_account:'机构官方定位',content_not_matched:'内容不满足规则'};
export function QualificationPanel({api,goalId,openSource}){
 const [state,setState]=useState(null),[page,setPage]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let closed=false,pending=false;setState(null);setPage(null);setError('');async function poll(){if(pending)return;pending=true;try{const value=await api('durable-review-state',{goalId});if(!closed)setState(value);}catch{if(!closed)setState(null);}finally{pending=false;}}poll();const timer=setInterval(poll,4000);return()=>{closed=true;clearInterval(timer);};},[api,goalId]);
 async function action(command,extra={}){setBusy(true);try{const value=await api('durable-review-'+command,{goalId,...extra});if(command==='results')setPage(value);else setState(value);setError('');}catch{setError('补证操作未确认，请刷新状态后核查。原目标与历史资料保持不变。');}finally{setBusy(false);}}
 if(!state?.enabled)return null;
 const labels={ready:'待开始',running:'正在补证',waiting:'已暂停，需处理原因',completed:'本轮补证结束'};
 return <section aria-label="固定候选补证">
  <h3>待核查账号补证 · {labels[state.status]??'待核查'}</h3>
  <p>已补证 {state.completed} / {state.total} 个账号{state.current?' · 当前：'+state.current:''}</p><progress max={state.total} value={state.completed}/>
  <p>符合 {state.counts.matched??0} · 仍待核查 {state.counts.needs_review??0} · 不符合 {state.counts.excluded??0}</p>
  {state.assessmentLayer==='source_checked_public_positioning'&&<p>其中 {state.publicSourceReviewedCount} 个账号已逐项核对公开定位原文（AI辅助）；这不代表实名认证或名单批准。</p>}
  <small>本轮独立补证结论与上方原目标历史快照分别计数。原记录和条件保留，按平台账号计数，不保证不同账号属于不同真人。</small>
  {state.reason&&state.status==='waiting'&&<p role="alert">补证已停止：{state.reason}。已有证据与失败记录保留，不自动重试。</p>}
  <div className="ms-toolbar">{['ready','waiting'].includes(state.status)&&<button disabled={busy} onClick={()=>action('start',{requestId:'review_'+globalThis.crypto.randomUUID()})}>{state.status==='ready'?'开始固定队列补证':'接续补证队列'}</button>}{state.status==='running'&&<button disabled={busy} onClick={()=>action('stop')}>停止补证</button>}<button disabled={busy} onClick={()=>action('results',{offset:0,limit:8})}>查看补证结果</button></div>
  {page&&<><div className="ms-table-scroll"><table><thead><tr><th>账号与公开归属</th><th>近期视频样本</th><th>结论与依据</th></tr></thead><tbody>{page.rows.map(r=><tr key={r.creatorId}>
   <td><strong>{r.name}</strong><br/>{ownershipLabels[r.ownership]??'归属待核查'}{r.publicSourceChecked&&<small> · 已核对原文</small>}{r.profileUrl&&<div><button onClick={()=>openSource?.(r.profileUrl)}>主页来源 ↗</button></div>}</td>
   <td>粉丝 {displayNumber(r.followers)}<br/>点赞中位 {displayNumber(r.medianLikes)}<br/><small>有效 {r.validLikesSamples??0} 条</small></td>
   <td>{r.assessment==='matched'?'符合原规则':r.assessment==='excluded'?'不符合':'仍有证据缺口'}<details><summary>公开依据与缺口</summary>{(r.missing??[]).map(g=><p key={g}>{gaps[g]??'尚有资料需要核查'}</p>)}{r.diagnostics?.content==='only_older_or_outside_window_titles_observed'&&<p>本次可见完整作品均在近期窗口外；不据此断言账号从未更新。</p>}<h4>归属原文</h4>{!(r.ownershipEvidence??[]).length&&<p>尚无足够绑定原文。</p>}{(r.ownershipEvidence??[]).map((e,i)=><p key={i}>{e.text}{e.sourceUrl&&<button onClick={()=>openSource?.(e.sourceUrl)}>来源 ↗</button>}</p>)}<h4>作品标题证据</h4>{!(r.contentEvidence??[]).length&&<p>暂无可用完整标题。</p>}{(r.contentEvidence??[]).map(e=><p key={e.workId}>{e.title}<br/><small>{e.publishedAt??'发布时间未知'} · {e.recent?'近期窗口内':'窗口外或日期待核查'}</small>{e.sourceUrl&&<button onClick={()=>openSource?.(e.sourceUrl)}>作品来源 ↗</button>}</p>)}</details></td>
  </tr>)}</tbody></table></div>{page.nextOffset!==null&&<button disabled={busy} onClick={()=>action('results',{offset:page.nextOffset,limit:8})}>下一页补证结果</button>}</>}{error&&<p role="alert">{error}</p>}
 </section>;
}
