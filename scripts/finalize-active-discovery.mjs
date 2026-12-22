import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {hash} from '../src/discovery/candidates.mjs';
import {assessActivePreflight} from '../src/discovery/active-discovery.mjs';import {retainApprovedPreflightOwnership} from '../src/discovery/preflight-ownership-retention.mjs';
import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';import {summarizeGoalPerformance} from '../src/discovery/collection-goals.mjs';
const root=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(root??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),base='E:/CodexData/build/videoline/',plan=await read(root+'/plan.json'),run=await read(root+'/summary.json'),audit=await read(root+'/funnel-audit-01.json');
assert.equal(run.state,'completed');assert.equal(run.executionMode,'fixed_saved_23_authors');assert.equal(hash(run),audit.sourceRunDigest);assert.equal(hash(plan),audit.planDigest);assert.equal(run.preflights.length,23);assert.equal(run.browserAfterClose.closed,true);
const rows=[],changes=[],captures=new Set();let videos=0,images=0;const coverage=Object.fromEntries(['likes','comments','favorites','shares'].map(k=>[k,{valid:0,missing:0}]));
for(const p of run.preflights){
 const approved=await read(p.resultRef);assert.equal(hash(approved),p.resultDigest);assert(!plan.excludeCreatorIds.includes(p.creatorId));
 const metric=run.metricResults.find(m=>m.creatorId===p.creatorId),entry={creatorId:p.creatorId,name:p.name,profileUrl:approved.profile?.sourceUrl??'https://www.douyin.com/user/'+p.creatorId,
  preflightState:p.state,preflightReasons:p.reasons,preflightRef:p.resultRef,preflightDigest:p.resultDigest,ownership:p.ownership,followers:p.followers,recentSupportingTitles:p.supportingTitles,
  state:'preflight_held',statistics:null,shortlistConfirmed:false,privateIdentityVerified:false};
 if(metric){
  assert.equal(p.state,'ready_for_metrics');const receipt=await read(metric.resultRef);assert.equal(hash(receipt),metric.resultDigest);assert.equal(receipt.preflightDigest,hash(approved));
  const capture=await read(receipt.metricsCaptureRef);assert.equal(hash(capture),receipt.metricsCaptureDigest);assert(!captures.has(receipt.metricsCaptureDigest));captures.add(receipt.metricsCaptureDigest);
  const raw=capture.rows.find(r=>r.creatorId===p.creatorId);assert(raw);const row=structuredClone(receipt.row);
  for(const type of ['video','image'])assert.equal(hash(summarizeGoalPerformance(raw,row.statisticsByType[type].asOf,capture.policy).byType[type]),hash(row.statisticsByType[type]));
  const current=assessActivePreflight({raw,criteria:plan.criteria,asOf:capture.finishedAt,policyVersion:approved.version});
  const retained=retainApprovedPreflightOwnership({approved,currentProfile:current.profile,currentOwnership:current.ownership,asOf:capture.finishedAt});
  row.ownership=retained.ownership;const final=assessEvidenceCompleteSearchGoal(row,plan.criteria);
  assert.equal(hash(row.statisticsByType),hash(receipt.row.statisticsByType));assert.equal(hash(row.basicData),hash(receipt.row.basicData));assert.equal(hash(row.content),hash(receipt.row.content));
  if(retained.retained)changes.push({creatorId:p.creatorId,name:p.name,oldState:receipt.assessment.state,newState:final.state,reason:retained.basis,preflightDigest:hash(approved),statisticsChanged:false});
  const stats=row.statisticsByType.video;videos+=stats.sampleCount;images+=row.statisticsByType.image.sampleCount;
  for(const k of Object.keys(coverage)){coverage[k].valid+=stats.metrics[k].validCount;coverage[k].missing+=stats.metrics[k].missingCount;}
  assert(Object.values(row.statisticsByType).every(s=>s.works.every(w=>w.metrics.plays.value===null)));
  Object.assign(entry,{state:final.state,assessment:final,ownership:row.ownership.state,followers:final.followers,statistics:row.statisticsByType,
   metricReceiptRef:metric.resultRef,metricReceiptDigest:hash(receipt),captureRef:receipt.metricsCaptureRef,captureDigest:receipt.metricsCaptureDigest,
   retainedApprovedOwnership:retained.retained,ownershipEvidence:row.ownership.signals,contentEvidence:row.content.works.filter(w=>w.complete&&w.recent&&w.supporting&&!w.conflict).slice(0,3),
   qualityIssues:raw.issues??[],qualityDiagnostics:receipt.row.collectionDiagnostics?.rows??[],numericSnapshotCombined:false});
 }
 rows.push(entry);
}
assert.equal(new Set(rows.map(r=>r.creatorId)).size,23);assert.equal(rows.filter(r=>r.statistics).length,run.metricResults.length);
const config=await read(base+'durable-chat-live-20261209-27/chat-config.json'),baseline=await read(base+'qualification-review-20261209-01/all-goals-before.json'),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});let originalGoal;
try{const tables=Object.fromEntries(Object.keys(baseline.digests).map(t=>{assert(/^(goals|bindings|consents|steps|attempts|observations|candidates|commands|events|discovery_pages|author_queue)$/.test(t));return[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())];}));assert.equal(hash(tables),hash(baseline.digests));originalGoal=db.prepare('SELECT id,state,revision,authorization FROM goals WHERE id=?').get(plan.originalGoalId);assert.equal(originalGoal.state,'paused');assert.equal(originalGoal.revision,323);assert.equal(db.prepare('SELECT state FROM worker_slots').get().state,'stopped');}finally{db.close();}
assert.equal(hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8')),'7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9');
const counts=rows.reduce((m,r)=>(m[r.state]=(m[r.state]??0)+1,m),{}),report={version:'active-first-final-projection.1',at:new Date().toISOString(),planDigest:hash(plan),sourceRunDigest:hash(run),funnelAuditDigest:hash(audit),
 counts,preflightPassed:run.preflights.filter(r=>r.state==='ready_for_metrics').length,metricsCaptured:run.metricResults.length,videoSamples:videos,imageSamples:images,videoMetricCoverage:coverage,cost:audit.cost,heldReasons:audit.heldReasons,heldReasonCountsOverlap:true,
 changes,originalGoal,original11BusinessTablesUnchanged:true,dailyPackageUnchanged:true,originalGoalModified:false,businessWrites:0,unseenPlaysUsed:false,
 boundary:'23 leads are new relative to the frozen 267 account IDs, not independently verified unique people. All original raw receipts remain immutable. Source-bound approved preflight evidence may be retained only for identical current profile fields within 7 days. No shortlist approval or daily plugin deployment.',rows};
await fs.writeFile(root+'/final-projection-01.json',JSON.stringify(report,null,2),{flag:'wx'});
const clean=s=>String(s??'未知').replaceAll('|','／').replace(/[\r\n]/g,' '),labels={matched:'符合公开规则',excluded:'互动未达门槛',preflight_held:'未进入互动'},own={personal_ip:'个人IP线索',personal_with_team:'个人带团队线索',needs_review:'定位待核查',institution_official:'机构官方定位'},reason={likes_below_threshold:'视频点赞中位数不足50',public_operator_unresolved:'定位证据不足',followers_below_threshold:'粉丝不足1000',recent_complete_content_below_two:'不足2条近期完整相关内容'};
const lines=['# 23位近期作者：预检与互动采集结果','',`本轮完成23位预检，${report.preflightPassed}位通过后才采互动；最终${counts.matched??0}位符合公开数据规则、${counts.excluded??0}位互动未达、${counts.preflight_held??0}位未进入互动。不是实名认证、名单确认或原20位业务目标已完成。`,'',`视频样本${videos}条，点赞/评论/收藏/分享各${coverage.likes.valid}个有效值，样本内缺失${coverage.likes.missing}；图文另计${images}条，不混入视频点赞中位数。未统计不可见播放量。`,'', '## 逐账号结果','', '| 作者 | 公开定位 | 粉丝来源值 | 有效视频 | 视频点赞中位 | 结论及缺口 |','| --- | --- | ---: | ---: | ---: | --- |'];
for(const r of rows)lines.push(`| [${clean(r.name)}](${r.profileUrl}) | ${own[r.ownership]??clean(r.ownership)} | ${r.followers??'未知'} | ${r.assessment?.validLikesSamples??'未采'} | ${r.assessment?.medianLikes??'未采'} | ${labels[r.state]}${r.preflightReasons.length?'：'+r.preflightReasons.map(x=>reason[x]??x).join('、'):r.assessment?.reasons.length?'：'+r.assessment.reasons.map(x=>reason[x]??x).join('、'):''} |`);
lines.push('', '## 证据、成本与限制','', '首个词33条普通网页响应元数据只用于找作者；按原267位ID去重及180天发布时间筛选得到23位线索。没有把响应标题直接当完整内容。主页预检不保存作品互动、不做详情核对；通过后才执行有绑定摘要的互动采集。','', '预检规则修复普通昵称误漏：需要已绑定个人学习简介和两条不同的近期本人经历；机构/公司、假设/申请辅导广告、重复或旧作不能据此放行。原粉丝、近期内容、视频样本和点赞门槛不改。','', `本轮复用了既有23份预检及5份互动，新增4份互动。唯一视频样本共${videos}条，旧新累计快照不相加。整个逻辑链的预检实际采集约${Math.round(audit.cost.preflightActiveMs/1000)}秒、互动约${Math.round(audit.cost.metricActiveMs/1000)}秒；其中本次最后接续新增互动约${Math.round(audit.cost.newMetricActiveMs/1000)}秒。这些来自不同会话，不拼成连续采集时长；不把人工等待或搜索墙钟混入实际采集。`, '', `${changes.length}位保留了预检阶段仍有效的定位证据。${changes.map(c=>`${c.name}：${c.oldState}→${c.newState}`).join('；')}。只有绑定主页关键字段一致且证据未过期才沿用；原始回执和统计完全不改。`, '', '14位未进入互动的原因按字段可能重叠，不能把原因数相加当人数；未知不是机构、不符合或零值。个别详情核对未就绪、慢响应恢复等质量问题保留在JSON的qualityIssues/qualityDiagnostics中。有限样本不是全账号覆盖，也不是每天的增长曲线。','', '搜索来源与上一轮补证人群不同，本轮证明分层链路可用并避免给预检未通过者采互动；不把两批转化率差异宣称为随机实验的因果效果。','', `原目标保持paused/revision323，原11业务表及日常package摘要已复验。没有安装日常新版，不依赖TikHub、不调用外部模型、不写名单。原始文件、失败、所有旧包与演示保留。逐账号来源、四指标统计和审计：[final-projection-01.json](${root}/final-projection-01.json)。`,'');
await fs.writeFile('docs/assessment/active-first-discovery-results-2026-12-10.md',lines.join('\n'),{flag:'wx'});
console.log(JSON.stringify({...report,rows:undefined},null,2));
