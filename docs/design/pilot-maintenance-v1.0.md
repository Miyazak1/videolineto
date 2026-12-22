# 试用版受控维护入口 1.0

日期2026-12-02。适用已初始化的人工试用数据库：identity_meta=1、media_meta=1。此入口是受控源码工具，不在0.2.0-pilot.1安装包中，不是Harness页面/Agent工具，不会随插件启动或安装自动执行。原交付TGZ与宿主源码不变。

## 支持范围

- createMember：新增成员；已有成员拒绝，无隐式密码重置。
- setSpacePolicy：设置建项目权和以后新项目的权限模板；不改已有项目。
- setProjectActions：替换明确空间/成员/单项目的动作集合；空数组撤回全部该项目权限。
- setMemberEnabled：停用/重新启用成员，每次成功均递增epoch，旧会话不会复活。
- inspect：只读成员状态、空间模板摘要及可选的单项目权限版本。
- receipt：按原changeId读取历史维护记录，结果为历史事实，不表示权限现在仍然有效。

不支持密码重置、删除成员/业务历史、跨项目批量授权、Agent绑定、平台账号授权、组织管理UI或外部发送。人数、责任人、预算金额、现有工具清单保持待定。

## 运行方式

复用Node≥24.9和已安装pg8.16.3的绝对入口，不为换目录重装依赖。源码工作区为E:\videoline。所有配置引用必须是维护人员明确提供的绝对路径；不搜索凭据目录，不把口令放在命令行或聊天。

```text
<Node24> E:\videoline\scripts\maintain-pilot.mjs --mode <init|inspect|execute|receipt> --config-ref <受控配置绝对路径> --pg-module <已安装pg8.16.3的lib/index.js绝对路径>
```

工具输出JSON至标准输出，失败输出脱敏错误码、结果确定性和核查提示至标准错误。不打印连接配置/密码/数据库错误上下文。日志和维护回执也含成员与权限信息，应保存在受控位置。不要把工具运行在用户业务库上以“试一下”；先在隔离库完成演练。

## 一次性安装维护结构

先备份目标数据库和角色配置，确认运行版本；由维护人员使用管理员连接执行init。配置结构：

```json
{
  "adminDatabaseRef": "E:/MediaOpsConfig/admin-database.json",
  "maintenanceRole": "media_maintenance_operator",
  "maintenancePasswordRef": "E:/MediaOpsConfig/maintenance-password"
}
```

这些路径仅为格式示例，不能自动采用。数据库引用要求明确host/port/database/user/password；远程须验证TLS。维护角色口令文件为32—512字符。init在单事务中新建独立media_maintenance schema、meta和changes表、拒绝改写历史的触发器，以及新的非超级/非owner角色和必要授权。已有维护schema或同名角色均拒绝，不改写既有口令。不会迁移或更改media_core表结构，也不初始化旧SQLite。

运行维护使用新角色独立数据库引用，禁止使用数据库owner、超级用户、BYPASSRLS、CREATEDB或CREATEROLE。新角色可以管理成员状态/授权，但不能读取密码哈希、业务草稿/联系正文或会话token，不给业务角色任何新的维护权限。

安装如果中断或提交结果未知，应由管理员核对schema和角色存在情况；不能自动假定安装失败、删除后重建或盲重试。init没有业务changeId回执。

## 检查当前状态与版本

inspect配置：

```json
{
  "databaseRef": "E:/MediaOpsConfig/maintenance-database.json",
  "target": {
    "spaceId": "team-space",
    "subject": "operator-id",
    "projectId": "替换为实际项目UUID，不查项目时删掉此字段"
  }
}
```

读取返回member.epoch、policyDigest，以及可选project.revision/actions。inspect是提示性读数，不承诺冻结快照；写入时在锁内重新比较预期版本。不存在的成员/空间/项目拒绝，不自动猜测对象。

## 变更配置

execute配置含databaseRef和request；新增成员时另有memberPasswordRef。每次新意图生成新UUID changeId，保留原请求以应对响应丢失。operatorLabel只是人员填写的工作标签，真实数据库身份由current_user记录，不将标签解释为已认证/已复核的自然人身份。

以下为单项目权限替换示例；需替换全部占位值，并使用inspect实际返回的版本：

