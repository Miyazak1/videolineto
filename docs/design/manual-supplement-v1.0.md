# 离线人工补证预检与差异沙盒 1.0

2026-12-03。只处理本机人工录入声明，纯内存重算，不联网取证，不写业务库、不产生任务、确认或批准。独立于现有原生宿主及64125/50855演示。[分层规则](candidate-triage-v1.0.md)与[补证次序](evidence-priority-v1.0.md)保持不变。

## 使用流程

选择需求及候选→载入空白模板或读取本地JSON→填写观察/评估时间、完整标题及来源说明等→预检→查看补证前、按声明模拟补证后、减少/新增缺口、优先级、简介/采样/时点变化→修正或清除。没有保存或应用入口。

空白模板是未完成的资料，不可直接执行；需填写真实观察资料。内置“虚构演示”只演示状态变化，使用虚构作品ID、标题与简介，不能解释为真实作者内容或真实补证完成。不要尝试把演示URL当作可用平台链接。

文件在浏览器读取，最多128 KiB、每包最多30条观察。预检时仅发送到本机回环服务，不上传到平台或云模型。文件读取失败、超限或切换候选会清除旧录入/差异，避免把旧成功当成新资料。不要填凭据；JSON仅允许契约字段。

## 补证包 manual-supplement.1

顶层严格字段：version、dataKind（operator_supplied或demonstration）、scope（projectId/runId/queryId）、baselineDigest、candidateKey、asOf、observations、coverage。未知字段拒绝，不能夹带approved、身份或业务授权。

baselineDigest绑定原输入、规则与字段完整性记录。范围、候选和当前页面必须相符，旧快照编号不可复用。asOf必须是UTC，不能早于原快照或晚于服务器当前时点。

每条observation必须显式提供：

| 字段 | 校验/含义 |
| --- | --- |
| creatorId | 必须等于原候选稳定UID；不是昵称判断 |
| workId | BVID格式、包内唯一；已知属于别人的作品拒绝 |
| sourceUrl | 必须精确等于该BVID的https://www.bilibili.com/video/.../，不接收跟踪参数、凭据或相似域名 |
| title / titleComplete | 标题1—2000字符；完整性明确true/false/null，未知不补成完整 |
| publishedAt | UTC或null；不得晚于观察；既有非空发布时间不能在此静默改写 |
| observedAt | UTC、不晚于asOf；既有作品的新观察必须严格晚于已有观察 |
| profile | null，或name/bio/complete；空缺不视为重新观察过旧简介 |
| note | 1—300字符来源说明，不是人员批准 |

profile=null时新观察不沿用旧简介冒充新核实；当前简介会保留未知，可能新增缺口或降级，这是保守行为。若需保留完整简介，请提供实际重新核查的资料。多条同一时点相互矛盾的资料会进入冲突处理，不拼成完整资料。

coverage严格包含selection（curated/recent_chronological/unknown）、contiguous、最多30个唯一workIds，并在重算时绑定新证据摘要。外来作品、跳过已知更新作品、重复作品等不满足推荐条件。连续采样与完整性仍是录入者声明，沙盒不证明其平台真实性。

## 差异与数据边界

保留旧作品观察，新观察不重复增加独立作品数。补证包只指向一位原候选，不新增或合并账号。计算结果含原/新分层、缺口与计数、优先级、标题观察变化、简介变化、采样声明、评估时点及包摘要。预检通过不保证升级；新增矛盾、过期或缺失也可能降级。

评估时点变化可能使同需求其他候选增加过期缺口；结果会列出其分层/优先级/缺口变化，不把这些变化默默藏起，也不写回。另两个需求不参与本次重算。旧快照和所有历史演示数据保持原样。

即使按录入声明达到内容规则可推荐，shortlistConfirmed仍为false、platformAcceptance为not_verified、persisted和executionAllowed均false。operator_supplied不是human批准；demonstration结果明确为真实原资料与虚构补证混合。内部归并沿用原来源契约，不可把新声明统计为真实平台采集验收。

## 本机端点

新服务只监听127.0.0.1，固定公开原快照由文件摘要及逐条字段核对构建。GET/HEAD仅提供固定网页资源和公开候选目录；POST /preflight是唯一计算入口，要求同源Origin和application/json，限制128 KiB、请求超时；不提供apply/save/approve等端点。请求体、差异和笔记不写文件或日志；服务器仅保留页面资源/状态文件。浏览器会话内保留录入供修正，刷新或清除即丢弃。

预检结果绑定请求代次；编辑、切换或清除使旧响应失效。HTTP失败/JSON错误只展示错误并隐藏旧差异，保留原快照。重试仅重新计算本地纯函数，不重发外部业务提交。

启动方式：

```text
<Node24> scripts/start-supplement-preview.mjs --evaluation <冻结公开评测evaluation.json> --out-dir E:/CodexData/build/videoline/<全新目录>
```

这是JSON录入沙盒，尚无业务表单编辑、审核、受权写入、导入历史、结果保存/导出或真实平台核查。不得直接部署为多人业务系统。证据与边界见[本轮验收](../assessment/manual-supplement-2026-12-03.md)。
