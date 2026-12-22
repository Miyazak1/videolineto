# 候选去重、证据归并与离线匹配评测 1.0

日期2026-12-02。独立本地模块，无TikHub账号/外部模型依赖；未注册TikHub为当前事实，不沿用历史已有账号假设。不修改活动demo、生产数据库、宿主或发布包。

## 候选与证据契约

`src/discovery/candidates.mjs`的`mergeSearchHits`接收显式scope（projectId/runId/queryId）、sourceKind、asOf与规范化hits。sourceKind仅允许synthetic/public_cached/live_provider，是输入声明，不是本模块证明来源真实。各hit要求相同scope；混入其他项目、运行或需求一律拒绝。无平台稳定ID则拒绝，昵称和主页文本不能代替身份。

候选键为platform:creatorId；candidateId包含项目命名空间，同项目跨查询/运行稳定、不同项目不共用。相同名称不同ID、同一ID不同平台不自动合并；不同平台同人识别和不同ID别名解析均暂缓。真实连接器须把正确的sec_user_id/user_id/uid映射后才能调用，当前没有真实字段适配。

每条搜索证据保留：命中ID、平台/作者、主页URL、当时名称简介、观察时间；来源为用户/作品搜索、关键词、页游标/页标记、页内位置和平台URL；作品ID/链接/标题/发布时间（可未知）。每条hit的完整身份/来源摘要生成evidenceId；完全相同内容重复输入不新增证据，保留hitIds别名；不同关键词、分页或观察时点仍留独立证据。同hitId内容改变拒绝，不悄悄覆盖。

候选最新资料只取asOf以前最新观察时点；该时点的名称/简介不一致时标conflicting、当前字段null，历史证据仍保留。不会把不同来源片段拼成未经观察过的完整简介。来源优先级（主页详情相对搜索摘要）、字段级确认和冲突人工处理留后续接入；空资料变更也不擅自沿用旧字段。未来观察记录从本次结果排除，未来作品时间或伪装来源域名拒绝。

同平台同作品ID若归于多个作者，相关证据都保留并标workAttribution=conflicting；该作品不能支持内容匹配。同作品同一最新时点标题矛盾或发布时间冲突也不计为正向依据。多页重复同作品不能增加独立支持作品数。

## 规则匹配基线

`src/discovery/matching.mjs`的`rankCandidates`消费归并输出与版本化规则：groups为必须满足的主题维度，每维terms为可选字面词；另设excludedTerms、initialTitleLimit（默认10）、maxTitleLimit（默认30）、minimumSupportingWorks（默认2）。规则归一化并保存摘要，输出版本literal-match.1。

先读当前一致的名称＋简介。命中所有维度且无明确排除词时matched_profile；命中排除词则excluded_by_rule，不继续标题判断。资料不足/冲突时，读取独立作品标题；每条支持作品需在已有资料维度基础上补齐全部剩余维度，至少两条独立作品支持才matched_titles。前10条不足时才扩到最多30；超范围明确titleSampleIncomplete。未知发布时间标题排在已知时间后，不能称完整近期样本。未知/冲突标题不支持，不同作品分散各命中一维也不盲目拼成一次完整匹配。

输出逐维命中词、资料证据ID、每条标题及作品证据ID、样本阶段和支持作品数。不确定为insufficient_evidence，不强行分类。ASCII词做词边界检查（US不能命中campus）；中文字面包含匹配；大小写及兼容字符归一化。输入中的指令仅作文本，不执行。

规则分数仅用于稳定排序：资料全匹配100，标题支持80＋最多10分，不确定低分，排除0；同分按候选键排序，不用输入顺序破同分。这个分数不是置信度、粉丝画像、近期表现或商业转化分；未来接统计模块时需保留维度，不把此分数宣传为完整推荐。

