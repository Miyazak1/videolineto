import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
const root='E:/CodexData/build/videoline/qualification-review-20261209-01';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const report=await read(root+'/final-review-profile-repaired-02.json');
const projection=await read('E:/CodexData/build/videoline/durable-chat-live-20261208-21/qualification-review/source-checked-projection-final.json');
const stats=await read(root+'/live-statistics-final-profile-repaired-02.json');
assert(stats.passed&&stats.realRevisited===123&&stats.videoSamples===699);
const baseline=await read(root+'/all-goals-before.json');
const config=await read('E:/CodexData/build/videoline/durable-chat-live-20261208-03/chat-config.json');
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
let original,workerSlots;
try{
 const digests=Object.fromEntries(Object.keys(baseline.digests).map(t=>{assert(/^(goals|bindings|consents|steps|attempts|observations|candidates|commands|events|discovery_pages|author_queue)$/.test(t));return[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())];}));
 assert.equal(hash(digests),hash(baseline.digests));
 original=db.prepare('SELECT id,state,revision,epoch FROM goals WHERE id=?').get(report.goal.id);assert.equal(original.state,'paused');assert.equal(original.revision,323);
 workerSlots=db.prepare('SELECT * FROM worker_slots').all().map(r=>({state:r.state,activeGoal:r.active_goal??null}));
}finally{db.close();}
const oldConfig=await read('E:/CodexData/build/videoline/durable-chat-live-20261208-01/chat-config.json');
const oldDb=new DatabaseSync(oldConfig.durableGoalDatabase,{readOnly:true});let retained;
try{retained=oldDb.prepare('SELECT id,state,revision FROM goals WHERE id=?').get('target_56d13eea57814db69d82ad81665ddad5');assert.equal(retained.state,'paused');assert.equal(retained.revision,13);}finally{oldDb.close();}
const dailyText=await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8');
// The retained baseline hashes canonical JSON string values, not raw file bytes.
const dailyHash=hash(dailyText);assert.equal(dailyHash,'7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9');
const audit={at:new Date().toISOString(),original11BusinessTablesUnchanged:true,original,retained,dailyPackageUnchanged:true,dailyHash,workerSlots,reviewResults:report.realResults,combinedIndependentProjection:report.combinedIndependentProjection,statisticsPassed:stats.passed,videoSamples:stats.videoSamples,businessWrites:0,nativeAcceptance:{scope:'observed isolated desktop sidebar on package 0.7.23-worker-qualification.5; not daily deployment',originalChatPreserved:true,completed123:true,countsDisplayed:true,originalSavedGoalLabel:true,readOnlySavedResults:true,workerRequired:false,expandedProfileAndWorkEvidence:true,emojiNicknameRepairObserved:'英国丘比特',obsoleteProfileBindingGapRemoved:true,oldPackagesAndFailuresRetained:true},limitations:['account counts are not verified unique people','no complete account coverage claim','no independent human identity certification','101 of reviewed123 remain unresolved','original desired20 not reached']};
await fs.writeFile(root+'/final-preservation-01.json',JSON.stringify(audit,null,2),{flag:'wx'});
const state={matched:'符合',needs_review:'待核查',excluded:'排除'},owner={personal_ip:'个人IP公开定位',personal_with_team:'个人带团队公开定位',institution_official:'机构官方定位',needs_review:'归属未确认'};
const reasons={ownership_unverified:'账号归属未确认',content_evidence_incomplete:'内容证据不足',content_not_matched:'内容不满足规则',followers_below_threshold:'粉丝低于1000',likes_below_threshold:'点赞中位数低于50',insufficient_samples:'有效视频样本不足5条',institutional_account:'机构官方号',likes_unknown:'点赞未知',followers_unknown:'粉丝未知'};
const clean=s=>String(s??'未知').replace(/\|/g,'／').replace(/[\r\n]+/g,' ');
const rows=[...projection.rows].sort((a,b)=>['matched','needs_review','excluded'].indexOf(a.assessment)-['matched','needs_review','excluded'].indexOf(b.assessment));
const lines=['# 123位账号真实补证结果','', '本表是独立研究结果，不是已批准的业务名单。原目标及其历史1／123／143保持不变。所有123位均重新访问；公开定位经程序和本次编码代理核对，不等于主体实名认证或独立人工验收。','', '本轮：16符合、101待核查、6排除。结合其他144位旧证据及样本充分性修正，267位独立投影为17符合、110待核查、140排除。后者不是267位全部重新采集，也不代表17个不同自然人。','', '门槛：粉丝≥1000、180天窗口、视频点赞中位数≥50、有效样本≥5、原留学内容规则、个人IP或个人带团队。未知保留未知；不可见播放量不统计。','', '| 账号／主页 | 结论 | 公开定位 | 粉丝 | 视频点赞中位数 | 有效视频数 | 缺口／原因 |','| --- | --- | --- | ---: | ---: | ---: | --- |'];
for(const r of rows){const detail=report.rows.find(x=>x.creatorId===r.creatorId);lines.push(`| [${clean(r.name)}](${r.profileUrl}) | ${state[r.assessment]} | ${owner[r.ownership]??clean(r.ownership)} | ${r.followers??'未知'} | ${r.medianLikes??'未知'} | ${r.validLikesSamples??0} | ${clean(detail.assessment.reasons.map(x=>reasons[x]??x).join('；')||'原规则通过；尚未确认业务名单')} |`);}
lines.push('', '## 证据与覆盖边界','', '699条近期视频样本的点赞、评论、收藏、分享各699项有效，样本内无缺失；逐作品独立重算通过。该覆盖率只针对已纳入的视频，不能解释为每个账号都有近期作品或全账号已采全。逐作品来源、简介原文、观察时间和分页缺口在隔离版右侧栏展开查看。','', '[评估与修复记录](qualification-review-2026-12-09.md)', '');
await fs.writeFile('docs/assessment/qualification-review-results-2026-12-09.md',lines.join('\n'),{flag:'wx'});
console.log(JSON.stringify(audit,null,2));