```json
{
  "databaseRef": "E:/MediaOpsConfig/maintenance-database.json",
  "request": {
    "changeId": "替换为新UUID",
    "operatorLabel": "填写维护人员工作标签",
    "reason": "填写变更单编号与原因，不含口令或业务正文",
    "operation": "setProjectActions",
    "target": {"spaceId": "team-space", "subject": "operator-id", "projectId": "替换为实际项目UUID"},
    "data": {"actions": ["project.read", "draft.read"], "expectedRevision": 1}
  }
}
```

其他操作字段如下（target不含projectId）：

| operation | data | 另需配置 |
|---|---|---|
| createMember | login、credentialVersion（新UUID） | memberPasswordRef明确口令文件；成员口令16—1024字符 |
| setSpacePolicy | canCreateProjects布尔值、projectActions数组、expectedPolicyDigest | 使用inspect实际摘要；建项目模板需project.read |
| setMemberEnabled | enabled布尔值、expectedEpoch整数 | 使用inspect当前epoch；启用也递增epoch |

所有非空项目动作集合必须含project.read；project.create仅由canCreateProjects控制。可用项目动作：project.read、draft.read、fact.edit、fact.confirm、candidate.import、analysis.write、candidate.confirm、draft.write、review.request、review.approve、contact.record、account.manage、config.edit。无通配符、跨项目批量或调用方自报批准字段。

新增成员时先建立身份，再独立设置建项目模板或既有项目权限。中间身份未授权是明确状态，不因尚未授权自动删除成员；分别核查两个维护编号。不能把“新增成功”当作已拥有项目访问权。

## 幂等、锁和审计

同changeId按规范化请求绑定；不同目标/动作/原因/版本使用同编号会拒绝。真正重复只回读原历史记录，不再次授予旧权限，也不重复提高epoch。动作数组顺序规范化。同编号并发由数据库事务锁串行，只有一条维护记录。

新增口令不写入请求摘要、回执或审计；credentialVersion标识原始凭据批次。重放不会检查或应用新口令，改变原引用文件内容也不会重置密码；需要重置密码是未实现的新能力，不可复用createMember完成。CLI重放新增仍需读取原明确口令引用；文件不可用时用receipt查结果，不随意换文件重做。

成员操作先取对应members行更新锁；项目权限再取对应project_policy_guards更新锁，更新media_grants及guard revision。空间模板按原策略摘要比较，成员启停按epoch比较，项目授权按全项目guard revision比较（其他成员授权也会推进该版本）。旧版本拒绝后重新inspect和确认新意图，不自动重试覆盖。

权限变更与维护审计在同一事务内；审计插入失败则业务变更回滚。成员停用等待已持成员共享锁的事务完成，提交后旧会话被拒绝；已经提交的业务操作不会回滚。项目撤权等待持guard共享锁的业务事务完成。记录包含数据库角色、人员标签、原因、目标、前后状态和数据库时间，不存密码或草稿正文。

media_maintenance历史拒绝UPDATE/DELETE，运行维护角色无这些权限，业务/身份角色无维护schema权限。但这不是数据库管理员防篡改系统：管理员可改DDL，持维护角色的人也能绕过源码直接修改其被授予的业务表，不能声称数据库强制保证所有维护均经审计。试用需限制维护引用与数据库访问、保存外部变更单；强制所有授权经存储过程或受控维护服务、分人身份及外部不可改日志属于后续加固。

## 未知结果与核查

命令失败/断开不等于未提交。receipt配置：

```json
{"databaseRef":"E:/MediaOpsConfig/maintenance-database.json","changeId":"原维护UUID"}
```

先查询原编号。找到回执则变更曾提交，但仍须inspect查看当前状态；后续可能已有撤权。查不到时不能仅据一次查询就判断原事务绝未提交；连接稳定、原请求不再执行后，按同编号原输入回读/幂等执行，不换编号自动重做。工具不会内部自动重试。

成员停用不删除历史、不处理外部已实际发送的事实；在途/unknown交接需人工转交核查。宿主、OS、平台账号和其他工具权限要分别撤销。

## 验证边界

后续补充：[维护恢复专项](../assessment/maintenance-recovery-2026-12-02.md)已验证固定合成快照与更换容器，按[恢复规程](pilot-maintenance-recovery-v1.0.md)处理原角色、会话和历史回执。它不扩展为正式部署、断电或旧快照之后权限事实的验收。

本入口只在新建合成PostgreSQL环境验证。它没有修改现有发布包、正式成员或实际数据库；没有增加Agent授权入口，也不代表Desktop、正式团队宿主隔离、生产备份恢复或人员试用验收已通过。具体检查和原始报告见本轮评估记录。
