import {exact} from './contract.mjs';
import {goalListForChat} from './presentation.mjs';
export function registerDurableGoalTools({ctx,service,defineTool}){
 const names=[];
 for(const action of ['start','state','results','list','pause','resume','cancel','revoke','attach','review_start','review_state','review_results','review_stop']){
  const name='media_ops_goal_'+action;names.push(name);
  ctx.tools.register(defineTool({name,description:action==='start'?(service.recentFirstEnabled?'推荐近期作者优先：自然语言找博主时使用本工具，criteria.discoveryStrategy设为recent_first。先发现近期作品和新作者、核查个人定位与2条近期完整内容，再采互动。该模式最低粉丝1000、视频点赞中位50、5有效视频；topics只能是内容主题，个人IP不是主题。keywords保留用户指定搜索词，不自行扩写；topics为组内OR、组间AND，不要把同一短语与其子词重复设为必须同时满足的组。启动后结束聊天回复，右侧栏自动显示漏斗。':'')+'创建待批准的持久抖音搜索目标；聊天不能批准。请用户到右侧栏独立核对并填写确认文字，未完成时保持draft/pending，不能声称已排队或运行，input为JSON字符串{requestId,criteria:{keywords,topics,desiredCount,minFollowers,minMedianLikes,minSamples,recentSampleTarget,acceptPersonalWithTeam,discoveryStrategy,preflightPolicy}}。preflightPolicy不填沿用active-author-preflight.2；只有明确要求新版个人定位复验时才能显式选active-author-preflight.3，由新目标侧栏独立确认，不给旧目标更换规则。批准仅限固定目标，至完成/取消/撤销，无8小时业务到期。按返回状态回复；draft只能说待用户确认，不得保证正在采集；需独立后台执行器在线。不要终端等待或循环查询。只读公开资料，不写名单，不收费，不统计不可见播放量。':action==='attach'?'申请用户在右侧栏独立确认将已有目标接入本聊天。input仅{goalId}。不会自动继承其他聊天权限；模型不能批准。':`持久目标${action}，input为JSON字符串。${['pause','resume','cancel','revoke'].includes(action)?'字段goalId,commandId,expectedRevision（从最新state读取），同操作重试复用commandId。暂停可接续；取消/撤销终结，不自动重启。':action==='list'?'可选limit(1—50),after。':action==='results'?'字段goalId，可选limit(1—50),after。':'字段goalId。'} 只访问本聊天已绑定目标。漏斗人数均按平台账号ID去重，不是含重复的人次；scanRound是本地扫描轮次，不是已连续翻过的平台页数。recent_preflight_held表示刚处理的作者未通过预检，不代表整个目标暂停；目标运行状态只看state。多个工具结果可能是不同时间快照，不要混作同一时刻。归属未知是待核查，不作为单独排除理由。未知不算达标，公开归属线索不是身份认证。`,
   parameters:{input:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},...(['start','attach'].includes(action)?{timeoutMs:630000}:{}),
   ...(action.startsWith('review_')?{description:`固定待核查候选补证：${action}。input为JSON字符串，字段goalId${action==='review_start'?'、requestId（3—150位字母数字下划线或连字符；重试复用）':action==='review_results'?'，可选offset、limit(1—8)':''}。仅操作预先锁定、已批准目标中的补证队列，不新增搜索范围、不恢复原暂停目标、不降低条件、不修改原始记录或业务名单。state查询进度，results读取独立补证结果，stop停止补证。无配置时不可用，不要另建目标或终端等待。公开归属线索不等于实名认证。`}:{}),
   ...(service.verificationStatus?{description:`当前仅为零平台验证：合成资料，最终本人确认仅登记模拟步骤，不访问抖音、不启动采集器、不写名单。${action==='start'?'创建待本人侧栏确认的合成目标。input JSON为{requestId,criteria:{keywords:[关键词],topics:[[主题词]],desiredCount,minFollowers,minMedianLikes,minSamples,recentSampleTarget,acceptPersonalWithTeam,discoveryStrategy,preflightPolicy}}；discoveryStrategy只可填字符串recent_first；第3版preflightPolicy必须填完整字符串active-author-preflight.3，第2版为active-author-preflight.2，不填默认第2版，禁止传3或v3等缩写。最低粉丝1000、点赞50、样本5，recentSampleTarget填数字20。不要自动批准或重试新任务。':action==='list'?'列当前聊天合成目标。input可为空对象。':action==='attach'?'申请接入已有合成目标，input:{goalId}，仍须本人侧栏确认。':`合成目标${action}，input包含goalId；控制操作另含commandId和expectedRevision，查询不启动。`}只有用户主动要求才查状态；按返回的合成标识说明，不声称真实搜索或采集已运行。`}:{}),
   async execute(args,execution){try{execution.signal.throwIfAborted();const input=JSON.parse(args.input);let value;
    if(action==='start')value=await service.start(execution.agent,input,execution);
    else if(action==='attach'){exact(input,['goalId']);value=await service.attach(execution.agent,input.goalId,execution);}
    else value=await service.execute(execution.agent,action.replace('review_','review-'),input);
    if(action==='list')value=goalListForChat(value,input.limit??25);
    return JSON.stringify({ok:true,value,...(service.verificationStatus?{verification:service.verificationStatus()}:{})});
   }catch(e){return JSON.stringify({ok:false,error:{code:e.code??'goal_operation_unavailable',message:'请核查当前目标权限、条件版本或用户确认。未获批准不采集；不要自动另开任务或反复请求授权。'}});}}
  }));
 }
 return names;
}
