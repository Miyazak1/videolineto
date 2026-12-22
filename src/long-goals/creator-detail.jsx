import {activeFirstLabel,activeFirstReasons} from '../application/active-first-presentation.mjs';
import React,{useState} from 'react';
import {ownershipLabels} from '../application/ownership-presentation.mjs';
const metricNames={likes:'点赞',comments:'评论',favorites:'收藏',shares:'分享'};
const num=v=>{if(v===null||v===undefined)return null;const n=typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v);return Number.isFinite(n)?n:null;};
export const displayNumber=v=>{const n=num(v);return n===null?'未取得':n>=10000?(n/10000).toFixed(1)+'万':n.toLocaleString('zh-CN',{maximumFractionDigits:1});};
const localTime=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）':'时间未知';
export function DurableCreatorDetail({detail,openSource}){
 const [metric,setMetric]=useState('likes'),[selected,setSelected]=useState(null),c=detail.candidate,stats=c.statistics?.video,works=[...(stats?.works??[])].sort((a,b)=>String(a.publishedAt).localeCompare(String(b.publishedAt))||a.id.localeCompare(b.id));
 const preflight=c.activeFirst?.phase==='preflight';
 const max=Math.max(1,...works.map(w=>w.metrics?.[metric]?.status==='available'?num(w.metrics[metric].value)??0:0)),width=Math.max(640,works.length*24),height=220,pad=46,step=(width-pad-10)/Math.max(1,works.length);
 return <section className="ms-section" aria-label="持续目标作者详情"><div className="ms-task-line"><h3>{c.name??c.id}</h3>{c.url&&<button onClick={()=>openSource?.(c.url)}>打开抖音主页 ↗</button>}</div>
 <p>{ownershipLabels[c.ownership]??'归属待核查'} · {c.contentState==='recommendable'?'内容符合规则':c.contentState==='excluded'?'内容不符合':'内容证据待补'} · 公开定位不等于真实身份认证</p>
 {c.activeFirst&&<div role="note"><strong>{activeFirstLabel(c.activeFirst)}</strong>{c.activeFirst.reasons.map(x=><p key={x}>{activeFirstReasons[x]??'尚有证据缺口'}</p>)}{c.activeFirst.retainedApprovedOwnership&&<p>主页关键资料未变，保留预检阶段仍有效的定位依据。</p>}</div>}
 <p>{c.bio??'暂无绑定简介'}</p><p>粉丝 {displayNumber(c.followers?.value)} · {preflight?<>预检观察时间 {localTime(c.activeFirst.observedAt)}</>:<>视频统计样本 {stats?.sampleCount??0} 条 · 观察时间 {localTime(stats?.asOf)}</>}</p>
 {detail.sourceKind!=='live_browser'&&<p className="ms-error">{detail.sourceKind==='synthetic'?'合成验收资料，不是真实平台结果。':'已保存公开资料，不是本轮新采集。'}</p>}
 {preflight?<p className="ms-empty">预检阶段未采集互动。通过内容和个人定位核查后才统计作品表现；未采不代表零表现或采集缺失。</p>:<>
 <div className="ms-metric-grid">{Object.entries(metricNames).map(([key,name])=>{const m=stats?.metrics?.[key];return <div className="ms-metric" key={key}><span>{name}中位数</span><strong>{displayNumber(m?.median)}</strong><small>有效 {m?.validCount??0} · 缺失 {m?.missingCount??0}</small><small>均值 {displayNumber(m?.mean)} · 最高 {displayNumber(m?.max)}</small></div>;})}</div>
 <h4>逐作品表现</h4><label>查看指标 <select value={metric} onChange={e=>setMetric(e.target.value)}>{Object.entries(metricNames).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></label>
 <p className="ms-muted">按作品发布时间排列；柱高是观察时的累计数，不能解释为同一作品的增长。缺失不为零，图文与视频分开；这里仅展示视频。</p>
 {!works.length?<p className="ms-empty">尚无可绘制的视频样本，保留缺口，不绘制零值。</p>:<><div className="ms-chart-scroll"><svg role="img" aria-label={metricNames[metric]+'逐作品表现'} viewBox={'0 0 '+width+' '+height} style={{minWidth:width}}>{[0,.5,1].map(p=><g key={p}><line x1={pad} x2={width} y1={height-30-p*170} y2={height-30-p*170} stroke="currentColor" opacity=".15"/><text x={pad-5} y={height-26-p*170} textAnchor="end" className="ms-axis">{displayNumber(max*p)}</text></g>)}{works.map((w,i)=>{const known=w.metrics?.[metric]?.status==='available',v=known?num(w.metrics[metric].value):null,h=v===null?0:Math.max(2,v/max*170);return <g key={w.id} role="button" tabIndex="0" aria-label={(w.title??w.id)+' '+metricNames[metric]+' '+displayNumber(v)} onClick={()=>setSelected(w.id)} onKeyDown={e=>{if(e.key==='Enter')setSelected(w.id);}}><rect x={pad+i*step+2} y={height-30-(known?h:5)} width={Math.max(3,step-5)} height={known?h:5} rx="3" fill={known?(selected===w.id?'#10bca4':'#7189ff'):'#b3b9c7'}/><title>{w.title??w.id} · {displayNumber(v)}</title></g>;})}</svg></div>
 <div className="ms-table-scroll"><table><thead><tr><th>作品／发布时间</th>{Object.values(metricNames).map(n=><th key={n}>{n}</th>)}</tr></thead><tbody>{works.map(w=><tr key={w.id} style={selected===w.id?{background:'rgba(113,137,255,.12)'}:{}}><td>{w.url?<button onClick={()=>openSource?.(w.url)}>{w.title??w.id} ↗</button>:w.title??w.id}<br/><small>{w.publishedAt??'发布时间未知'}</small></td>{Object.keys(metricNames).map(k=><td key={k}>{w.metrics?.[k]?.status==='available'?displayNumber(w.metrics[k].value):'未取得'}</td>)}</tr>)}</tbody></table></div></>}
 </>}
 <details><summary>内容依据与数据边界</summary><p>{c.strictTopicGroupMatching?<>当前展示的近期完整标题 {c.completeTitleCount??0} 条，其中同时满足全部主题组 {c.supportingCount??0} 条；不是全账号覆盖。以下优先展示相关依据。</>:<>完整近期标题 {c.completeTitleCount??0} 条，支持当前主题 {c.supportingCount??0} 条。</>}</p>{c.evidence?.map(w=><p key={w.workId}>{w.title??'标题待补'}{w.url&&<button onClick={()=>openSource?.(w.url)}>查看来源 ↗</button>}</p>)}{!preflight&&<p>样本目标 {c.sampling?.target??'未提供'} 条；已观察 {c.sampling?.observedInWindow??'未知'} 条。缺失指标保持未知，不推断不可见播放量。</p>}</details>
 </section>;
}
