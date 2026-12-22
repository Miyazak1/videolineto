import z from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { Store } from "./store.mjs";
import { MediaService } from "./service.mjs";
import { demand } from "./domain.mjs";
export const name = "videoline-media-ops";
export const inject = ["connection", "tools"];
export const Config = z.object({ dataRoot: z.string().required() });
export function apply(ctx, config) {
  const service = new MediaService(new Store(config.dataRoot));
  ctx.effect(() => () => service.close(), "media-ops: database lifetime");
  // Exact /api routes use Connection's owner-only admission and both carriers.
  // A separate rpc.handle channel requires webServer in the caller scope.
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: "/api/mediaops.command",
        methods: ["POST"],
        requestBody: "buffered",
        fetch: async (request) => {
          let rpcId = "invalid";
          try {
            request.signal.throwIfAborted();
            const raw = await request.text();
            demand(
              Buffer.byteLength(raw, "utf8") <= 2 * 1024 * 1024,
              "invalid_input",
              "每次请求最多 2 MiB",
            );
            let envelope;
            try {
              envelope = JSON.parse(raw);
            } catch {
              demand(false, "invalid_input", "通信内容不是有效 JSON");
            }
            demand(
              envelope && typeof envelope === "object",
              "invalid_input",
              "通信内容必须为对象",
            );
            rpcId = textRpcId(envelope.rpcId);
            demand(
              envelope.type === "client-request" &&
                envelope.method === "mediaops.command",
              "invalid_input",
              "通信格式无效",
            );
            const payload = envelope.payload;
            return Response.json({
              type: "server-response",
              rpcId,
              result: {
                ok: true,
                value: service.execute(
                  { id: "deployment-owner", channel: "ui" },
                  payload.command,
                  payload.input,
                ),
              },
            });
          } catch (e) {
            return Response.json({
              type: "server-response",
              rpcId,
              result: {
                ok: false,
                error: {
                  code: e.code ?? "internal_error",
                  message: e.code ? e.message : "服务内部错误，请查看诊断记录",
                  details: {},
                },
              },
            });
          }
        },
      }),
    "media-ops: authenticated command route",
  );
  // No approve, confirm, send, publish, arbitrary path, or arbitrary HTTP tool.
  const contracts = {
    snapshot:
      "{projectId?:string,cursor?:integer}。不传 projectId 返回项目列表；传入后每页最多100位候选、每位最近20条证据及10条分析。用返回的 nextCursor 继续分页，summary 是全项目统计。",
    capabilities: "{}。返回逐平台能力验证状态，不执行平台请求。",
    createProject:
      "{operationId:string,name:string,productName:string,audience:string,sellingPoints:string,constraints?:string}。保存已由使用者提供的产品资料，资料不足时不要编造。",
    importCandidates:
      '{operationId:string,projectId:string,source:string,rows:Array<{platform:"douyin"|"xiaohongshu"|"bilibili",stableId:string,name:string,profileUrl:httpsURL,works?:Array<{externalId:string,title:string,url:httpsURL,observedAt:ISODate,excerpt?:string,views?:integer|null}>}>}。最多100位候选，每位20条作品；source 必须说明真实来源，不能编造取数结果。',
    submitAnalysis:
      "{operationId:string,projectId:string,candidateId:string,expectedVersion:integer,productVersion:integer,evidenceIds:string[],reason:string,limitations:string}。先读取 snapshot，再引用候选已提供的证据编号；未知受众、指标、报价不能成为事实。",
    saveDocument:
      '{operationId:string,projectId:string,kind:"invitation"|"script",productVersion:integer,title:string,body:string,candidateId?:string,sender?:string,documentId?:string,expectedVersion?:integer}。邀约必须明确收件候选与己方账号；当前无附件支持。保存是草稿，不产生批准或外部发送。',
    requestReview:
      "{operationId:string,projectId:string,documentId:string,expectedVersion:integer}。申请人员审核具体文稿版本，不产生批准。",
    updateProduct:
      "{operationId:string,projectId:string,expectedVersion:integer,productName:string,audience:string,sellingPoints:string,constraints?:string}。Agent 保存的产品版本为待确认；只有人员在工作台确认后才进入正式分析。",
  };
  for (const command of [
    "snapshot",
    "capabilities",
    "createProject",
    "importCandidates",
    "submitAnalysis",
    "saveDocument",
    "requestReview",
    "updateProduct",
  ]) {
    ctx.tools.register(
      defineTool({
        name: `media_ops_${command}`,
        description: `新媒体运营 ${command}。input 为 JSON 对象字符串：${contracts[command]} 只操作本部署所有者的项目。写命令须复用同一操作编号重试。`,
        parameters: { input: { type: "string", required: true } },
        output: {
          schema: { type: "string" },
          render: (_args, value) => [{ type: "text", text: value }],
        },
        async execute(args, exec) {
          exec.signal.throwIfAborted();
          // Single-owner internal deployment: tools act for its owner, with reduced commands.
          try {
            return JSON.stringify({
              ok: true,
              value: service.execute(
                { id: "deployment-owner", channel: "agent" },
                command,
                JSON.parse(args.input),
              ),
            });
          } catch (e) {
            return JSON.stringify({
              ok: false,
              error: {
                code: e.code ?? "invalid_input",
                message: e.code ? e.message : "输入无法解析",
              },
            });
          }
        },
      }),
    );
  }
}
function textRpcId(value) {
  demand(
    typeof value === "string" && value.length > 0 && value.length <= 200,
    "invalid_input",
    "缺少请求编号",
  );
  return value;
}