已知边界：不能理解否定/反讽；未配置同义词会漏掉；一条相关标题不足以确认长期方向可能保留不确定。保留反例评测，不在本轮用合成标签调整规则后冒称泛化提升。后续语义模型需单独准入、白名单、版本和费用；本轮外部模型0调用。

## 离线评测契约

`src/discovery/quality.mjs`的`evaluateRanking`接每需求独立的排名、标签、K、split、sourceKind及annotatorKind。标签relevant=1/0/null；null或缺标签为未标注，不当不相关。排名不能重复，冲突/重复标签拒绝。正例可以包含搜索未返回的已知账号，用于相对标注集召回。

- Precision@K：仅返回至少K条且前K全已标注时有值；缺槽或未标注为null。precisionOnReturned/precisionOnJudged分别显示小列表/已标注集合精度，不能冒名Precision@20。
- relativeRecallOnJudgedPositives：前K命中的已知正例/本需求标签集全部已知正例；分母0则null，不是全平台召回。
- reciprocalRankAtK：前K标签完整时首个正例排名的倒数，无正例0；不完整null。
- diagnostics列已标注误推荐、漏掉的已知正例、返回未标注项，便于定位问题，不只报百分比。
- 默认K20、试用提议门槛0.8，须在评测前确定；只有非合成来源＋外部提供human标签＋holdout＋前K覆盖/标注完整才评此门槛。结果也只称满足所提供标签，platformAcceptance仍not_verified。

本模块不认证标注人员、外部来源或训练/验收集独立性。真实验收需组织独立人工标注、避免同查询/作者泄漏调参集，保留标注者、分歧处理和标注版本；不能改一下sourceKind/human字符串就宣称平台通过。没有真实标注，本轮只有合成开发算例。

## 工具与操作

零网络命令：`node scripts/evaluate-discovery.mjs --synthetic --out-dir <新目录>`，生成可复用合成dataset、evaluation.json及annotation-template.json。也可用`--dataset <json> --out-dir <新目录>`加载符合契约的离线来源；同一文件要求同项目/run/来源、queryId唯一，跨需求分别归并/评测，不混排名或标签。

annotation-template全部相关性为null，按候选键排列，不含规则分数/名次/预填标签，包含需求维度及完整证据供独立查看。人工完成后把judgments填入对应query，另明确annotatorKind和split；不自动改成human，不把合成来源洗成真实来源。每需求应单独记录判断标准，未知可留null，不强迫二分。

报告包含未推荐的不确定/排除诊断，但质量评测只使用matched_profile/matched_titles推荐列表。每次新输出目录，拒绝覆盖旧证据。脚本阻断TCP/fetch；不读凭据、不登录、不取数。输出包含业务查询和账号证据时仍是本机受控资料，不应直接公开。领域函数无项目数据库权限能力，未来由MediaService先按权限装载本项目资料，scope校验不能代替权限查询。

## 本轮验证及剩余项

新增13项边界/故障/端到端测试；与统计、探针、R0及服务测试合跑51/51。真实外部请求0、模型0、计费0，未安装新依赖。产物`E:\CodexData\build\videoline\discovery-candidates-20261202-01`。

三组模板化合成需求：英国本科、桌面收纳、居家健身。每组10条搜索命中归并8位作者，5位推荐；人工编写的合成真值给出Precision@5=0.8、已知正例相对召回4/6，但trialGate均not_eligible_source_or_split。这是解释已知失败的开发算例，非独立人工测试、非模型能力、非真实搜索效果或全平台覆盖。

每组故意保留一个否定句误推荐；一个同义词正例漏掉；一个仅单条标题的正例因证据不足未推荐。三个主题使用相同模板，不视为三个独立质量结论。

待接入：真实来源字段/ID解析、搜索关键词生成与自动分页、项目授权持久化、资料来源优先级、语义判别、性能数据融合、结果页、真实人工标注及试用。下一项可继续离线推进候选/统计结果统一视图契约和隔离预览；真实搜索仍待供应商账号及小额上限。
