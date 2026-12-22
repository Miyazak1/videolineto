import http from'node:http';import{randomBytes}from'node:crypto';
import{discoveryRunnerPage}from'./discovery-runner-page.mjs';import{unifiedCandidatesPage}from'./unified-candidates-page.mjs';
import{creatorComparisonPage}from'./creator-comparison-page.mjs';
import{renderSessionLedger as sessionLedger}from'./session-ledger-page.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export async function startDiscoveryRunnerServer(service,{preferredPort=0,workflowMode='legacy'}={}){
 const token=randomBytes(24).toString('hex');let origin;
 const server=http.createServer(async(req,res)=>{const send=(status,value,type='application/json')=>{res.writeHead(status,{'content-type':type+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(req.method==='HEAD'?undefined:type==='application/json'?JSON.stringify(value):value);};
  try{if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'请求来源无效'});
   const sessionMode=workflowMode==='single_session';
   const parts=req.url.match(/^\/api\/runs\/(run_[a-f0-9]{32})(?:\/(stop|feedback|result|resume|retry-search))?$/),resultRoute=req.url.match(/^\/runs\/(run_[a-f0-9]{32})\/result\/(legacy\/)?(report\.json|human-review-template\.json)?$/),attemptRoute=sessionMode&&req.url.match(/^\/runs\/(run_[a-f0-9]{32})\/attempts\/(step_\d{3})\/(report\.json)?$/);
   if(['GET','HEAD'].includes(req.method)){
    if(req.url==='/')return send(200,discoveryRunnerPage(token,{separatedGoals:workflowMode==='separate_goals'||sessionMode,singleSession:sessionMode}),'text/html');
    if(req.url==='/api/state')return send(200,{...service.status(),runs:service.list()});
    if(parts){if(parts[2]==='result')return send(200,await service.result(parts[1]));if(!parts[2])return send(200,await service.detail(parts[1]));}
    if(attemptRoute){const data=await service.attempt(attemptRoute[1],attemptRoute[2]);if(attemptRoute[3])return send(200,data.report);return send(200,creatorComparisonPage(data.report,{pageLabel:'独立步骤原始结果',workbenchHref:'/#run='+attemptRoute[1],reportHref:req.url+'report.json',partial:data.ref.state!=='completed',sourceLabel:'独立观察步骤；不是覆盖原失败或追加统计样本'}).replace('<h1>',`<p class="notice">${esc(data.ref.kind==='recovery'?'独立复查':'原始采集')} · ${esc(data.ref.stopReason)} · <a href="/runs/${attemptRoute[1]}/result/">查看批次及全部步骤</a></p><h1>`),'text/html');}
    if(resultRoute){const report=await service.result(resultRoute[1]);if(resultRoute[3]==='report.json')return send(200,report);
     if(resultRoute[3]==='human-review-template.json')return send(200,{version:'run-human-review.1',rows:report.rows.map(r=>({candidateId:r.candidateId,name:r.name,profile:r.profile,contentLabel:null,ownershipLabel:null,reason:null,reviewer:null})),independentLabelsVerified:false});
     const record=service.record(resultRoute[1]),partial=record.state!=='completed'&&record.state!=='empty',base=`/runs/${record.id}/result/`,back=`/#run=${record.id}`;
     if(resultRoute[2]){const banner=`<p class="notice"><a id="workbench-link" href="${back}">返回本批次工作台与反馈</a> · <a id="new-result-link" href="${base}">查看新版对比与作品图</a> · ${partial?'部分结果，批次尚未完整完成':'本批次结果已保存'} · 批次 ${esc(record.id)}</p>`;
      const sync=`<script>for(const id of ['workbench-link','new-result-link'])document.getElementById(id).addEventListener('click',function(){const p=new URLSearchParams(location.hash.slice(1)),u=new URL(this.href);if(p.has('candidate'))u.hash+=(u.hash?'&':'')+'candidate='+encodeURIComponent(p.get('candidate'));this.href=u.href;});</script>`;
      return send(200,unifiedCandidatesPage(report).replace('<h1>博主候选统一结果</h1>',banner+'<h1>博主候选统一结果</h1>').replace('</html>',sync+'</html>'),'text/html');}
     const stateLabels={stopped:'已停止',failed:'运行失败',needs_attention:'需要人工处理',interrupted:'进程中断',running:'运行中'};
     const page=creatorComparisonPage(report,{pageLabel:'批次只读结果',workbenchHref:back,reportHref:base+'report.json',legacyHref:base+'legacy/',partial,stateLabel:stateLabels[record.state]??record.state,sourceLabel:record.sourceKind==='synthetic'?'合成验收资料（非真实平台数据）':record.sourceKind==='controlled_workbench_experiment'?'受控故障实验，非自然异常恢复':'本批次保存的浏览器公开资料'});
     return send(200,sessionMode?page.replace('<h1>',sessionLedger(report.sessionWorkflow)+'<h1>'):page,'text/html');
    }
    return send(404,{error:'页面或批次不存在'});
   }
   if(req.method!=='POST')return send(405,{error:'不支持的操作'});
   if(req.headers['x-run-token']!==token||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'请刷新页面后重试'});
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>32768)return send(413,{error:'请求过大'});chunks.push(chunk);}let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(400,{error:'输入不是有效JSON'});}
   if(req.url==='/api/runs')return send(202,await service.start(body));
   if(parts?.[2]==='stop')return send(200,await service.stop(parts[1]));
   if(sessionMode&&parts?.[2]==='resume'){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)return send(400,{error:'接续不接收修改需求、路径或游标'});return send(202,await service.resume(parts[1]));}
   if(sessionMode&&req.url==='/api/session/close'){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)return send(400,{error:'会话控制参数无效'});return send(200,await service.endSession());}
   if(sessionMode&&parts?.[2]==='retry-search')return send(202,await service.retrySearch(parts[1],body));
   if(parts?.[2]==='feedback')return send(200,await service.feedback(parts[1],body));
   if(req.url==='/api/login/open')return send(202,await service.openLogin());
   if(req.url==='/api/login/close')return send(200,await service.closeLogin());
   return send(404,{error:'操作不存在'});
  }catch(error){const status=error.status??(error instanceof TypeError?400:500);send(status,{error:status===500?'本地处理未完成，请查看批次状态':error.message});}
 });
 const listen=port=>new Promise((resolve,reject)=>{const failed=e=>{server.off('listening',ready);reject(e);},ready=()=>{server.off('error',failed);resolve();};server.once('error',failed);server.once('listening',ready);server.listen(port,'127.0.0.1');});
 try{await listen(preferredPort);}catch(e){if(preferredPort&&['EADDRINUSE','EACCES'].includes(e.code))await listen(0);else throw e;}origin='http://127.0.0.1:'+server.address().port;
 return{url:origin,server,async close(){await new Promise(resolve=>server.close(resolve));await service.close();}};
}
