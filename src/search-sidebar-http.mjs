import {ownerRequestContext} from './long-goals/owner-consent.mjs';
const headers={'cache-control':'no-store','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff'};
const messages={native_window_unavailable:'当前采集模式不提供原生窗口验证，请使用侧栏接管。',manual_mode_already_selected:'本轮已选择接管方式，请在原入口完成验证。',manual_native_input_only:'请直接在专用窗口操作，完成后回到侧栏继续。',native_window_show_failed:'专用窗口未能确认显示，本轮已停止，请保留记录后核查。',search_scope_denied:'当前聊天未获此任务权限，请先在聊天中启动并授权。',sidebar_session_not_ready:'请先在当前聊天发送消息以初始化搜索插件。',manual_takeover_stale:'本次接管已结束或已过期，请刷新查看当前任务。',manual_takeover_not_opened:'请先点击“在侧栏接管”。',manual_verification_still_visible:'验证仍然可见，请亲自完成后再点击继续。',manual_content_not_ready:'网页内容尚未就绪，请先显示原账号资料或用户列表。',manual_return_to_original_page:'请返回本轮原来的网页后再交还控制。',invalid_manual_input:'本次输入无效，请在网页画面范围内操作。',manual_frame_busy:'画面正在刷新，请稍候。'};
Object.assign(messages,{manual_return_check_timeout:'验证后网页就绪检查超时，尚未恢复采集；已保留当前会话，请交还控制以便核查。',manual_return_check_busy:'上一次网页就绪检查仍未结束，请勿重复提交。',manual_return_check_failed:'验证后网页检查发生内部错误，尚未恢复采集；请交还控制以便核查。'});
Object.assign(messages,{owner_confirmation_required:'缺少独立业务确认，保持不执行；已有结果保留。',owner_confirmation_expired:'本次确认入口已过期，未启动。请在聊天中重新申请原目标确认。',owner_confirmation_source_required:'确认来源无法验证，未批准、未启动。',owner_confirmation_binding_mismatch:'确认入口、聊天或目标绑定不一致，未启动；请返回重新核对。',owner_confirmation_text_required:'确认文字不匹配或未明确批准，未启动。',search_authorization_independent_confirmation_required:'旧问答授权入口已停用。请申请持久目标，在右侧栏完成独立业务确认；旧结果仍可查询或停止。'});
export function createSearchSidebarHttp({service,origin}){return async request=>{try{
 const expected=new URL(origin()),requestOrigin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
 // Connection's exact-route dispatcher admits only the authenticated owner.
 // Desktop 0.2.1-rc.3 checks dsh-app://app in its native protocol handler, then
 // strips Origin and Sec-Fetch-Site while forwarding with its owner cookie.
 const nativeOwnerForward=requestOrigin===null&&site===null;
 if(request.method!=='POST'||request.headers.get('host')!==expected.host||(!nativeOwnerForward&&requestOrigin!==expected.origin)||!['same-origin',null].includes(site)||request.headers.get('content-type')?.split(';')[0]!=='application/json')return Response.json({ok:false,error:{code:'sidebar_origin_denied',message:'请求来源未通过校验，请在当前Harness聊天中打开搜索侧栏。'}},{status:403,headers});
 const raw=await request.text();if(Buffer.byteLength(raw)>8192)throw Error('sidebar_input_too_large');const body=JSON.parse(raw);if(!body||Object.getPrototypeOf(body)!==Object.prototype||Object.keys(body).some(k=>!['sessionId','command','input'].includes(k)))throw Error('invalid_sidebar_request');
 const ownerAction=typeof body.command==='string'&&body.command.startsWith('owner-consent-')?body.command.slice(14):null;
 if(ownerAction&&!['list','prepare','submit'].includes(ownerAction))throw Error('invalid_owner_confirmation_action');
 const value=ownerAction?await service.ownerExecute(body.sessionId,ownerAction,body.input??{},ownerRequestContext({origin:expected.origin,mode:nativeOwnerForward?'owner_forward_without_origin':'same_origin_owner'})):await service.execute(body.sessionId,body.command,body.input??{});
 if(['manual-frame','durable-manual-frame'].includes(body.command))return new Response(value,{headers:{...headers,'content-type':'image/png'}});
 return Response.json({ok:true,value},{headers});
 }catch(error){return Response.json({ok:false,error:{code:error.code??'sidebar_operation_unavailable',message:messages[error.code]??'操作尚不可用，请核查当前任务、授权或验证状态。'}},{status:400,headers});}};}
