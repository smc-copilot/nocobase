---
title: 'NocoBase Portal 专家授权与用户资源初始化'
subtitle: '工程级需求 PRD · Cursor 开发与验收契约'
template_version: '1.0'
prd_id: 'PORTAL-AGENT-INIT'
version: '1.2'
status: 'APPROVED_FOR_PLAN'
product: 'Enterprise App Portal'
repository: 'https://github.com/smc-copilot/nocobase'
branch: 'feat/portal-weknora-d1-baseline'
base_sha: 'ba27ffacc6e84ef0924021103adb004ca42502f7'
owner: 'Enterprise Portal 产品负责人'
reviewers: ['Portal 研发负责人', '平台运维负责人', '测试负责人']
created_at: '2026-12-15'
updated_at: '2026-12-15'
target_release: 'Portal Agent Grants · 用户资源初始化第一期'
change_type: ['BROWNFIELD_CHANGE', 'NEW_FEATURE', 'INTEGRATION', 'MIGRATION']
golden_consumer: '授权的隔离联调环境中运行本仓库 Portal，连接真实 Casdoor、Octop、NEW-API、WeKnora，使用两名测试员工'
related_docs:
  - '需求PRD工程模板.md'
  - 'Nodeskclaw_NEW-API_External_Integration_Standard_v1.0.md'
  - 'WeKnora_D1_Remediation_PRD_v1.0.md'
  - 'WeKnora_Resource_Management_PRD_v1.0.md'
supersedes: 'NocoBase-Portal-专家授权与用户资源初始化实施方案-v1.0.md（本需求的研发输入）'
---

# NocoBase Portal 专家授权与用户资源初始化

**工程需求 PRD v1.2**　｜　入口 `/main/settings/portal-agent-grants`　｜　面向产品、Cursor、开发与验收

> **交付场景**　员工在当前 Octop 已有账号和采购专家。管理员勾选销售专家，同时补齐当时可执行的员工模型 Key、WeKnora 账号和个人空间。空间 Key 在 Owner 确认前保持待授权。探测未打开时不把四类模型写成已验证。再次进入时，能分辨哪些已安装、哪些已验证，以及哪一步还缺授权。即便所有专家都已安装，仍可单独补齐资源。

| 快速定位    | 章节  | 要解决的问题                                      |
| ----------- | ----- | ------------------------------------------------- |
| 产品范围    | 1–6   | 哪些行为保持原样，哪些结果由本期负责              |
| 研发契约    | 7–10  | 状态、字段、页面、API、执行条件、异常结果         |
| 写入与恢复  | 11–19 | 谁可以改什么、重复提交、并发、回退和外部契约      |
| 验收        | 20–27 | 测试输入、精确判据、故障注入、证据与真实环境放行  |
| Cursor 使用 | 28–36 | 计划准入、改动文件、Todo 格式、评审顺序和完成定义 |

# 0. PRD 使用原则

## 0.1 交付边界

以本文件作为单份需求输入。第 10 章为规范性需求，第 7–9、11–19 章为它们直接引用的契约，第 20–27 章给出检验方法。冲突不得由后写入的文档静默覆盖。提交到人员、模型或空间的操作仅限明确选择的员工与目标应用。本文不授权在生产创建账号、签发密钥、执行计费请求或发布。

## 0.2 规范用语

`MUST` 是强制行为，`MUST NOT` 是禁止行为，均受对应 REQ 的验收约束。`SHOULD` 偏离需记录原因，`SHOULD NOT` 偏离需给出风险与依据，`MAY` 不影响本期放行。表格中的“必须、禁止、仅、不得”与相应强制词等效。所有测试结论初始均为未执行。

## 0.3 No-Inference Rule

若不能唯一确定事实源、默认值、选择语义、写入边界、冲突处理、摘要范围、失败结果或判据，输出 `SPEC_SEMANTIC_GAP`、章节号、冲突的两个解释及所缺决策，停止生成计划。已明确返回错误的部署缺项按第 17 章处理，不由 Cursor 代填账号、地址、额度或权限。真实环境缺失可以执行离线开发验证，真实验收保持 `BLOCKED`。

# 1. 文档元数据

YAML 头是唯一状态源。本版为 `APPROVED_FOR_PLAN`。批准生成计划，不批准改源码、执行迁移、签发凭据、连接生产或发布。正式切换规则见第 28 章。本文件不声明代码已实现或测试已通过。

| 基线项               | 冻结值                                                                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portal 快照          | [ba27ffacc6e8](https://github.com/smc-copilot/nocobase/tree/ba27ffacc6e84ef0924021103adb004ca42502f7)，完整 SHA 见头部                                                                                                                                |
| A · 应用根目录       | `packages/apps/app-enterprise-portal/`                                                                                                                                                                                                                |
| P · 服务端插件根目录 | `packages/plugins/app-plugin-enterprise-app-portal/`                                                                                                                                                                                                  |
| 版本演变             | v1.0 提出资源初始化方案。v1.1 固定单期范围、输入输出、存量行为、失败边界和验收证据。v1.2 写入第 3.5 节已确认决定，并修订与之冲突的契约和验收。涉及现场值的选择写为显式配置                                                                            |
| 范围差异             | 本期新增员工初始化，沿用 D1 现有保护。原资源管理 PRD 的全量组织共享、授权方案、资产批量迁移均不随本期实施                                                                                                                                             |
| 批准记录             | 2026-12-15，Enterprise Portal 产品负责人确认第 3.5 节并指示将 `status` 改为 `APPROVED_FOR_PLAN`。版本 1.2。基线 SHA `ba27ffacc6e84ef0924021103adb004ca42502f7`。决定摘要即第 3.5 节。生成计划前仍执行第 28 章的语义与基线检查。本次批准不授权生产写入 |

# 2. 一句话目标

让 Portal 管理员在员工已获得当前应用授权时，通过专家授权页完成本次所选的 Octop 开户或增装，并初始化或单独补齐 WeKnora 账号、个人空间和当时可执行的模型配置。空间 Key 可以停在待 Owner。补资源不要求已有 Octop 账号。已有默认专家、他人资源、人工配置和已完成步骤不受重复操作影响。

# 3. 背景与问题定义

## 3.1 Current State

| 基线事实                                                                                                        | 源码定位，路径相对 A 或 P                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 授权页按员工查询 Octop 状态，另一个用户页复用同一安装弹窗                                                       | A `client/pages/settings/portal-agent-grants.tsx` 中 `selectEmployee`、`handleGrantCompleted`，`portal-agent-users.tsx` 和 `portal-agent-grant-install-dialog.tsx` |
| 授权员工由 Casdoor 用户与 Octop 用户、专家实时拼接，模糊匹配可能出现 `accountExists=true` 且 `octopUserId=null` | P `server/services/agent-grants-read.ts` 的 `listAuthorizedEmployeesForApp`。现有 `casdoor-application-grants.ts` 最多枚举 20 页、每页 100 人                      |
| `owner/name` 是原接口接受的人员定位符。管理客户端缺原始 ID 时也会用该值回填                                     | P `server/routes/schemas.ts` 中 `AgentGrantCreateInput`、`server/services/casdoor-management-client.ts` 中 `parseUser`                                             |
| 既有 `createGrant` 复核 Casdoor 授权，再按实例管理凭据调用 Octop。老用户至少选一个模板且不可改默认专家          | P `server/services/agent-grants.ts` 的 `createGrant`、`createUserAndInstall`、`installForExistingUser`                                                             |
| 原操作表和模板明细表记录历史。D1 提供 WeKnora 实例、能力检查、地址限制、登录、冻结与写入许可                    | P `server/services/agent-grant-operations.ts`、`server/services/weknora/`。A `server/config/jobs.ts` 使用单进程本地持久化任务配置                                  |

## 3.2 Problem

1. 仅有授权、尚无安装记录的员工无法从操作历史恢复出完整的当前授权集合。直接授权被撤回时还可能保留继承授权。
2. 老用户没有缺失模板时，现有提交路径不能完成单独的 Key 或知识库补齐。
3. 用户存在、主空间存在、可写模型、可签发空间 Key 是四个独立事实。当前没有贯穿各系统的可核验结果。
4. 模型名称可见不能证明图片可用、向量维度正确或重排响应可解析。重复开通也可能把一个人的调用费用记到另一个人。

## 3.3 Impact

业务需能区分“专家安装成功”和“员工资源全部就绪”。研发需保护原路由和另一个用户页。安全需约束写入人、目标人和凭据去向。运维需在超时后定位已产生的远端对象。Cursor 需有明确的行为分支与反向用例，不能用单个 `initialized=true` 覆盖这些差异。

## 3.4 已确认的现场配置与产品决策

**现场依据**　2026-12-15 用户提供的 WeKnora「系统设置 → 注册与访问」截图及文字确认。截图证明的是设置页当前显示值。部署实际运行效果由真实联调用例核验。

| 配置或决策                                   | 本期采用的确定行为                                                                                                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 注册默认空间策略为“自动创建个人空间”         | 固定使用 `create_personal`。新员工开通 WeKnora 时，由原生服务创建个人空间并将该员工设为 Owner。Portal 显式创建空间的请求数必须为 0                                                        |
| 截图显示仅限邀请注册、未启用用户自助创建空间 | 不走公开注册、不模拟员工自助建空间、不修改注册方式。使用服务端已获授权的系统管理开户接口                                                                                                  |
| 使用原个人空间                               | 新老员工均只使用经回读验证的原个人空间。不得为了签发 Key 另建托管空间、改主空间或增加管理员成员                                                                                           |
| 缺少空间 Owner 权限                          | 单独把空间 Key 标记为“待 Owner 授权”，在 `ownerRef` 被回读确认为该个人空间 Owner 之前只允许重新核验。账号和已完成步骤保留。模型只在第 8.1 节可执行时继续。没有 Owner 资格时不声称全部成功 |
| 文档审批                                     | 本版 `status` 为 `APPROVED_FOR_PLAN`。批准记录见第 1 章。再次修改需求、默认值、验收范围或基线语义后须回到 `REVIEW`                                                                        |

**源码核对**　WeKnora v0.9.0 的[系统管理开户处理器](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/handler/system.go#L1765)读取默认空间策略，[AdminCreateUser](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/application/service/user.go#L835)将策略交给注册服务。注册服务在 [create_personal 分支](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/application/service/user.go#L169)建空间，并[为新员工建立 Owner 关系](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/application/service/user.go#L216)。系统管理员的登录身份不因此成为该空间的 Owner。

## 3.5 本期产品决定

以下决定于 2026-12-15 确认，后文契约和验收已按这些决定修订。若本节与后文出现两种解释，输出 `SPEC_SEMANTIC_GAP`，不由实现者选择；修改任一处前先把 `status` 改回 `REVIEW`。

| 决定           | 确定行为                                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 一次提交       | 可以完成所选专家、WeKnora 账号和个人空间核验。空间 Key 在 Owner 回读确认前保持 `WAIT_OWNER`，任务可以为 `PARTIAL`                                                                                                                                                                                                                                             |
| 补资源与 Octop | 互不阻断。没有 Octop 账号也可以补资源，并且不发 Octop 写请求。Octop 失败或结果未知只停止后续 Octop 写入，不自动重放                                                                                                                                                                                                                                           |
| 员工资格       | 只看当前应用授权。WeKnora 实例来自该应用 binding。没有 binding 就拒绝 WeKnora 写入。撤权只冻结该来源的本地投影，不删除远端对象，也不吊销员工模型 Key                                                                                                                                                                                                          |
| 身份           | 主键是管理接口 `id`，必须非空且不等于 `owner/name`。不要求先登录，也不要求已有 personId。WeKnora 用户名只取 `employeeNo`，否则取 `properties.employeeNo`，保留大小写。邮箱只取管理接口非空 `email`，去空白后转小写。缺工号、缺邮箱、工号重复，或已绑定用户名与当前工号不一致，都阻断开户。绑定后工号或邮箱变化不改远端用户名。Octop 用户名仍用 Casdoor `name` |
| 模型 Key       | 挂在同一个 NEW-API 签发账号上。只有模型步骤可执行时才在同一次运行签发或复用。同名但无创建证据的 Key 为 `TOKEN_CONFLICT`。`tokenPolicy` 必须给出分组、正整数有效天数，以及盖住四个用途名的模型清单。允许显式 `unlimited=true` 且 `quota=0`。探测关闭且没有可复用证据时不新发 Key                                                                               |
| 模型与空间 Key | 配置名相同且图文验证通过时，chat 和 vision 共用一条 KnowledgeQA。配置名不同则建两条。空间 Key 本期只执行 `dedicated`：空知识库列表表示检索该个人空间全部知识库                                                                                                                                                                                                |
| 范围           | 不做 24 小时全量授权调度。真实验收只在隔离联调、两名测试员工上做，并且必须显式打开 `allowModelProbe`。不授权生产开户、签发、计费或发布                                                                                                                                                                                                                        |

# 4. Scope

## 4.1 In Scope

| 编号      | 交付范围                          | 需求        |
| --------- | --------------------------------- | ----------- |
| SCOPE-001 | 增量建表与旧入口兼容              | REQ-MIG-001 |
| SCOPE-002 | 授权用户台账与单人核验            | REQ-SYN-001 |
| SCOPE-003 | 环境变量与实例解析                | REQ-CFG-001 |
| SCOPE-004 | 操作者、员工和服务身份分离        | REQ-SEC-001 |
| SCOPE-005 | 预检、提交和结果查询              | REQ-API-001 |
| SCOPE-006 | 授权页的两种操作模式              | REQ-UI-001  |
| SCOPE-007 | 复用 Octop 开户和增装             | REQ-OCT-001 |
| SCOPE-008 | NEW-API 员工 Key 的首次签发与复用 | REQ-KEY-001 |
| SCOPE-009 | 员工目录与四个用途解析            | REQ-CAT-001 |
| SCOPE-010 | WeKnora 账号创建与原有身份绑定    | REQ-USR-001 |
| SCOPE-011 | 保留员工个人空间                  | REQ-WKS-001 |
| SCOPE-012 | 空间 API Key 与连接准备           | REQ-WKY-001 |
| SCOPE-013 | WeKnora 四用途模型写入与实测      | REQ-MDL-001 |
| SCOPE-014 | 工作空间默认模型合并与回读        | REQ-DEF-001 |
| SCOPE-015 | 串行化、未知结果与恢复            | REQ-TXN-001 |
| SCOPE-016 | 证据、回归与发布闸门              | REQ-EVD-001 |

## 4.2 Out of Scope

| 编号         | 本期禁止增加的行为                                                                                     | 对应约束                              |
| ------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| NON-GOAL-001 | 修改 NocoBase 核心、Identity Hub、Casdoor 授权算法、Octop、WeKnora 或 NEW-API 产品源码，创建独立微服务 | REQ-MIG-001、REQ-SEC-001              |
| NON-GOAL-002 | 替员工开设 NEW-API 登录账号或独立余额、要求登录 Nodeskclaw、从其他应用按同名认领密钥                   | REQ-KEY-001                           |
| NON-GOAL-003 | 静默提升 Owner、借管理员个人空间替代员工空间、给多人共享空间配置个人 Key                               | REQ-WKS-001、REQ-WKY-001              |
| NON-GOAL-004 | 新建业务知识库、导入文档、重建索引、发布 MCP 端点、写入 Octop MCP 或改变专家模板                       | REQ-MDL-001、REQ-WKY-001、REQ-OCT-001 |
| NON-GOAL-005 | 全员批量签发、自动销号、批量轮换、修改历史迁移、安装系统软件、修改生产配置或自动发布                   | REQ-SYN-001、REQ-TXN-001、REQ-MIG-001 |

## 4.3 Architecture Boundary

| 域          | Owner                | 输入                     | 输出                       | 不负责                  |
| ----------- | -------------------- | ------------------------ | -------------------------- | ----------------------- |
| 需求与规则  | Portal 产品负责人    | 本期场景                 | 本 PRD 的审批版本          | 实环境密码和令牌        |
| Spec 与接口 | P 的类型、路由和服务 | 第 7–19 章               | 校验器、状态、适配器、迁移 | 推断员工的授权          |
| Plan        | Cursor               | 达标 PRD、固定源码       | 第 29 章 Todo              | 新增业务选项、承诺上线  |
| 交互        | A 的设置页           | 操作者的选择、服务端摘要 | 预检、确认、进度与重试     | 接收员工 Key 或管理密钥 |
| Execution   | P 的服务与数据库     | 已授权执行意图           | 外部受管对象和本地映射     | 修改外部原生权限模型    |
| Governance  | 测试与发布负责人     | 脱敏执行证据             | Gate 结论和差异清单        | 将离线测试替代真实验收  |

# 5. Terminology / Domain Model

| 术语                            | 唯一含义                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| 操作者 / 员工                   | `actorId` 来自当前 Portal 会话。`memberId` 代表接受资源的员工，两者不相互推导              |
| 授权关系                        | 一名员工对一个具体应用的最后核验结果。写入仍以当次有效授权为准                             |
| 新用户 / 老用户                 | 只按当前 Octop 实例是否存在唯一、启用、归属明确的账号划分。其他系统各自判定                |
| 员工模型 Key                    | Portal 受管的 NEW-API 调用凭据，每个员工和网关一条当前有效绑定                             |
| 主空间 / 目标空间               | `homeTenantId` 为原生账号返回值，`targetTenantId` 为本次已验证的专属工作空间。两者用途分开 |
| 空间 Key / MCP Token            | 前者用于 WeKnora REST 能力，后者由内置 MCP 端点独立签发。本期只保存前者的受保护引用        |
| 模型用途                        | `chat / vision / embedding / rerank` 四种工作空间默认用途。远端模型记录可被会话和视觉共用  |
| 已受管 / 已观测                 | 已受管有创建证据、绑定及最近写入快照。已观测仅说明外部可见                                 |
| 配置完成 / 验证完成             | 前者要求四个默认模型 ID 已回读匹配。后者另要求四个用途的对应真实验证有效                   |
| 补齐 / 重试 / 对账              | 补齐重新计算当前缺口。重试在原任务范围内重做已知未完成项。对账只读远端并更新本地证据       |
| Implemented / Verified          | 前者指代码已提交或已形成差异，后者要求验收记录符合第 24 章                                 |
| PASS / FAIL / BLOCKED / SKIPPED | 分别表示证据满足判据、已执行且不满足、前提或可信证据缺失、明确未运行。无记录按 BLOCKED 计  |

# 6. System Context

## 6.1 Context Diagram

```mermaid
flowchart TD
  U["专家授权页"] --> P["Portal 鉴权、预检和任务"]
  P --> C["Casdoor 核验员工和应用"]
  P <--> D["Portal 授权、绑定和步骤表"]
  P --> O["Octop 原开户与安装服务"]
  P --> N["NEW-API 签发和员工目录"]
  P --> W["WeKnora 账号及空间核验"]
  W --> K["Owner 签发空间 Key"]
  W --> M["空间 Admin 配置模型"]
  N --> M
  K --> R["分项回读与证据"]
  M --> R
  O --> R
  R --> D
```

## 6.2 System Boundary

Portal 服务端是唯一编排入口。授权页提交的是员工定位与安装意图。浏览器字段、远端名称、上次权限快照及历史操作状态均不能授权写入。目标部署、地址和凭据引用由服务端配置解析。Casdoor 判定员工应用资格，Portal 权限决定操作范围，各外部产品分别判断服务主体可执行的原生操作。

## 6.3 页面行为与操作顺序

| 场景     | 操作与默认选择                                                                               | 成功与部分成功时的表现                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 首次打开 | 选择应用后合并原列表和本地资源摘要。按钮“同步授权”只触发台账同步                             | 展示姓名、授权来源、Octop 状态、现有专家、模型 Key、目标空间、模型已配置和已验证计数、空间 Key、核验时间                                         |
| 新员工   | 原创建弹窗增加“同步初始化用户资源”。功能已启用且具备初始化权限时默认勾选，可取消             | 原开户参数、模板和默认专家规则保留。预检展示会创建的资源、可能产生的测试费用和阻断项                                                             |
| 老员工   | 原“安装专家”对已装模板置灰，不提供默认专家写入                                               | 显示本次新增数量、复用项。初始无新模板时禁用安装提交，保留独立补齐按钮                                                                           |
| 只补资源 | 独立按钮“初始化 / 补齐资源”，无需勾选模板。已授权但没有 Octop 账号时仍可使用，按钮不因此禁用 | 不发 Octop 写请求，并显示“未绑定 Octop”。WeKnora 账号、空间核验和空间 Key 不依赖员工模型 Key。只有模型步骤可执行时，同一次运行才签发或复用该 Key |
| 结果抽屉 | 逐步显示对象、动作、状态、时间、错误码及下一步。仅失败且可恢复时可重试                       | `UNKNOWN` 只允许先核验。切换员工后丢弃上一请求的迟到结果。每 2 秒读取本地任务，终态或抽屉关闭时停止                                              |
| 功能关闭 | 不显示新增写按钮。保留授权和历史结果读取                                                     | 原用户页、专家页原提交、原查询和原撤销语义不变                                                                                                   |

预检中每项只会出现 `CREATE / REUSE / UPDATE / SKIP / BLOCK` 中的一种。整体身份或权限拒绝不可提交。局部前提缺失时明确列出可执行项和阻塞项，按钮为“执行可用项”，不得显示全部成功。预检与执行之间发生员工、权限、配置或目标资源改变时刷新预检。

# 7. Authoritative State / Source of Truth

| ID 与状态                                            | 分类               | 权威范围                              | Writer                   | Reader         | 自动覆盖规则                   |
| ---------------------------------------------------- | ------------------ | ------------------------------------- | ------------------------ | -------------- | ------------------------------ |
| S1 目标配置、四用途、实例映射、额度与范围            | DESIRED_STATE      | 已生效的服务端配置版本                | 部署管理员               | 预检与执行服务 | 否。任务固定版本               |
| S2 员工及应用资格                                    | OBSERVED_STATE     | Casdoor 此次账号状态和逐应用有效授权  | Casdoor                  | 授权服务       | 只更新本地投影，禁止据此改授权 |
| S3 Octop 账号、专家、默认项                          | OBSERVED_STATE     | 指定实例按原服务回读                  | Octop                    | 原专家服务     | 仅原服务写指定目标             |
| S4 Token 归属、分组及员工可见模型                    | OBSERVED_STATE     | 指定 NEW-API 实例及员工目录           | 网关                     | 后端适配器     | 只刷新已证明归属的本地快照     |
| S5 账号、空间、成员、角色、模型、默认项和 Key 元数据 | OBSERVED_STATE     | 指定 WeKnora 部署及空间的原生回读     | WeKnora                  | D1 扩展服务    | 仅写第 12 章授权字段           |
| S6 人员映射、授权投影、预检计划                      | RESOLVED_STATE     | 本地持久 ID、配置版本与当次已核验结果 | 身份服务、预检服务       | UI 与执行器    | 已绑 ID 不随同名对象变化       |
| S7 受管对象归属、密文、版本、最后应用值              | LAST_APPLIED_STATE | 本地提交的受管范围及密文版本          | 绑定服务、SecretsService | 专用执行器     | 核验并进行版本比较后更新       |
| S8 任务、步骤、租约、原安装操作 ID                   | RUNTIME_STATE      | Portal 业务数据库                     | 执行器                   | 恢复器、页面   | 仅持有当前租约的工作者         |
| S9 审计、快照、用例报告、发布结果                    | EVIDENCE_STATE     | 一次运行的不可变结果                  | 审计与验收程序           | 评审人         | 追加记录，重跑保留旧记录       |

优先级固定为当次拒绝或身份冲突 → 结果未知的写入冻结 → 经确认的远端当前值 → 本地受管快照 → 期望值。远端不可读只表示未知。禁止把超时当对象不存在，把本地历史授权当最新许可，或把密文字段存在当作调用成功。

# 8. State Machine

## 8.1 执行顺序与分支

1. `AUTH → PLAN → CLAIM`。复核操作员、员工和当前应用授权，并保存授权关系。WeKnora 实例只取该应用 binding 的 `weknoraInstanceId`。没有 binding 时只阻断 WeKnora 写入。不另查一份 WeKnora 应用授权。
2. `OCTOP` 只在组合模式调用原服务。开户失败或归属未知时只停止后续 Octop 写入，不自动重放，也不停止 WeKnora 账号、空间核验和空间 Key。已确认账号而个别模板失败时保留逐模板结果，并继续独立资源分支。
3. `KEY → CATALOG` 只在至少一个模型步骤可执行时进入。可执行指 `allowModelProbe=true`、人员已核验、工号和邮箱齐全、个人空间已确认、服务主体具备该空间 Admin 或 Owner，且 `tokenPolicy` 完整。否则模型步骤记对应阻断码，不新发 Key。WeKnora 账号、空间核验和空间 Key 不依赖员工模型 Key。
4. `WK_USER → WK_SPACE`，其后依次评估 `WK_KEY`、`MODEL_CHAT`、`MODEL_VISION`、`MODEL_EMBEDDING`、`MODEL_RERANK`。空间 Key 不依赖模型，模型写入也不依赖空间 Key。模型写入必须具备员工 Key、可用目录和已确认的专属空间。
5. `DEFAULTS → VERIFY → FINISH`。只合并已验证的用途，回读后写入各自状态。一个步骤失败时只阻断其依赖项。触发全局撤权、未知写入或租约失效时停止发送新写请求。

## 8.2 合法转移与恢复

| 对象及存储      | 事件与前置条件                  | 合法转移                                                                      | 失败与恢复                                                                                                  |
| --------------- | ------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 授权关系 G      | 完整同步或单人权威核验          | UNVERIFIED → ACTIVE / REVOKED，重新授予后可恢复 ACTIVE                        | 不完整同步保留上次结论，标记 stale。新写重新核权                                                            |
| 预检及任务 R    | 生成计划、有效期内提交、执行    | PLANNED → QUEUED → RUNNING → SUCCEEDED / PARTIAL / FAILED / BLOCKED / UNKNOWN | PLANNED 超时转 EXPIRED。对账或重试以 parentRunId 关联新记录，原始结果不改                                   |
| 单步 T          | 已抢占资源，准备远端操作        | PENDING → SUBMITTED → APPLIED → VERIFIED。只读复用由 PENDING → VERIFIED       | PENDING 可转 BLOCKED / SKIPPED。明确拒绝转 FAILED。已提交且结果不确定转 UNKNOWN，只允许对账                 |
| 资源 K、U、S、B | 确认未绑定且具备创建权限        | RESERVED → BOUND → VERIFIED。已存在并证明归属时直接 BOUND                     | 不可辨认转 CONFLICT，远端被改转 DRIFTED，停用转 DISABLED，秘密丢失转 LOST，未知结果转 UNKNOWN。恢复需新证据 |
| 模型用途        | 目录、能力、模型 ID、默认值回读 | MISSING → VISIBLE → CONFIGURED → VERIFIED                                     | 新版本或证据过期转 STALE。失败保留旧值，按用途补齐                                                          |
| 资源锁          | 事务性获取、续租、完成          | FREE → HELD → RELEASED。过期后新持有者 fence 递增                             | 已提交写入未结清时仅能接管核验。旧持有者不可再提交                                                          |

未列转移返回 `STATE_TRANSITION_DENIED`，不改变业务行。只有本次模式明确排除的步骤可以记为 SKIPPED，并从本次业务分母剔除。验收 Gate 中的 SKIPPED 一律不算通过。

## 8.3 聚合规则

范围为本次预检固定的必需步骤，包括每个选中模板和四个模型用途。`REUSE` 必须有核验证据。按下列首个命中条件判定已结束任务。

| 顺序 | 条件                                                     | 结果      |
| ---- | -------------------------------------------------------- | --------- |
| 1    | 有未查明的已提交写入                                     | UNKNOWN   |
| 2    | 所有范围内步骤均 VERIFIED，分母大于零                    | SUCCEEDED |
| 3    | 业务步骤有至少一个 VERIFIED 或 APPLIED，同时存在未完成项 | PARTIAL   |
| 4    | 无已完成业务步骤，存在确定失败                           | FAILED    |
| 5    | 剩余均为前提受阻                                         | BLOCKED   |

AUTH、PLAN、CLAIM 和审计不计为成功业务步骤。MCP 连接不在分母。资源状态按已确认事实独立展示，即使新一次任务失败也不抹去既有成功项。未知写入优先于局部成功状态。

# 9. Data / Schema Contract

## 9.1 Schema Rule

以下逻辑 Schema ID 均为 `portal.agentInit.<代号>@1`。每张表或入参都是闭合结构，`additionalProperties=false`。外部响应仅投影列出的字段，丢弃与任务无关的响应数据。默认项写在 `=` 后，`?` 代表可缺失且默认 null，其他字段无隐含默认。新版本新增可选字段先升级读取端，破坏性变化提升主版本并单独迁移。数据库沿用插件迁移工具，不依赖特定数据库的部分唯一索引。

## 9.2 Field Semantic Table

下表为 Portal 的八个逻辑集合。共享列为 `id:UUID`、`createdAt/updatedAt:UTC` 和 `rev:int=1`。内部 ID 为 UUIDv4，外部数字 ID 使用无损十进制字符串。每行中的字段为该对象的业务字段集合，精确状态枚举见第 8 章。

| 代号与物理集合                              | 字段、类型、必填性与默认                                                                                                                                                                   | Authority 与约束                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M `enterprisePortalMembers`                 | issuer, org, locator 为字符串，subjectId?, personId?, employeeNo?, email?, displayName? 为字符串，identity=UNVERIFIED，可取 VERIFIED / CONFLICT                                            | S2/S6。稳定身份键是管理接口 `id`。该值为空或等于 `owner/name` 时保持未核验，不可签发，也不可建 WeKnora 用户。personId 不是前置条件                                           |
| G `enterprisePortalMemberGrants`            | memberId, appCode, casdoorAppKey，access=UNVERIFIED，sources:string[]=[], stale=true，checkedAt?, batchId?, octopUserId?, grantOperationId?                                                | S2/S3/S6。唯一 (memberId,appCode)。禁止同应用非空 octopUserId 绑多人                                                                                                         |
| K `enterprisePortalMemberModelKeys`         | memberId, gatewayId, issuanceId, tokenName, group?, externalTokenId?, sealed?, keyVersion:int=1, state=RESERVED, catalog:string[]=[], checkedAt?, roleMap?                                 | S4/S7。唯一 (memberId,gatewayId) 与非空 (gatewayId,externalTokenId)。group 无默认值，BOUND 时必须等于本次 tokenPolicy.group。员工只保留一条当前绑定                          |
| U `enterprisePortalWeKnoraUserBindings`     | instanceId, memberId, locator, emailAtBind, weknoraUserId?, homeTenantId?, state=RESERVED, verifiedAt?                                                                                     | S5/S7。唯一 (instanceId,memberId)，已绑定的 locator 与 weknoraUserId 在本实例分别唯一                                                                                        |
| S `enterprisePortalWeKnoraSpaceBindings`    | instanceId, userBindingId, targetTenantId?, mode=personal, ownerIds:string[]=[], employeeRole?, state=RESERVED, verifiedAt?                                                                | S5/S7。每 U 一条目标映射，非空 (instanceId,targetTenantId) 唯一，禁止多人指向同一目标                                                                                        |
| B `enterprisePortalWeKnoraResourceBindings` | spaceId, slot, type, remoteId?, purposes:string[]=[], managedFields:string[]=[], lastApplied?, observedHash?, sealed?, keyVersion?, scope?, state=RESERVED, verifiedAt?                    | S5/S7。唯一 (spaceId,slot)。type 取 tenantKey / model / defaults。slot 取 tenantKey / chat / vision / embedding / rerank / defaults。共用模型只存 chat 行，purposes 含两用途 |
| R `enterprisePortalMemberInitRuns`          | kind, actorId, appCode, memberId?, parentRunId?, planId?, plan?, planHash?, expiresAt?, idemKey?, requestHash?, configRevision, operationId?, status, errorCode?, leaseUntil?, fence:int=0 | S8。kind 取 preview / apply / retry / reconcile / sync。sync 可无 memberId。唯一 (actorId,appCode,idemKey) 与已消费计划 ID。敏感字段不进 plan                                |
| T `enterprisePortalMemberInitSteps`         | runId, stepKey, resourceKey, attempt:int=1, state=PENDING, beforeHash?, afterHash?, remoteId?, submittedAt?, verifiedAt?, errorCode?, result?, retryable=false                             | S8/S9。唯一 (runId,stepKey,resourceKey,attempt)。保存整个生命周期，禁止覆盖前次尝试                                                                                          |

M、G、K、U、S、B 的互斥写入采用当前占位行上的 `leaseOwner?:UUID, leaseUntil?:UTC, fence:int=0`。唯一冲突后读现有绑定，不对远端补发。`sealed` 为 NocoBase 秘密服务产生的不透明密文，`secretRef` 由集合、绑定 ID 和版本计算，只在进程内使用。API 响应、Evidence 及审计不含这两者。`scope` 为 `{capabilities:string[],knowledgeBaseIds:string[],expiresAt:UTC}`。`roleMap` 为四个固定用途各自的 `{name:string,state,modelId?,dimension?:int,verifiedAt?,errorCode?}`。`lastApplied` 只存第 13 章定义的非敏感业务投影。`result` 使用下文的 StepView。

## 9.3 环境与部署策略

下列为 App 的 `.env.example` 增量。真实密码、令牌只在运行环境注入。沿用现有环境加载优先级和 D1 地址保护。空值不作为可用凭据。

```dotenv
WEKNORA_API_HOST=
WEKNORA_API_USERNAME=
WEKNORA_API_PASSWORD=

NEW_API_BASE_URL=http://192.168.102.247:3900
NEW_API_MODEL_BASE_URL=http://192.168.102.247:3900/v1
NEW_API_ACCESS_TOKEN=
NEW_API_USER_ID=1
NEW_API_MODEL_CHAT=deepseek-flash
NEW_API_MODEL_VISION=deepseek-flash
NEW_API_MODEL_EMBEDDING=qwen3-vl-embedding
NEW_API_MODEL_RERANK=qwen3.7-text-rerank
```

| 字段                              | 类型、来源、必填及默认                     | 语义                                                                                                                                            |
| --------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| WEKNORA_API_HOST                  | URL，环境变量，WeKnora 分支必填，无默认    | D1 规范化后必须与绑定实例一致，保留反向代理前缀，管理路径只加一次 `/api/v1`                                                                     |
| WEKNORA_API_USERNAME / PASSWORD   | 登录邮箱 / 秘密，两者必填，无默认          | 注册 D1 `systemAdminCredentialRefs` 项 `{name:"portal-default",emailEnv:"WEKNORA_API_USERNAME",passwordEnv:"WEKNORA_API_PASSWORD"}`。只读取引用 |
| NEW_API_BASE_URL / MODEL_BASE_URL | 绝对地址，两者必填，无运行时默认           | 前者为管理根地址，后者为同部署的 `/v1` 模型面，模型调用不带管理身份                                                                             |
| NEW_API_ACCESS_TOKEN / USER_ID    | 秘密 / 正整数字符串，管理调用必填          | 账号 ID 必须匹配签发主体。示例 1 不能作员工 ID                                                                                                  |
| NEW_API_MODEL_*                   | 四个非空字符串，各用途独立必填，示例值如上 | 精确匹配员工模型目录，大小写敏感，不自动替换为首个可用模型                                                                                      |

A 中新增 `memberInitialization` 服务端配置段，保留现有 11 个环境变量名称。以下策略是本版明确选择的实现默认，不能由浏览器覆盖。它们不是新增环境变量。

| 字段                       | 类型与默认                                        | 约束                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| enabled / bindings         | bool=false / 按 octopAppCode 索引的对象={}        | 每项为 `{gatewayId,weknoraInstanceId,revision}`，三个非空字符串。为空时旧功能可用，新写入拒绝                                                                                                                                                                                                                                                                                     |
| tokenPolicy                | 对象，默认 null                                   | `{group:string,unlimited:boolean,quota:int,ttlDays:int,allowedModels:string[]}`。group 必须出现在签发账号当前分组列表中，不默认写成 default。有限额度须 quota>0，无限额度须显式 unlimited=true 且 quota=0。ttlDays 只能是正整数。allowedModels 必须非空，并且包含四个用途环境值的每一个，可以更多。无策略、缺分组、非正整数有效期或模型清单未盖住四个用途时禁止新发。已绑定可复核 |
| spaceMode / ownerRef       | 固定 personal / 已登记的 D1 操作者别名或 null     | 无别名时仅使用已授权管理主体的实际角色。不能自行提权                                                                                                                                                                                                                                                                                                                              |
| keyPolicy                  | 对象，默认 null                                   | 本期可执行值只有 `{coverage:"dedicated",knowledgeBaseIds:[],ttlDays:int}`。天数必须为正。空知识库列表表示检索该个人空间的全部知识库，并且 full_access=false、capabilities 只有 retrieve。selected 或未设策略都返回 KEY_SCOPE_REQUIRED，不签发                                                                                                                                     |
| allowModelProbe / revision | bool=false / 每次策略或密钥变更时递增的非空字符串 | 启用后在提交页明确展示会触发真实模型调用。禁用时仅复用已有同版本核验证据。变更后重新预检                                                                                                                                                                                                                                                                                          |

## 9.4 Portal 路由与数据合同

前缀 `/api/enterpriseAppPortal/agentGrants`。下表使用 `X=/applications/:appCode`、`Y=/initializations/:runId`。沿用原鉴权中间件、参数校验和错误包装。新路由固定返回 `{data:…}`，失败使用原错误信封中的业务错误码，测试按原解析器提取 `code`。不在原 `/grants` 增加任何字段。

| ID · 方法与路径                     | 请求，未列字段全部拒绝                                                                      | 响应与作用                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| I1 `POST X/syncMembers`             | 空对象，需幂等键                                                                            | 202 RunView。无员工参数，限定本应用，结束返回 syncCounts                                |
| I2 `GET X/memberResources`          | page:int=1，pageSize:int=50，1–100，memberId?，filter? 取 missing / blocked / ready / stale | 200 `{items:Summary[],total:int,page:int,pageSize:int}`。按 memberId 升序，本地分页     |
| I3 `POST X/initializations/preview` | Intent，不接受密码                                                                          | 200 PlanView。只保存短期本地计划和审计，无远端业务写或计费                              |
| I4 `POST X/initializations`         | Intent 加 `planId`，仅新用户原生本地开户可追加 `grant.password`。需幂等键                   | 202 RunView。先持久化任务，需明文密码的原调用限定在本次请求内，后续任务无密码           |
| I5 `GET Y`                          | 空                                                                                          | 200 RunView，按当前操作者及应用访问范围检查                                             |
| I6 `POST Y/reconcile`               | 空对象，需幂等键                                                                            | 202 RunView，创建只读远端的核验子任务并更新本地证据                                     |
| I7 `POST Y/retry`                   | `{planId}`，需幂等键。计划来自 I3，带 parentRunId                                           | 202 RunView。仅重试原范围内可恢复缺项。需要新密码的开户返回 REENTER_REQUIRED 并走 I3/I4 |

`Intent` 使用严格判别联合。`casdoorUserId` 遵循原 `owner/name` 结构、最大 128 字符，仅供定位。`resourcesOnly` 禁止 grant。`grantAndInitialize` 需要 grant。两种均可带 `parentRunId?:UUID`，仅供重试预检，绑定原员工、应用及选择。服务端将外层人员定位注入原 `AgentGrantCreateInput`，子对象禁止重复传人员。CID、远端对象 ID、分组、密钥和自定义 URL 不接受客户端指定。

```json
{
  "mode": "resourcesOnly",
  "casdoorUserId": "demo/employee-a"
}
```

```json
{
  "mode": "grantAndInitialize",
  "casdoorUserId": "demo/employee-b",
  "grant": { "expertTemplateIds": ["tpl-sales"] }
}
```

`grant` 的 expertTemplateIds 为必填有序 ID 数组，最多 50，元素长 1–128，按首次出现去重，不按显示名合并。老用户至少一项，仅可传数组和空默认项。新用户保留原 Schema 的 role、workspaceRootDir、tokenQuota、maxAgents、directory、defaultExpertTemplateId 与原业务校验，默认模板必须在所选集合。预检不传密码，原登录模式需要密码时由 I4 提供且沿用 8–128 位约束。明文不写入计划、摘要或日志。

| 响应类型   | 固定字段                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Summary    | memberId, locator, appCode, access, stale, octopUserId?, keyState, userState, spaceState, targetTenantId?, tenantKeyState, configuredCount:int, verifiedCount:int, roles:四用途状态, lastVerifiedAt?, latestRunId?, errorCode? |
| PlanView   | planId, memberId, appCode, mode, configRevision, expiresAt, canSubmit:bool, billableProbe:bool, steps:StepView[]。对象尚未存在时动作依据预检，前提动态改变须重算                                                               |
| RunView    | runId, kind, appCode, memberId?, parentRunId?, status, operationId?, steps:StepView[], errorCode?, syncCounts?, createdAt, updatedAt                                                                                           |
| StepView   | stepKey, action, state, attempt:int, resourceLabel?, errorCode?, retryable:bool, nextAction, verifiedAt?。nextAction 取 NONE / RECHECK / RETRY / ASK_OWNER / FIX_CONFIG / RESOLVE_IDENTITY / REENTER                           |
| syncCounts | scanned:int, inserted:int, refreshed:int, revoked:int, conflicted:int, complete:bool，均从 0 或 false 初始化                                                                                                                   |

写请求幂等头 `Idempotency-Key` 使用 UUIDv4。预检有效期 300 秒，由服务端时钟计，等于过期时间即失效。时间统一 UTC RFC3339。录入失败 400，未登录 401，权限不足 403，任务不可见 404，冲突或版本过期 409，已知配置缺项导致全部不可执行 422，依赖不可用且尚未受理 503。已受理后的外部错误通过任务状态表示，不用 HTTP 202 推断业务成功。

## 9.5 单人业务样例与恢复入口

**样例**　老用户已有采购专家，本次只选择销售专家。当前员工 Key、空间和四类模型均通过核验，服务主体缺少空间 Owner。下列为 I5 的合成结果节选，用于说明客户端应看到的状态，未执行真实调用。

```json
{
  "status": "PARTIAL",
  "steps": [
    {
      "stepKey": "OCTOP",
      "action": "CREATE",
      "state": "VERIFIED",
      "attempt": 1,
      "resourceLabel": "销售专家",
      "retryable": false,
      "nextAction": "NONE"
    },
    {
      "stepKey": "KEY",
      "action": "REUSE",
      "state": "VERIFIED",
      "attempt": 1,
      "retryable": false,
      "nextAction": "NONE"
    },
    {
      "stepKey": "WK_SPACE",
      "action": "REUSE",
      "state": "VERIFIED",
      "attempt": 1,
      "retryable": false,
      "nextAction": "NONE"
    },
    {
      "stepKey": "WK_KEY",
      "action": "BLOCK",
      "state": "BLOCKED",
      "attempt": 1,
      "errorCode": "WAIT_OWNER",
      "retryable": false,
      "nextAction": "ASK_OWNER"
    },
    {
      "stepKey": "DEFAULTS",
      "action": "REUSE",
      "state": "VERIFIED",
      "attempt": 1,
      "retryable": false,
      "nextAction": "NONE"
    }
  ]
}
```

管理员按以下流程补齐缺项。

1. 现有列表中有授权但本地尚无 M/G 时，先触发明确的授权同步。I3 未找到本地映射返回 409 `MEMBER_SYNC_REQUIRED`，不得在预检代为开户。页面提示“请先同步授权”，同步后自动重新读取该行。
2. 新员工预检时主空间 ID 尚不存在，计划将 `WK_SPACE` 绑定为“本次开户返回且核实的员工主空间”。允许未知 ID 在当前原生操作成功后解析，解析结果仍需满足第 17.4.1 节。任何其他人员或实例的 ID 均不能作为替代。
3. I6 对账以远端实际状态更新观测，保留原运行历史。若合法授权已补齐且本次仅缺空间 Key，I3 使用原 parentRunId 与 `resourcesOnly` 生成仅含缺项和只读依赖的计划。I7 只发一次空间 Key 请求。若还缺专家，只能选择原失败模板的子集。成功的模板和模型不得因重试再次写入。
4. 原任务已完成而本次要增加新模板时，使用没有 parentRunId 的新计划。行级最新摘要只展示每个对象的最近核验事实，禁止用新任务的局部状态覆盖全部历史。
5. 在 `WAIT_OWNER` 未解除前仅允许“重新核验”，不能反复发起签发。若本人是唯一 Owner 且无可用的合规 Owner 操作者，接受该步骤持续受阻，其他合规步骤照常完成。真实联调时采用单独批准的测试主体，禁止将测试授权写入生产配置。

# 10. Requirement Unit

每个需求下的“失败”按第 14、15 章细化。错误码依所列触发条件匹配。每个需求与其同域验收绑定，第 27 章逐条给出执行证据 ID。

## REQ-MIG-001 — 增量建表与旧入口兼容

### Goal

持久保存已授权但没有专家操作记录的员工。

### Normative Requirement

**MUST** 按第 9、16 章增量建八个集合、约束和可恢复迁移，保留旧入口。

**MUST NOT** 重写旧迁移、删除旧记录或在迁移中访问外部业务 API。

### Inputs

现库版本、插件迁移历史、旧操作及明细快照。

### Preconditions

PRE-MIG-001　只读比对列和约束、具有隔离迁移库。

### Authoritative State

S7/S8，迁移历史与物理结构。

### State Transition

基线 → 执行新迁移 → 新结构可读。

### Allowed Side Effects

新迁移文件与本插件新增集合。

### Forbidden Side Effects

重写旧迁移、删除旧记录或在迁移中访问外部业务 API。

### Ownership Scope

SECTION / ROW，P database/migrations。

### Idempotency

首次建缺失项，再执行结构摘要和行数不变。

### Failure Semantics

F-MIG-001　触发条件为同名结构不兼容。回滚当前事务，保留旧表。修复结构差异后重试。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-MIG-001　新表存在且原操作可回读。

### Invariants

INV-MIG-001　原专家数据摘要和旧 API 契约不变。

### Error Codes

`SCHEMA_CONFLICT`。

### Acceptance

A-MIG-001、A-MIG-002、A-MIG-003、A-MIG-004。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `newCollections`、`oldRows`、`oldHashEq`、`secondDDL`、`code`、`ddlWrites`。完整字段见第 20、24 章。

## REQ-SYN-001 — 授权用户台账与单人核验

### Goal

分离员工主记录与各应用的授权状态。

### Normative Requirement

**MUST** 同步直接及继承授权，保留完整分页标志，按第 13 章确定员工身份。撤权以定向复核为准。

**MUST NOT** 凭列表缺失撤权、仅按姓名合并或在同步中开通资源。

### Inputs

应用、目录分页、原始 subject、Enforce 结果。

### Preconditions

PRE-SYN-001　指定应用存在，操作者有同步权限。

### Authoritative State

S2 → S6，目录与应用资格。

### State Transition

未同步 → 同步 → ACTIVE / REVOKED / UNVERIFIED。

### Allowed Side Effects

M、G、同步 R/T 和审计。

### Forbidden Side Effects

凭列表缺失撤权、仅按姓名合并或在同步中开通资源。

### Ownership Scope

ROW，当前员工及应用关系。

### Idempotency

首次 upsert，重复同步复用 memberId，改名只更新已核实定位。

### Failure Semantics

F-SYN-001　触发条件为分页失败或 subject 来源为回填。保留已有关系，未核实行不可发放。权威源恢复后可重查。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-SYN-001　新授权可查，继承来源可区分。

### Invariants

INV-SYN-001　同一员工每个应用最多一条生效关系。

### Error Codes

`SYNC_INCOMPLETE`、`IDENTITY_UNVERIFIED`。

### Acceptance

A-SYN-001、A-SYN-002、A-SYN-003、A-SYN-004、A-SYN-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `members`、`grants`、`lastInherited`、`remoteWrites`、`code`、`revoked`。完整字段见第 20、24 章。

## REQ-CFG-001 — 环境变量与实例解析

### Goal

保证三条调用链分别使用正确的地址和身份。

### Normative Requirement

**MUST** 读取第 9.3 节 11 项变量，加载本应用的策略和 D1 引用，核验地址与部署版本。

**MUST NOT** 将管理秘密送入通用配置响应、用默认实例代替不匹配实例或放开全局网络保护。

### Inputs

appCode、环境引用、D1 实例和配置修订号。

### Preconditions

PRE-CFG-001　服务端加载配置，不从请求解析地址。

### Authoritative State

S1/S5，部署策略与实例登记。

### State Transition

未配置 → 校验 → 就绪或分支受阻。

### Allowed Side Effects

配置对象及只读预检，编辑示例文件。

### Forbidden Side Effects

将管理秘密送入通用配置响应、用默认实例代替不匹配实例或放开全局网络保护。

### Ownership Scope

FIELD，应用配置和 P 运行时映射。

### Idempotency

同配置复算同版本，不自动保存 D1。

### Failure Semantics

F-CFG-001　触发条件为凭据缺失、地址不匹配、版本改变。该分支无写入，保留旧配置。修正后重新预检。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-CFG-001　可用能力按应用分开显示。

### Invariants

INV-CFG-001　空配置不影响原安装服务。

### Error Codes

`CONFIG_MISSING`、`TARGET_MISMATCH`、`PLAN_STALE`。

### Acceptance

A-CFG-001、A-CFG-002、A-CFG-003、A-CFG-004。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `vars`、`modelPath`、`loginPath`、`secretInDto`、`code`、`blockedBranchWrites`。完整字段见第 20、24 章。

## REQ-SEC-001 — 操作者、员工和服务身份分离

### Goal

防止替错误的员工或应用配置资源。

### Normative Requirement

**MUST** 按第 18 章逐路由和写前核权，所有新凭据经已有秘密服务封装，输出白名单。

**MUST NOT** 跨应用读任务、向前端或日志返回秘密、写受管范围外资源。

### Inputs

当前会话、员工稳定 ID、应用授权、原生权限与当前租约。

### Preconditions

PRE-SEC-001　身份有效，明确的目标资源和权限矩阵。

### Authoritative State

S2/S5/S7，当前授权优先。

### State Transition

允许 → 撤权或身份变化 → 停止后续写入。

### Allowed Side Effects

最小审计，冻结本次应用分发。

### Forbidden Side Effects

跨应用读任务、向前端或日志返回秘密、写受管范围外资源。

### Ownership Scope

FIELD / RECORD，限定 actor、employee、deployment。

### Idempotency

重复拒绝不新增业务资源。

### Failure Semantics

F-SEC-001　触发条件为无权、撤权、密文不可用。拒绝未发动作，保留已完成资源。授权恢复后重新预检。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-SEC-001　员工和操作者可区分，敏感值无输出。

### Invariants

INV-SEC-001　其他员工、应用及人工数据不变。

### Error Codes

`FORBIDDEN`、`ACCESS_REVOKED`、`SECRET_UNAVAILABLE`。

### Acceptance

A-SEC-001、A-SEC-002、A-SEC-003、A-SEC-004、A-SEC-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `applyHttp`、`detailHttp`、`remoteWrites`、`code`、`issuedTokens`、`accountPreserved`。完整字段见第 20、24 章。

## REQ-API-001 — 预检、提交和结果查询

### Goal

让执行内容与管理员确认的范围一致。

### Normative Requirement

**MUST** 实现 I1–I7，绑定短期计划，校验模式、身份、版本、选择和幂等键。

**MUST NOT** 接收任意资源引用、重放过期计划、借预检触发外部业务写入或付费调用。

### Inputs

第 9.4 节严格请求、当前操作者与时钟。

### Preconditions

PRE-API-001　路由有权，预检能解析服务端作用域。

### Authoritative State

S1/S6/S8，R 的计划投影。

### State Transition

PLANNED → 一次消费 → QUEUED 或 EXPIRED。

### Allowed Side Effects

预检 R、提交 R/T、结果投影及审计。

### Forbidden Side Effects

接收任意资源引用、重放过期计划、借预检触发外部业务写入或付费调用。

### Ownership Scope

RECORD，限定该请求与子任务。

### Idempotency

首次生成 runId，同键同意图返回相同 runId。

### Failure Semantics

F-API-001　触发条件为非法字段、过期、同键异意图。拒绝本次写入。更正输入或获取新计划。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-API-001　I5 可取得脱敏分项结果。

### Invariants

INV-API-001　客户端不能改变已确认目标或用途。

### Error Codes

`INVALID_INPUT`、`PLAN_STALE`、`IDEMPOTENCY_CONFLICT`。

### Acceptance

A-API-001、A-API-002、A-API-003、A-API-004、A-API-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `http`、`remoteWrites`、`probeCalls`、`listExternalCalls`、`code`、`accepted`。完整字段见第 20、24 章。

## REQ-UI-001 — 授权页的两种操作模式

### Goal

让已装完专家的员工也能独立补齐。

### Normative Requirement

**MUST** 实现第 6.3 节状态、预检、组合提交、独立补齐、核验和重试入口。

**MUST NOT** 将补齐绑定到非空模板列表、显示明文或用 A 员工的迟到响应覆盖 B 员工。

### Inputs

当前应用和员工、权限、Summary 与 RunView。

### Preconditions

PRE-UI-001　当前选中项唯一，响应关联请求序号仍有效。

### Authoritative State

S6/S8，服务端摘要和任务。

### State Transition

选择 → 预检 → 确认 → 分步展示或取消。

### Allowed Side Effects

当前页面临时状态与显式提交。

### Forbidden Side Effects

将补齐绑定到非空模板列表、显示明文或用 A 员工的迟到响应覆盖 B 员工。

### Ownership Scope

SECTION，A 授权页和共享弹窗的可选属性。

### Idempotency

等待时禁用重复提交，刷新按原任务读取。

### Failure Semantics

F-UI-001　触发条件为切换员工、请求过时或授权失效。丢弃迟到响应，清理选择及密码。可重新加载。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-UI-001　全装用户可只补资源，错误项给出可执行下一步。

### Invariants

INV-UI-001　另一处 portal-agent-users 无新增资源请求。

### Error Codes

`STALE_VIEW`、`FORBIDDEN`。

### Acceptance

A-UI-001、A-UI-002、A-UI-003、A-UI-004。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `canFill`、`mode`、`octopWrites`、`defaultEq`、`visibleMember`、`staleRendered`。完整字段见第 20、24 章。

## REQ-OCT-001 — 复用 Octop 开户和增装

### Goal

防止重开账号、改写原默认专家。

### Normative Requirement

**MUST** 组合模式调用原 createGrant，按模板 ID 去重并关联原操作，明确记录部分成功。

**MUST NOT** 在 resourcesOnly 发 Octop 写请求、给已有账号写默认专家或自动重放未知开户。

### Inputs

经确认的原开户参数、模板选择和账号回读。

### Preconditions

PRE-OCT-001　原权限通过，账号唯一未禁用，模板均已发布。

### Authoritative State

S3/S8，原操作和实际安装明细。

### State Transition

未开户 → 原流程开户及安装，已开户 → 仅安装缺失项。

### Allowed Side Effects

原专家服务范围和 G 的关联字段。

### Forbidden Side Effects

在 resourcesOnly 发 Octop 写请求、给已有账号写默认专家或自动重放未知开户。

### Ownership Scope

RESOURCE，指定实例、用户、所选模板。

### Idempotency

首次只装缺项，再次安装写入为零。

### Failure Semantics

F-OCT-001　触发条件为目标歧义、老用户传默认项或开户超时。保留成功项。未知开户只对账，明确缺失才允许新确认。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-OCT-001　账号、默认项、逐模板结果均可查。

### Invariants

INV-OCT-001　已有专家及默认值不因补齐而变。

### Error Codes

`OCTOP_IDENTITY_CONFLICT`、`OCTOP_DEFAULT_EXPERT_INVALID`、`OCTOP_USER_CREATE_OUTCOME_UNKNOWN`。

### Acceptance

A-OCT-001、A-OCT-002、A-OCT-003、A-OCT-004、A-OCT-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `createdAccounts`、`installed`、`defaultMeta`、`operationLinked`、`defaultWrites`、`secondInstalls`。完整字段见第 20、24 章。

## REQ-KEY-001 — NEW-API 员工 Key 的首次签发与复用

### Goal

每位员工在同一网关复用一个受管凭据。

### Normative Requirement

**MUST** 核验本地 K 和远端状态，按 tokenPolicy 的显式分组、额度、正整数有效期和模型清单创建或复用，核对 ID 并加密保存。分组必须在签发账号当前分组中。只有模型步骤可执行时才进入新发。

**MUST NOT** 因本地无密文、同名、停用、超时或不同 Octop 应用而重复签发。

### Inputs

memberId、gatewayId、管理引用、发放策略。

### Preconditions

PRE-KEY-001　新发要求 identity=VERIFIED、有效的当前应用授权、完整 tokenPolicy，以及至少一个可执行的模型步骤。

### Authoritative State

S4/S7，网关当前状态和受管创建证据。

### State Transition

无绑定 → RESERVED → BOUND → VERIFIED。

### Allowed Side Effects

本次发放意图对应的 Token 及 K。

### Forbidden Side Effects

因本地无密文、同名、停用、超时或不同 Octop 应用而重复签发。

### Ownership Scope

RESOURCE，员工 × 网关。

### Idempotency

首发一枚，已绑定只核验，跨 Octop 仍复用。

### Failure Semantics

F-KEY-001　触发条件为同名、上限、分组缺失或结果未知。保留意图和已知 ID。未知只核验，冲突不重发。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-KEY-001　有唯一 tokenId、密文及分组记录。

### Invariants

INV-KEY-001　管理员凭据永不作为员工模型凭据。

### Error Codes

`TOKEN_CONFLICT`、`ISSUE_POLICY_BLOCKED`、`GROUP_MISSING`、`REMOTE_UNKNOWN`。

### Acceptance

A-KEY-001、A-KEY-002、A-KEY-003、A-KEY-004、A-KEY-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `issuedTokens`、`group`、`bindings`、`plaintextRows`、`secondIssues`、`blocked`。完整字段见第 20、24 章。

## REQ-CAT-001 — 员工目录与四个用途解析

### Goal

按员工实际可见模型初始化。

### Normative Requirement

**MUST** 以员工 Key 获取目录，精确映射四用途，分别记录能力、向量维度和版本。

**MUST NOT** 用管理身份探测模型、按首个名称降级、把目录存在判为视觉可用。

### Inputs

已绑定 K、四个名称、探测策略。

### Preconditions

PRE-CAT-001　可解密且启用的员工 Key，与预检相同的模型地址。

### Authoritative State

S1/S4，员工目录与能力返回。

### State Transition

待发现 → VISIBLE → 分用途可写或受阻。

### Allowed Side Effects

K 的目录和证据，仅经确认的合成模型测试。

### Forbidden Side Effects

用管理身份探测模型、按首个名称降级、把目录存在判为视觉可用。

### Ownership Scope

FIELD，当前员工和配置版本。

### Idempotency

同版有效能力证据复用，不重复计费。

### Failure Semantics

F-CAT-001　触发条件为目录缺项、能力失败或探测未获许可。保留 Key 和成功用途，失败用途不写默认项。修正后重验。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-CAT-001　四用途均有独立结果。

### Invariants

INV-CAT-001　四个角色按用途计算，目录按名称去重。

### Error Codes

`MODEL_MISSING`、`PROBE_FAILED`、`PROBE_DISABLED`。

### Acceptance

A-CAT-001、A-CAT-002、A-CAT-003、A-CAT-004、A-CAT-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `uniqueModels`、`roles`、`adminOnModelPlane`、`code`、`reissue`、`fallbackModel`。完整字段见第 20、24 章。

## REQ-USR-001 — WeKnora 账号创建与原有身份绑定

### Goal

同一员工在每个实例只绑定一个用户。

### Normative Requirement

**MUST** 使用 D1 原生登录，先查映射，核验已有账号或创建，记录 user.id 与 homeTenantId。WeKnora 用户名只取 Casdoor `employeeNo`，没有则取 `properties.employeeNo`，只去首尾空白并保留大小写。邮箱只取管理接口非空 `email`，去首尾空白后转小写。使用原生 create_personal，按第 17.4.1 节核验新用户实际生成的唯一主空间。

**MUST NOT** 使用 Casdoor 登录名 `name` 作为 WeKnora 用户名、编造邮箱、在工号或邮箱变化后改名或换绑、使用随机生成密码代员工登录、邮箱单字段认领，或在没有 binding 时开户。

### Inputs

已核验的管理接口 id、工号、目录邮箱、instanceId 与当前应用授权。

### Preconditions

PRE-USR-001　已启用 D1，主体有原生用户管理权限。

### Authoritative State

S2/S5/S7，远端用户和本地绑定。

### State Transition

未绑定 → 唯一核验或新建 → BOUND。

### Allowed Side Effects

目标用户创建与 U，原生策略附带个人空间。

### Forbidden Side Effects

使用 Casdoor 登录名作为 WeKnora 用户名、编造邮箱、在工号或邮箱变化后改名或换绑、使用随机生成密码代员工登录、邮箱单字段认领，或在没有 binding 时开户。

### Ownership Scope

RESOURCE，一名员工和一个实例。

### Idempotency

已绑定按 ID 核对，200 与 201 均检查身份。

### Failure Semantics

F-USR-001　触发条件为缺工号、缺邮箱、工号重复、用户名或邮箱与已绑定值不一致、账号停用、没有实例 binding，或新建后主空间缺失。不换绑、不改远端用户名，保留已有员工 Key 和 Octop 成果。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-USR-001　远端 UID 与人员一一对应。

### Invariants

INV-USR-001　不会向任务回传原生随机密码。

### Error Codes

`EMPLOYEE_NO_MISSING`、`EMAIL_MISSING`、`USER_CONFLICT`、`USER_DISABLED`、`WK_INSTANCE_UNBOUND`、`PERSONAL_SPACE_MISSING`、`WK_CREATE_DENIED`。

### Acceptance

A-USR-001、A-USR-002、A-USR-003、A-USR-004、A-USR-005、A-USR-006。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `httpNative`、`bindings`、`storedPasswords`、`explicitTenantCreates`、`distinctUids`、`newAccounts`。完整字段见第 20、24 章。

## REQ-WKS-001 — 保留员工个人空间

### Goal

避免通过第二个空间绕过原有授权。

### Normative Requirement

**MUST** 校验非零主空间、当前空间、员工 Owner 关系及成员边界，按实际角色判断能力。

**MUST NOT** 创建托管空间、更改原生开户策略、以管理员空间或 probeTenantId 代替。

### Inputs

U、homeTenantId、当前空间、有效成员和角色。

### Preconditions

PRE-WKS-001　账号绑定已核验，有权读取目标空间及成员。

### Authoritative State

S5/S7，主空间和成员回读。

### State Transition

BOUND → 专属关系确认 → VERIFIED。

### Allowed Side Effects

仅 S 与角色核验快照。

### Forbidden Side Effects

创建托管空间、更改原生开户策略、以管理员空间或 probeTenantId 代替。

### Ownership Scope

ROW，仅该员工原生个人空间。

### Idempotency

重复只核验，不调用创建空间或增员接口。

### Failure Semantics

F-WKS-001　触发条件为无空间、多人共享、上下文不一致。保留 U，停止该空间所有写入。原生条件修复后重查。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-WKS-001　targetTenantId 等于经确认的 homeTenantId。

### Invariants

INV-WKS-001　每个空间只绑定一个目标员工。

### Error Codes

`WAIT_SPACE`、`SHARED_SPACE`、`TARGET_MISMATCH`、`SPACE_UNVERIFIED`。

### Acceptance

A-WKS-001、A-WKS-002、A-WKS-003、A-WKS-004、A-WKS-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `targetId`、`homeEq`、`explicitTenantCreates`、`code`、`userBound`、`spaceWrites`。完整字段见第 20、24 章。

## REQ-WKY-001 — 空间 API Key 与连接准备

### Goal

为后续 Octop 连接保存可控引用。

### Normative Requirement

**MUST** 优先复用已核实绑定，缺失时仅由实际 Owner 按范围签发并加密。无权限只标待 Owner。

**MUST NOT** 因无 Owner 停止有权限的模型分支、签发全权限 Key、发布或回填 MCP。

### Inputs

目标空间、当前操作主体的原生角色、keyPolicy。

### Preconditions

PRE-WKY-001　已确认个人空间，签发需要 Owner 和明确检索范围。

### Authoritative State

S5/S7，空间 Key ID、绑定和密文。

### State Transition

缺失 → BLOCKED 或 RESERVED → VERIFIED。

### Allowed Side Effects

指定空间的一枚 scoped Key 和 B 记录。

### Forbidden Side Effects

因无 Owner 停止有权限的模型分支、签发全权限 Key、发布或回填 MCP。

### Ownership Scope

RESOURCE，spaceId 的 tenantKey 槽。

### Idempotency

再次执行复用，不通过名称找回其他 Key。

### Failure Semantics

F-WKY-001　触发条件为缺 Owner、权限范围不完整、一次性值丢失。仅空间 Key 步骤受阻。补齐 Owner 授权后重试，丢失转受控处置。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-WKY-001　空间 ID、Key ID、引用可由后端关联。

### Invariants

INV-WKY-001　MCP 始终展示未配置。

### Error Codes

`WAIT_OWNER`、`KEY_SCOPE_REQUIRED`、`SECRET_LOST`。

### Acceptance

A-WKY-001、A-WKY-002、A-WKY-003、A-WKY-004。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `issued`、`fullAccess`、`capability`、`sealed`、`mcpWrites`、`firstCode`。完整字段见第 20、24 章。

## REQ-MDL-001 — WeKnora 四用途模型写入与实测

### Goal

以员工自己的网关 Key 连接模型。

### Normative Requirement

**MUST** 按第 17 章映射类型和地址，先查已有配置，再创建缺项，验证后记录模型 ID。

**MUST NOT** 覆盖人工模型、把个人凭据写入多人空间、猜测向量维度或强行开启视觉。

### Inputs

S、K、目录与单用途探测证据。

### Preconditions

PRE-MDL-001　实际 Admin 或 Owner，地址和凭据版本一致。

### Authoritative State

S4/S5/S7，模型回读与实际调用。

### State Transition

VISIBLE → CONFIGURED → VERIFIED 或 STALE。

### Allowed Side Effects

本员工空间受管模型与受控测试调用。

### Forbidden Side Effects

覆盖人工模型、把个人凭据写入多人空间、猜测向量维度或强行开启视觉。

### Ownership Scope

RESOURCE，各用途和确认共用的会话模型。

### Idempotency

同版已验证模型复用。失败后先复核已有 ID。

### Failure Semantics

F-MDL-001　触发条件为权限不足、维度或协议不匹配、人工改动。保留已创建 ID 与其他用途，不删模型，修复后只验缺项。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-MDL-001　每个成功用途有模型 ID 与测试结果。

### Invariants

INV-MDL-001　模型只收到员工 Key 和模型面地址。

### Error Codes

`MODEL_ROLE_DENIED`、`PROBE_FAILED`、`MODEL_DRIFT`。

### Acceptance

A-MDL-001、A-MDL-002、A-MDL-003、A-MDL-004、A-MDL-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `createdModels`、`roleIds`、`chatVisionIdEq`、`dimensionEq`、`visionType`、`secondWrites`。完整字段见第 20、24 章。

## REQ-DEF-001 — 工作空间默认模型合并与回读

### Goal

让实际默认用途引用正确的远端模型。

### Normative Requirement

**MUST** 取全量默认项、对比 T0、按已验证用途合并、写后回读完整默认项。

**MUST NOT** 用模型名替代原生 ID、清空辅助或语音项、覆盖人工默认、修改已有索引。

### Inputs

S、用途验证结果和当前 defaults。

### Preconditions

PRE-DEF-001　有管理权限，当前值为空或属本系统受管且未漂移。

### Authoritative State

S5/S7，远端完整默认配置。

### State Transition

缺失或受管旧值 → MERGED → 回读证明。

### Allowed Side Effects

单次完整 PUT 中仅允许变化的默认字段和快照。

### Forbidden Side Effects

用模型名替代原生 ID、清空辅助或语音项、覆盖人工默认、修改已有索引。

### Ownership Scope

FIELD，chat / vlm / embedding / rerank 四个 ID。

### Idempotency

无差异不 PUT，失败重试先 GET 比较。

### Failure Semantics

F-DEF-001　触发条件为并发变化、人工值或写后不一致。保留远端当前值与快照，停止追写，先对账。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-DEF-001　已配置数与已核验数可分别计算。

### Invariants

INV-DEF-001　不改变无关字段和用户数据。

### Error Codes

`DEFAULT_DRIFT`、`VERIFY_MISMATCH`。

### Acceptance

A-DEF-001、A-DEF-002、A-DEF-003、A-DEF-004。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `configured`、`verified`、`otherHashEq`、`firstPuts`、`secondPuts`、`code`。完整字段见第 20、24 章。

## REQ-TXN-001 — 串行化、未知结果与恢复

### Goal

重复提交、部分成功和进程退出后仍能继续。

### Normative Requirement

**MUST** 按资源互斥、事务分段、先记录意图再写、失败先核验。失败回滚遵守第 14 章。

**MUST NOT** 持有数据库事务等待网络、重放未知写入、回滚时删除已成功的远端用户或 Key。

### Inputs

运行记录、资源绑定、租约、请求摘要与 T0。

### Preconditions

PRE-TXN-001　任务已受理，当前操作者和部署策略仍有效。

### Authoritative State

S7/S8，DB 已提交记录及原生回读。

### State Transition

已抢占 → 已提交 → 可证实成功、已知失败或未知。

### Allowed Side Effects

R/T、授权范围内的占位、快照与恢复证据。

### Forbidden Side Effects

持有数据库事务等待网络、重放未知写入、回滚时删除已成功的远端用户或 Key。

### Ownership Scope

ROW / RESOURCE，仅本任务持有的资源。

### Idempotency

同意图复用，已验证项不重做，过期租约需重新核验。

### Failure Semantics

F-TXN-001　触发条件为崩溃、租约失效、提交结果不明或回滚失败。未提交本地变化回到 T0。已发外部写保留证据，未知只核验。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-TXN-001　重启后可列出已完成项和剩余动作。

### Invariants

INV-TXN-001　同资源未知写未结清时不得再次创建。

### Error Codes

`LEASE_LOST`、`REMOTE_UNKNOWN`、`ROLLBACK_FAILED`。

### Acceptance

A-TXN-001、A-TXN-002、A-TXN-003、A-TXN-004、A-TXN-005。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `extraCreates`、`currentOwners`、`duplicateBindings`、`code`、`staleCommits`、`points`。完整字段见第 20、24 章。

## REQ-EVD-001 — 证据、回归与发布闸门

### Goal

用可复现执行结果判断是否完成。

### Normative Requirement

**MUST** 按第 20–27 章输出每条验收的命令、断言实际值、快照摘要和部署版本，覆盖真实两名员工。

**MUST NOT** 用模拟结果代替真实调用、无测试也判通过、把 REVIEW 直接当作可执行计划。

### Inputs

测试清单、原始报告、验收 SHA、真实测试员工和环境。

### Preconditions

PRE-EVD-001　提交与测试环境可识别，真实操作另有授权。

### Authoritative State

S9，脱敏且可校验的证据。

### State Transition

未执行 → 已取证 → Gate 计算。

### Allowed Side Effects

受限证据目录、审计、隔离测试产生的受管对象。

### Forbidden Side Effects

用模拟结果代替真实调用、无测试也判通过、把 REVIEW 直接当作可执行计划。

### Ownership Scope

GENERATED_ONLY，每次验收独立目录。

### Idempotency

重复评审同证据得出同结论，新运行保留旧证据。

### Failure Semantics

F-EVD-001　触发条件为缺项、跳过、证据不匹配或真实环境缺失。保留失败报告，不放行。修复后新运行。其余异常逐项见下列 Acceptance 和第 23 章。

### Postconditions

POST-EVD-001　每条必选验收可追溯至代码和证据。

### Invariants

INV-EVD-001　发布进程退出码与验收结论一致。

### Error Codes

`EVIDENCE_INVALID`、`REAL_ENV_BLOCKED`、`APPROVAL_REQUIRED`。

### Acceptance

A-EVD-001、A-EVD-002、A-EVD-003、A-EVD-004、A-EVD-005、A-EVD-006、A-EVD-007。

### Evidence

每个用例执行 `TEST-<验收ID>`，独立输出 `EVID-<验收ID>.json`，包含前后摘要、命令和断言实测值。关键观察量包括 `valid`、`matchedTests`、`hashEq`、`rejected`、`zeroExits`、`reviewCode`。完整字段见第 20、24 章。

# 11. Side-Effect Contract

`0` 表示零次，`R` 只读，`W` 仅下表列出的写操作。审计、缓存、网络、遥测、任务和测试调用均计入副作用。除原系统自身访问日志及列出的最小审计外，新增遥测和持久浏览器缓存均为 0。`remoteWrites` 统计外部业务修改次数，原生登录另计 authCalls，真实模型调用另计 probeCalls。

| 操作                 | DB Write                    | File Write                         | Network                             | Cache          | User Data              | Business Source                    |
| -------------------- | --------------------------- | ---------------------------------- | ----------------------------------- | -------------- | ---------------------- | ---------------------------------- |
| 审阅和语义检查       | 0                           | 0                                  | 0                                   | 0              | 0                      | R，工作区                          |
| 已审批生成计划       | 0                           | 仅指定 .plan.md                    | 0                                   | 0              | 0                      | R                                  |
| 增量迁移             | 第 9 章结构、索引与迁移登记 | 0                                  | 本库                                | 0              | 保留                   | 0                                  |
| I1 授权同步          | M/G/R/T                     | 0                                  | Casdoor 及 Octop R                  | 仅调用内       | 授权投影               | 外部 0                             |
| I2、I5 列表和任务    | 0                           | 0                                  | 仅本地 API                          | 请求内         | R                      | 外部 0                             |
| I3 预检              | 仅计划 R 和审计             | 0                                  | 权限、状态、登录                    | 请求内         | R                      | 外部 0，probeCalls=0               |
| I4 / I7 执行         | 仅所选员工绑定、R/T 及审计  | 0                                  | 下列受权调用                        | 服务端短期     | W 指定员工             | 限所选步骤                         |
| OCTOP                | G、原操作与逐模板结果       | 0                                  | 原生账号及模板                      | 请求内         | 新用户或缺失模板       | 禁止修改既有默认                   |
| KEY / CATALOG        | K、T                        | 0                                  | 个人 Token 签发、目录、已确认的验证 | 请求内         | 员工受管 Token         | 不改管理账号、已有 Token、渠道     |
| WK_USER / WK_SPACE   | U/S、T                      | 0                                  | 用户新增、成员核实                  | 登录态限客户端 | 用户及原生附带个人空间 | 显式建空间、改成员及全局配置均为 0 |
| WK_KEY               | B、T                        | 0                                  | 创建一枚指定范围 Key                | 请求内         | 仅该员工空间           | MCP 端点与 Octop 连接写入 0        |
| MODEL / DEFAULTS     | B、T                        | 0                                  | 模型创建、测试、默认项合并          | 请求内         | 仅专属空间             | 旧索引、人工模型 W=0               |
| I6 对账              | 本地观测、状态和证据        | 0                                  | 原生 R、登录                        | 请求内         | R                      | 外部 0，probeCalls=0               |
| 代码、离线测试、取证 | 隔离测试库                  | A/P 对应源文件、测试临时目录和证据 | 模拟服务                            | 测试临时       | 合成记录               | 生产 0                             |
| 真实验收             | 联调库                      | 脱敏证据                           | 获批目标                            | 请求内         | 指定测试人员           | 按本表对应步骤，禁止生产写         |
| 关闭开关或回退       | 保留受管数据，标记在途状态  | 仅受控部署配置或版本切换           | 允许原生核对                        | 清理会话       | 禁止删除               | 外部 0                             |

# 12. Ownership Contract

## 12.1 Ownership Type

| 对象                       | 类型             | 证明与处置                                                       |
| -------------------------- | ---------------- | ---------------------------------------------------------------- |
| 原接口、原页面、D1 策略    | SHARED / SECTION | 只对指定扩展点增量修改。旧调用无参数变化                         |
| 员工与授权行               | ROW              | 本应用拥有投影，身份和资格仍由 Casdoor 管理                      |
| 本次签发的 Token、空间 Key | RESOURCE         | 创建意图、目标实例、唯一远端 ID、密文版本和授权范围同时匹配      |
| 已有用户及空间             | USER_OWNED       | 允许建立已确认映射，不接管密码、Owner 或其他成员                 |
| 模型记录与默认字段         | RESOURCE / FIELD | 仅本次创建并登记的模型、已明确归属的默认字段。内置、人工配置只读 |
| 现场证据                   | GENERATED_ONLY   | 仅写独立验收目录，不覆盖其他运行                                 |

## 12.2 Ownership Rule

创建时先记录意图，核实结果后再记录 owned。复用已有账号只得出已绑定关系。更新后只改变本次字段的 lastApplied。用户原生修改后保留用户值并停止对应字段写入。升级保留受管来源及外部 ID。移除授权只冻结该来源，不删除外部资源。其他应用仍有效时保持其凭据绑定。凭据轮换和销毁属独立管理操作，不得通过重试实现。

## 12.3 Drift

写前比较 `current` 与 `lastApplied`。相同且目标未变则 REUSE。默认值为空且从未配置时允许填充。受管默认项与上次一致且期望已变时，可在新预检确认后切换至新验证的模型 ID。用户清空、非空人工项、角色变化、配置地址变化或无法读取时一律 PRESERVE，并对相应写入 BLOCK。模型配置与当前凭据版本冲突时不得把旧密钥送往新地址。凭据版本变化未获独立轮换证据时阻断，返回 `MODEL_DRIFT`。本期无 FORCE 开关。

# 13. Hash / Identity Contract

1. **人员标识**　稳定主键是 Casdoor 管理接口返回的 `id`。该值必须非空，并且不等于 `owner/name`。不要求员工先登录 Portal，也不要求 Identity Hub 已有 personId。`owner/name` 只做定位。id 缺失或等于 `owner/name` 时按 issuer、org 和 locator 暂存未核验行，不建 WeKnora 用户，不发模型 Key。补齐真实 id 时在同事务复核唯一性再关联。不同 id 使用相同定位符时保留原绑定并报告冲突。若随后核实到 personId 且与这条已核验成员矛盾，标为冲突，不自动合并。
2. **范围**　Octop 资源键为 `(appCode,memberId)`，模型凭据为 `(gatewayId,memberId)`，WeKnora 账号为 `(instanceId,memberId)`，空间为 `(instanceId,targetTenantId)`，模型为 `(spaceId,slot)`。ID 保留大小写，禁止以邮箱、名称或裸 tenantId 代替。Token 名称由 `p-`、员工键摘要前 12 位、连字符和去连字符的 32 位随机 issuanceId 构成，共 47 个 ASCII 字节。名称只用于查重。
3. **通用摘要**　`H(domain,value)=hexLower(SHA-256(UTF8(domain) || 0x00 || UTF8(JCS(value))))`。JCS 采用 RFC 8785，拒绝重复键和非有限数。外部大整数先按原始数字文本无损转为规范十进制字符串。缺省字段先补第 9 章默认值。对象键按 JCS 排序，集合按 UTF-8 字节序去重排序，模板列表保留首次出现顺序。无 Unicode 二次折叠。
4. **请求和计划**　`request/v1` 包含 actorId、appCode、memberId、kind、mode、planId、parentRunId、标准化 grant 去除 password、原始请求是否需要密码的布尔值。I1 使用 actorId、appCode、kind。`plan/v1` 额外绑定配置修订、目标部署、员工稳定 ID、授权、账号和受管对象标识、写前摘要、动作序列、计费许可及过期时间。先核权，再按幂等键查既有请求，命中同摘要返回已有任务，未命中才校验计划有效期与消费状态。密码的任何变化均不会借同一个键重开账号。
5. **资源摘要**　`resource/v1` 覆盖实例、目标、原生 ID、用途、类型、提供方、规范化 URL、上游名称、视觉标志、向量维度、凭据版本及受管默认值。`defaults/v1` 覆盖回读完整非敏感默认对象，包含不由 Portal 管理的项以检测并发变化。排除时间、审计、秘密、明密文、认证头和一次性返回。版本来自受控写入记录，不能从掩码反推。
6. **文件摘要**　相对仓库根按 POSIX 路径，拒绝绝对路径、越界、符号链接和重复路径。`fileDigest` 为原始字节 SHA-256 小写十六进制，包含文件全部标记、换行及用户内容，不含 mtime、属主或权限。`tree/v1` 对按路径 UTF-8 排序的 `[{path,fileDigest}]` 计算 H。验收数据另按稳定 ID 排序，`snapshot/v1` 仅含脱敏投影，排除日志、时间、租约和生成的审计 ID。无记录时摘要输入为空数组。证据中对员工和外部对象用本次验收内稳定的替代标识，不对真实秘密计算可公开比对的摘要。
7. **URL**　按原 D1 校验，协议和主机小写，去默认端口与结尾斜杠，保留路径大小写和代理前缀。拒绝 URL 用户信息、查询、片段、路径回退及重复 API 前缀。模型根限定为管理根对应的 `/v1`。示例内网 HTTP 仅可在获准受保护网络使用，默认拒绝未授权明文传输。

# 14. Transaction Contract

## 14.1 Transaction Boundary

`T0` 为每个本地事务第一次业务修改前的完整受管行和修订号。含密文的事务前态只由受控数据库事务或加密恢复存储持有，验收证据只有脱敏摘要。单次本地事务覆盖预约行、当前任务或步骤、同次绑定及审计意图。远端 API、模型调用、网络等待和先前已提交步骤排除在该事务外。每条同步记录独立提交，整批 incomplete 时保留已核验记录。

## 14.2 Commit Order

| 序号 | 动作                                                                       | 崩溃后的判断                                   |
| ---- | -------------------------------------------------------------------------- | ---------------------------------------------- |
| TX1  | 幂等查重，核对未消费计划和版本，写 R 与 T、抢占资源                        | 未提交则无新任务，已提交可按原键找回           |
| TX2  | 固定远端意图、期望对象、beforeHash、租约和 SUBMITTED，再发起唯一一次写请求 | SUBMITTED 但无终态一律先核对                   |
| TX3  | 验证归属，立即封装一次性凭据，在同一事务提交绑定、密文、远端 ID 和 APPLIED | 不完整绑定不得标记可用。若值丢失则冻结本次对象 |
| TX4  | 按对象回读，提交 afterHash、VERIFIED 或差异和脱敏结果                      | 已有 ID 先复读，禁止重发创建                   |
| TX5  | 计算任务结果、写审计状态、释放租约                                         | 重入只重算汇总，不再产生业务写入               |

同一计划只能消费一次。资源锁按 G → K → U → S → B 顺序取得，无关分支完成即释放。租期 90 秒，每 30 秒续租。数据库服务器时钟为准，提交条件含当前 owner、fence 和 rev。竞争者返回 409 `RESOURCE_BUSY`。租约过期只可接管检查，存在未结意图时不得再次提交写入。单次外部调用使用现有实例超时配置。仅 GET 和只读核验在网络超时、429 或 5xx 时最多重试两次，延迟 1 秒、3 秒，Retry-After 更长时按其指示延后任务。写入及计费探测不自动重试。

## 14.3 Failure Atomicity

本地未提交事务失败后要求 `afterRollback(managedRows)=T0`，失败审计记录放在独立事务。远端成功后发生本地故障时，返回 `UNKNOWN` 并保存已知意图，绝不声称远端已回滚。远端明确无修改且有可验证证据时才能由新预检重试。若只知道“当前查不到”且仍可能在途，继续保持 UNKNOWN。原生默认设置无条件版本写入能力时，写前复读、写后比对并记录残余竞态，禁止循环覆盖。

## 14.4 Rollback Failure

本地恢复失败返回 `ROLLBACK_FAILED`，冻结相关资源并保留 runId、stepKey、对象标识、T0 摘要、最后提交点、错误码和加密恢复副本引用。恢复副本在未核对完成前禁止删除。管理员先只读比对数据库事务状态及远端对象，按最后可信提交点恢复本地绑定，复核后才解除冻结。处置结案后按现有备份保留策略清理，不把凭据写入恢复报告。

# 15. Conflict Contract

| 冲突                              | 检测                                      | 默认行为                 | 错误                                        | 本次冲突对象的后续写入 |
| --------------------------------- | ----------------------------------------- | ------------------------ | ------------------------------------------- | ---------------------- |
| 同名不同身份、同邮箱多人          | 稳定 ID 和现有映射矛盾                    | BLOCK，保留历史          | IDENTITY_UNVERIFIED / USER_CONFLICT         | 0                      |
| 同一资源不同任务                  | 租约或唯一约束                            | 复读结果或 409           | RESOURCE_BUSY                               | 0                      |
| 同键不同请求                      | requestHash 不同                          | 409                      | IDEMPOTENCY_CONFLICT                        | 0                      |
| 同一计划过期、被消费或配置改变    | 计划校验未通过                            | 409，重新预检            | PLAN_STALE                                  | 0                      |
| 已有 Token 同名无归属             | 未找到本次创建证据                        | PRESERVE                 | TOKEN_CONFLICT                              | 0                      |
| 人工模型同名或人工默认项          | 无归属或前值不相同                        | 对受影响项 BLOCK         | MODEL_DRIFT / DEFAULT_DRIFT                 | 0                      |
| 无 Owner 或 Key 范围不明确        | 角色与策略核验                            | 只阻断 Key               | WAIT_OWNER / KEY_SCOPE_REQUIRED             | 0                      |
| 目标非个人空间                    | 主空间 0、他人业务成员、当前 ID 不符      | 阻断该空间               | WAIT_SPACE / SHARED_SPACE / TARGET_MISMATCH | 0                      |
| 受管资源消失或密文缺失            | 已有绑定但远端缺失或值不可用              | 不按首次创建处理         | RESOURCE_MISSING / SECRET_LOST              | 0                      |
| 部署冻结或管理关闭                | D1 写入许可失败                           | 冻结 WeKnora 写入        | WK_WRITE_BLOCKED                            | 0                      |
| 工号或邮箱相对绑定时变化          | 比对已保存的 WeKnora 用户名和 emailAtBind | PRESERVE，不改远端用户名 | USER_CONFLICT                               | 0                      |
| 管理接口 id 缺失或等于 owner/name | 身份行未核验                              | 不建用户、不发 Key       | IDENTITY_UNVERIFIED                         | 0                      |

# 16. Compatibility / Migration

## 16.1 Existing State

保留 `enterprisePortalAgentGrantOperations`、`enterprisePortalAgentGrantExpertItems`、`enterprisePortalWeKnoraInstances`、`enterprisePortalWeKnoraCapabilityChecks`。原 `POST /api/enterpriseAppPortal/agentGrants/applications/:appCode/grants`、原操作查询和原对账继续使用原 Schema 和权限。原用户页无新增必填属性。

## 16.2 Migration

**Detect**　检查真实迁移历史、列、约束及已有 D1 标识。**Adopt**　同名且结构一致则复用，不兼容直接退出。**Migrate**　在 P `database/migrations/enterprise_app_portal_202612040001_weknora_d1_fix.ts` 之后追加，迁移过程只改本地结构。**Preserve**　开启人工同步，逐页核验授权，补录未开户员工。每次新写入前做单人复核。不新增定时全量授权任务。第 17.5 节的 24 小时只复用已成功的模型验证证据，不是授权调度。同步失败不回写 Casdoor。**Remove**　回退仅关闭新入口，保留数据、密文、审计、备份和历史迁移。禁止自动 down 删表。

## 16.3 Unknown Ownership

历史操作、同名对象、邮件地址、显示名都不能单独证明 Key 归属。来源未知标记冲突并保留。若历史另有凭据系统，先在可核对的权威渠道完成归属登记，不在本期提供任意 Key 导入或取回功能。已停用凭据不可因补齐而自动重开。

# 17. External Dependency Contract

## 17.1 固定源码和现场版本

以下 SHA 为适配依据。真实环境记录构建 SHA 或镜像不可变 digest，不以标签代替。无法取得真实版本或下列请求、权限、响应验证不通过时，相关外部写入保持关闭，真实验收记 BLOCKED，继续完成无依赖测试。

| 组件                        | 不可变依据                                                                                                                                                                                                        | 边界与离线行为                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Portal、Casdoor、Octop 适配 | [smc-copilot/nocobase](https://github.com/smc-copilot/nocobase/tree/ba27ffacc6e84ef0924021103adb004ca42502f7) `ba27ffacc6e84ef0924021103adb004ca42502f7`                                                          | Casdoor、Octop 部署版本从授权环境读取。沿用原客户端，禁止替换认证链。断连只保留本地历史 |
| NEW-API                     | [QuantumNous/new-api](https://github.com/QuantumNous/new-api/blob/65e80c796ab47c42e0e37a27fddf6bf21c6f6b11/controller/token.go#L299) `65e80c796ab47c42e0e37a27fddf6bf21c6f6b11`                                   | 仅参考适配版本。失败时阻止依赖个人 Key 的用途，不使用管理 Key 代替                      |
| Nodeskclaw                  | [成员凭据设计来源](https://github.com/loudon84/nodeskclaw/blob/469ae3b28fb2a5ce3449f10148c9a4a6176b89b9/nodeskclaw-backend/app/services/model_provider/new_api.py#L89) `469ae3b28fb2a5ce3449f10148c9a4a6176b89b9` | 仅参考附件第 3 章，运行依赖和登录请求均为 0                                             |
| WeKnora                     | [Tencent/WeKnora v0.9.0](https://github.com/Tencent/WeKnora/tree/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7) `f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7`                                                             | 按冻结的 D1 部署访问。断连不清空本地绑定，禁止切往其他实例                              |

## 17.2 Casdoor 与 Octop

员工资格只检查授权页上当前应用的有效授权。WeKnora 写入使用该应用 binding 中的 `weknoraInstanceId`；binding 缺少该值时返回 `WK_INSTANCE_UNBOUND`，不调用 WeKnora。不要求另一份 WeKnora 应用授权。把现有 20 页限制改为按可信总数或结束标志完整遍历，每页 100。出现重复分页、总数矛盾、超时或外部错误时返回 `SYNC_INCOMPLETE`。结果按管理接口 `id` 去重。来源同时存在时按 direct、inherited 分别记录，不能判定来源则记 unknown，资格仍由当前应用的 Enforce 决定。读取用户时保留原始 `id`、`employeeNo` 和 `properties.employeeNo`，禁止在 `id` 缺失时用 `owner/name` 填成已核验主键。

沿用 `bearer_env` 或 `password_login_env` 实例授权。组合调用保留 `CREATE_USER_AND_INSTALL` 和 `INSTALL_ONLY`。原新用户服务使用 `create_default_expert=false`，所选模板随后安装，默认专家按原有可选元数据语义传递，不新造远端默认写入。已有用户按 `publishedExpertId` 判断是否已装。遇到原 `OUTCOME_UNKNOWN` 映射本任务 UNKNOWN。新服务在首次 Octop 写入前持久关联原 operationId，不能仅凭返回时间推断关联。

## 17.3 NEW-API 合同

| 顺序 | 后端请求                                                        | 强制解析和结果                                                                                                                                                                                                                                                                   |
| ---- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 已绑时 `GET /api/token/:id`，新发前 `GET /api/user/self/groups` | 管理客户端使用受控管理凭据和匹配的 New-Api-User。检查状态、组、有效期和归属。tokenPolicy.group 不在当前分组列表中时返回 `GROUP_MISSING`，不回退到名为 default 的分组                                                                                                             |
| 2    | `GET /api/token/search`                                         | 按持久化的受管名称分页精确查重，同名但无创建证据直接阻断                                                                                                                                                                                                                         |
| 3    | `POST /api/token/`                                              | 只发 name、group=tokenPolicy.group、策略映射的 unlimited_quota、remain_quota、expired_time、model_limits_enabled=true、model_limits。expired_time 是签发时刻加正整数天数的 Unix 秒，不发送 -1。模型限制按 allowedModels 逗号连接，且必须包含四个用途名。检查 HTTP 及业务 success |
| 4    | 根据本次成功回执核对唯一 ID 并接收本次签发值                    | 参考版可能只返回 success，此时按本次意图和已记录的签发主体、时间、查重及唯一结果核验。仅受管签发服务可以为本次已确认的新 ID 完成原生签发取值。归属无法证明时禁止取值或另发                                                                                                       |
| 5    | `GET {NEW_API_MODEL_BASE_URL}/models`                           | 仅员工 Key。读取 data[].id 精确去重并保存目录。空目录记 MODEL_MISSING，保留凭据。管理凭据不得进入模型请求                                                                                                                                                                        |
| 6    | 已启用且已确认的能力验证                                        | 只用合成输入。先调用网关验证能力，再用已保存的 WeKnora 模型完成原生向下游的验证。两次结果分开记录                                                                                                                                                                                |

本配置的 Token 在 NEW-API 归签发账号，员工计量通过 tokenId 关联，余额和签发数量上限仍受签发账号约束。允许显式 `unlimited=true` 且 `quota=0`。四个用途名必须写在 allowedModels 里，系统不自动追加，也不把空清单当成不限制。策略不完整时返回 `ISSUE_POLICY_BLOCKED`。没有 Portal 创建证据的同名 Token 返回 `TOKEN_CONFLICT`，不导入、不重发。探测关闭或模型步骤不可执行时不新发 Key。

## 17.4 WeKnora 账号、个人空间和 Key

以下路径相对规范化后的 `/api/v1`。每个远端写入调用现有 `assertRemoteWriteAllowedFor`、`beginRemoteWrite` 并在 finally 释放许可。只扩展固定类型的原生方法。管理会话存在于本次后端客户端内存中。

| 请求                                                 | 输入与验证                                                                                                                       | 输出与异常                                                                                                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                   | email 取 WEKNORA_API_USERNAME，password 从秘密引用解析                                                                           | 登录返回会话仅供受控服务端调用。失败停止依赖写，不返回密码或 Token                                                                              |
| `GET /system/admin/users`                            | 按 offset、limit、has_more 遍历。先核对已绑 UID，再查工号与目录邮箱。工号去边缘空白并保留大小写，邮箱去边缘空白并按小写比较      | 工号和邮箱都唯一一致且无他人绑定才复用。与已保存用户名或 emailAtBind 不一致时返回 `USER_CONFLICT`，不改远端用户名                               |
| `POST /system/admin/users/create`                    | 仅 username、email。username 是工号，email 是目录邮箱。缺任一字段、工号不唯一或人员未核验时不得提交                              | 201 新增，200 已存在，409 冲突。核验 user.id 和 user.tenant_id。丢弃 generated_password，不以管理员身份代员工登录，不用 Casdoor `name` 顶替工号 |
| `GET /tenants/current` 与 `GET /tenants/:id/members` | 仅使用获准的目标空间上下文。检查员工是该个人空间 Owner、无其他普通业务成员。仅允许已登记的专用服务操作者额外存在                 | 主空间缺失按第 17.4.1 节区分新老员工。无法证明个人归属或空间有他人则拒写。禁止 `POST /tenants` 和成员写操作                                     |
| `GET /tenants/:id/api-keys`                          | 仅具备 Owner 的合法操作主体可核验已绑定 Key 元数据。没有 Owner 时优先返回 WAIT_OWNER                                             | 只校验已绑定 ID 的范围、状态及有效期。显示历史状态和当前待授权原因                                                                              |
| `POST /tenants/:id/api-keys`                         | 实际 Owner，固定 full_access=false、capabilities=["retrieve"]、有序授权的 knowledge_base_ids、expires_at_unix 和本次唯一受管名称 | 201 后只处理 data.id 与一次性 data.token，立即密封。若响应丢失或密文不可恢复，不盲发。不得以管理员跨空间访问能力替代 Owner                      |

**个人空间决策。** 仅有跨空间 Admin 时，界面显示“空间 Key 待 Owner 授权”，不触发创建第二空间、替员工登录、提升角色或写入临时全权限 Key。若已具备模型管理权限，四个用途继续执行。Owner 在外部完成合法授权并提供已登记的服务主体引用后，管理员重新预检并重试该步骤。无 Owner 途径时长期保持 PARTIAL，不能伪造完成。

[空间角色解析](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/middleware/auth.go#L768)和[原生 Key 路由](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/router/routes_auth_tenant.go#L104)为该规则依据。[原生检索范围判断](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/types/tenant_api_key.go#L322)说明空知识库列表允许该空间内全部知识库，只有显式 dedicated 策略才可使用空列表。后续如直连内置 MCP，需要独立端点 Token，本期不签发、不发布、不写 Octop。

### 17.4.1 注册默认空间的判定表

| 原生结果                                       | Portal 动作                                                   | 结果和恢复                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 新建 201，user.id 唯一且 tenant_id 非零        | 先保存 U，再核实目标空间、原生 Owner 和有效成员。确认后才写 S | 只允许 `targetTenantId=homeTenantId`。模型与空间 Key 分别核权                                   |
| 新建 201 已有 UID，tenant_id 为 0 或缺失       | 保存 U，按该 UID 只读复查一次。复查取得非零 ID 时转入第一行   | 复查仍空标记 `PERSONAL_SPACE_MISSING`。禁止再次创建用户或空间。管理员在原系统处理后点“重新核验” |
| 原生返回 200 或发现历史用户                    | 以上次绑定或核实后的已有 UID 为准，仅回读原个人空间           | 原生设置不追溯推断老账号。老用户无空间为 `WAIT_SPACE`，不得自动转入共享空间                     |
| 成员列表不完整或无法证明员工为 Owner           | 仅保留 UID、已观测主空间及错误。不得写模型或 Key              | 成员事实未知标记 `SPACE_UNVERIFIED`，已确认存在其他普通成员标记 `SHARED_SPACE`                  |
| 员工是 Owner，Portal 服务主体有 Admin 无 Owner | 保留员工空间，模型分支继续                                    | 空间 Key 为 `WAIT_OWNER`，不得通过修改角色或代员工登录消除状态                                  |
| 服务主体同时缺 Admin 和 Owner                  | 账户绑定保留，不创建第二空间                                  | 空间 Key 为 `WAIT_OWNER`，模型为 `MODEL_ROLE_DENIED`。按步骤展示两个原因                        |

验收时记录系统设置变更前后的非敏感摘要，并验证同一员工首次通过既有 Casdoor 登录后仍关联同一个 WeKnora UID 和主空间，不产生第二个账号或第二个个人空间。若系统管理路由在实际版本拒绝开户，保留原生错误并返回 `WK_CREATE_DENIED`，不切换到公开注册。

## 17.5 模型配置与可执行验证

| 用途与环境值                   | 类型与默认字段                                    | 网关调用与最小判据                                                                                    |
| ------------------------------ | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| chat · deepseek-flash          | KnowledgeQA → chat_model_id                       | `/v1/chat/completions`，测试要求回传固定短语 PORTAL_OK，去边缘空白后精确匹配                          |
| vision · deepseek-flash        | 已证实可图文的 KnowledgeQA 或 VLLM → vlm_model_id | 图文请求输入仅图片包含的 6 位数字，问题不含答案。返回值提取到的唯一六位数字匹配图片                   |
| embedding · qwen3-vl-embedding | Embedding → embedding_model_id                    | `/v1/embeddings` 对两条合成文本返回两个非空有限数值向量且维数 d 相等，配置 dimension=d                |
| rerank · qwen3.7-text-rerank   | Rerank → rerank_model_id                          | `/v1/rerank` 输入查询“采购订单”及两条候选“采购订单”“天气预报”。索引合法无重复，分数有限，首位索引为 0 |

1. chat 与 vision 的配置名相同，并且图文测试通过时，首次配置复用同一个支持视觉的 KnowledgeQA，两个默认 ID 都指向它。两个配置名不同时，即使图文通过也建成两条模型，不共用。若已有不支持视觉的受管会话配置，保留原记录，视觉验证通过后建立独立 VLLM。若既有会话模型系人工创建，禁止改写。名称相同但图文调用失败时只配置会话，视觉项失败，并且不把该会话模型标成支持视觉。
2. `GET /models` 对比原生 ID 和受管字段。仅缺项调用 `POST /models`。提交 `name` 为上游 ID，`display_name` 为带受管短标识的用途名，`source=remote`，`type` 按表。`parameters` 含 `provider=generic`、`base_url=NEW_API_MODEL_BASE_URL`、`api_key` 在后端临时解析员工 Key，视觉按验证设置 `supports_vision`，向量填写 `embedding_parameters.dimension`。存储返回的 `data.id`。需确认 WeKnora 端的秘密存储和传输受保护。
3. `POST /models/:id/debug` 使用 multipart 的 input、图片 file 或重排 documents JSON 数组。通过 WeKnora 的实际调用核对结果及网关 tokenId，不输出请求头、原始调试详情或凭据。首次探测产生的调用次数在确认页列出。相同 employee、gateway、group、model、用途、secretVersion、配置版本、WeKnora 模型 ID 的成功验证在 24 小时内可复用，任一变化立即失效。未获探测许可且没有同版本有效证据时，模型步骤为 `PROBE_DISABLED`，不新发员工模型 Key，不写默认项。已有同版本成功证据时只复用该证据，不发起新的计费调用。禁止以 active 状态代替成功。
4. 在同一空间取 `GET /tenants/kv/default-settings` 的 data，保留完整对象。仅合并通过核验且属于本次管理的用途字段。再次 GET 的全量摘要与 T0 不同则不提交。存在差异才 `PUT /tenants/kv/default-settings`，完整提交并再次 GET。`utility_model_id`、`asr_model_id` 和未受管值必须不变。出现不认识且无法保真的字段时停止 PUT。参见[默认值替换逻辑](https://github.com/Tencent/WeKnora/blob/f17ee8a8da901bd658a4cb25f40b5fd41adbfdd7/internal/handler/tenant_default_settings.go#L35)。
5. `configuredCount` 为已核实模型 ID 与原生默认字段一致的用途数量。`verifiedCount` 另要求当前版本能力和实际模型运行证据均有效。0 ≤ verifiedCount ≤ configuredCount ≤ 4。一个 ID 可以计入两个用途。未改变旧知识库的具体模型选择，不重建旧索引。

# 18. Security Contract

## 18.1 操作权限

| 动作         | 最低 Portal 权限，均同时校验应用范围                                                                               | 目标权限                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| I2 / I5      | agentGrants.read。无 WeKnora view 时不返回其资源细节                                                               | 只读本地                                                                                   |
| I1           | agentGrants.configure 与 Casdoor 设置 read                                                                         | 已批准的目录只读能力                                                                       |
| I3           | agentGrants.read 和新增 memberResources.preview                                                                    | 只读权限不足的项显示不可执行                                                               |
| I4           | agentGrants.configure 和新增 memberResources.execute。新签模型 Key 另需 memberResources.issueModelKey              | 对员工核对 Octop 资格，原安装按原管理授权                                                  |
| WeKnora 分步 | 已有 accounts / spaces / models 各按操作匹配并要求 grantExecution。空间 Key 另需新增 memberResources.issueSpaceKey | 独立应用资格，账号创建需系统管理权限，模型要求目标 Admin 或 Owner，空间 Key 要求实际 Owner |
| I6 / I7      | 执行权限加任务恢复权限，I7 重新检查所有待写动作                                                                    | 只执行仍授权的任务范围                                                                     |

新权限默认不分配给普通安装人员。无全局执行权时整单 403。已获执行权但缺分项权限时只阻断对应步骤。没有访问范围的运行 ID 返回 404。队列不继承早先权限快照，按保存的 actorId 与实时权限重新检查。

## 18.2 威胁、控制与验收

| 威胁                       | 控制                                                                                                                                   | 验收                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 路径穿越、符号链接         | 证据根限定，拒绝越界、链接和覆盖既有文件                                                                                               | A-SEC-004                       |
| 任意执行或未知依赖         | 固定适配器、固定命令参数和锁文件，不执行输入脚本，不接受任意主机                                                                       | A-CFG-003、A-SEC-004            |
| 凭据泄露                   | 复用 SecretsService.seal/open、登记密文存储，不重置 SECRETS_KEYS。绑定用途、部署、员工和版本。异常、审计、任务、页面、追踪只输出白名单 | A-SEC-003                       |
| 越权或撤权后继续执行       | 路由、任务、写前范围检查及 D1 冻结。撤回单一应用不得销毁其他来源仍使用的资源                                                           | A-SEC-001、A-SEC-002            |
| 不可信身份与跨员工数据泄漏 | 严格 DTO、服务端解析映射、稳定 ID 与当前空间核验，默认拒绝不明归属                                                                     | A-API-002、A-WKS-003、A-EVD-005 |
| 服务端错误写入             | 约束默认字段和秘密目标地址，不把模型 Key 写到人工、共享或全局配置                                                                      | A-MDL-003、A-DEF-003            |

# 19. Observability

事件阶段为 `ANALYZE / RESOLVE / FETCH / APPLY / CHECK / RECONCILE / FINISH`。每次至少记录 eventId、runId、parentRunId、actorId、脱敏 memberRef、appCode、部署标识、stepKey、stage、attempt、status、timestamp、durationMs、resultCode、errorCode、configRevision、fence。事件采用白名单，导出使用测试替代标识。单人轨迹可按 runId 关联 Octop 操作、Token ID 的脱敏代理、空间及模型映射。禁止明文密钥、Cookie、密码、原始认证头和完整请求响应。

每次结束输出创建、复用、跳过、受阻、失败和待核对计数。列表读取、预检与执行分别计数。区分 `remoteWrites`、`authCalls`、`probeCalls`、`octopWrites`、`issuedTokens`、`createdModels`。错误码和 nextAction 映射固定为 WAIT_OWNER → ASK_OWNER，身份矛盾 → RESOLVE_IDENTITY，UNKNOWN → RECHECK，配置或角色缺失 → FIX_CONFIG，原密码需重新输入 → REENTER，确认无远端副作用的暂时失败 → RETRY，已验证 → NONE。

# 20. Acceptance Design Standard

本章每张表的标题为该组用例的 Requirement Refs。每一行给出 Given、When、Then、Oracle 与取证命令。第 27 章唯一确定对应 test_id 和 evidence_id。`P` 为功能正向，`N` 为负向，`F` 为注入故障或恢复，`G` 为真实联调。共 78 条，全部必选。

**判定方法**　取本行 Oracle 单元格内的 JSON 对象为 expected。测试从数据库快照、原生服务回读、调用记录或 DOM 中独立产生 actual。对每个键进行类型和值的严格相等断言，缺键失败。多个输入分组逐一执行，未执行任一组失败。计数指用例隔离窗口内的增量，HashEq 指第 13 章定义的前后摘要相同，所有非预期业务写请求均额外断言为 0。`code` 表示指定失败步骤的业务码。测试框架命令退出码为 0 才可判 PASS，负向用例要求被测行为先按预期失败。

**共享夹具**　除行内的覆盖条件外，采用隔离测试库、固定服务器时钟、明确角色的合成管理员、两名拥有不同管理接口 id 的员工 A 和 B、两个 Octop 应用、同一网关、一个已绑定的 D1 实例。授权均通过。tokenPolicy 显式额度为测试值 10000、ttlDays=30，group 为 fixture-group 且签发账号分组包含该值，allowedModels 包含四个用途名。产品默认 allowModelProbe=false；除 A-CAT-004 外，本表正向用例打开探测模拟。合成个人空间初始只含员工 Owner，允许一名已登记且获准的服务操作者。测试模板 T1 为采购，T2 为销售。受控凭据测试使用不可用于任何真实系统的合成样本。真实验收另用第 26 章条件，禁止照搬夹具额度。

## REQ-MIG-001 · 增量建表与旧入口兼容

| Acceptance · 类型 | Given                                  | When                     | Then                                     | Oracle                                                                    | Evidence 命令 |
| ----------------- | -------------------------------------- | ------------------------ | ---------------------------------------- | ------------------------------------------------------------------------- | ------------- |
| A-MIG-001 · P     | v1.0 旧库含两条安装历史                | 执行新迁移两次           | 旧结果可查，八个集合结构固定             | `{"newCollections":8,"oldRows":2,"oldHashEq":true,"secondDDL":0}`         | C2            |
| A-MIG-002 · N     | 存在同名异构的 K 表                    | 执行迁移检查             | 不覆盖旧表                               | `{"code":"SCHEMA_CONFLICT","ddlWrites":0,"oldHashEq":true}`               | C2            |
| A-MIG-003 · F     | 数据库支持事务，首条 DDL 后注入失败    | 执行迁移并恢复           | 未完成版本不登记，按迁移器能力回滚或续迁 | `{"failedVersionRecorded":false,"oldHashEq":true,"resumedCollections":8}` | C2            |
| A-MIG-004 · P     | 新功能关闭，旧开户和已有账号安装各一例 | 调用原路由并打开旧用户页 | 原响应结构和共享组件行为不变             | `{"schemaEq":true,"newApiCalls":0,"newResourceCalls":0}`                  | C2            |

## REQ-SYN-001 · 授权用户台账与单人核验

| Acceptance · 类型 | Given                                                 | When                                    | Then                                  | Oracle                                                                    | Evidence 命令 |
| ----------------- | ----------------------------------------------------- | --------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------- | ------------- |
| A-SYN-001 · P     | 2001 名唯一授权员工，无开户记录，第 2001 人有继承授权 | 同步同一应用两次                        | 完整落库且不重开资源                  | `{"members":2001,"grants":2001,"lastInherited":true,"remoteWrites":0}`    | C3            |
| A-SYN-002 · N     | 第二页超时，原有 8 人                                 | 触发同步                                | 保留原关系，批次标为不完整            | `{"code":"SYNC_INCOMPLETE","revoked":0,"complete":false}`                 | C3            |
| A-SYN-003 · P     | 同人两个应用，A 的直接及继承授权并存                  | 移除 A 的直接授权并核验，再撤回继承权限 | 第一次仍有效，第二次只冻结 A          | `{"firstA":"ACTIVE","lastA":"REVOKED","lastB":"ACTIVE","deletedKeys":0}`  | C3            |
| A-SYN-004 · N     | 缺真实 subject，只能取得 owner/name                   | 同步再尝试发放                          | 可见待核验，不能签发                  | `{"identity":"UNVERIFIED","code":"IDENTITY_UNVERIFIED","issuedTokens":0}` | C3            |
| A-SYN-005 · P     | 目录为空、两人同名不同稳定 ID、原员工改名三组         | 逐组同步                                | 空集合不误清退，冲突隔离，改名保留 ID | `{"emptyCreated":0,"ambiguousBound":0,"renamedIdEq":true}`                | C3            |

## REQ-CFG-001 · 环境变量与实例解析

| Acceptance · 类型 | Given                                    | When                 | Then                               | Oracle                                                                                  | Evidence 命令 |
| ----------------- | ---------------------------------------- | -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------- | ------------- |
| A-CFG-001 · P     | 11 个示例字段用合成秘密填充，已绑定 D1   | 加载服务端配置       | 管理、模型、WeKnora 路径无重复前缀 | `{"vars":11,"modelPath":"/v1/models","loginPath":"/api/v1/auth/login","secretInDto":0}` | C3            |
| A-CFG-002 · N     | 缺网关管理引用或 WeKnora 登录邮箱        | 逐组预检首次开户     | 仅缺项分支受阻                     | `{"code":"CONFIG_MISSING","blockedBranchWrites":0,"legacyAvailable":true}`              | C3            |
| A-CFG-003 · N     | 目标地址漂移、地址未获准、实例被冻结三组 | 提交匹配原实例的计划 | 不转向未授权目标                   | `{"wrongHostRequests":0,"wkWrites":0,"detected":3}`                                     | C3            |
| A-CFG-004 · F     | 已预检的配置版本发生改变                 | 用原计划提交         | 失效并要求重新预检                 | `{"http":409,"code":"PLAN_STALE","remoteWrites":0}`                                     | C3            |

## REQ-SEC-001 · 操作者、员工和服务身份分离

| Acceptance · 类型 | Given                                        | When                                 | Then                             | Oracle                                                                | Evidence 命令 |
| ----------------- | -------------------------------------------- | ------------------------------------ | -------------------------------- | --------------------------------------------------------------------- | ------------- |
| A-SEC-001 · N     | 仅具旧安装权限的操作者，另有不可见任务       | 调用 I4 并查询越权任务               | 阻断执行且不透露任务             | `{"applyHttp":403,"detailHttp":404,"remoteWrites":0}`                 | C3            |
| A-SEC-002 · F     | 开户已核验，员工在发放前已撤权               | 启动下一步                           | 冻结后续操作，保留账号           | `{"code":"ACCESS_REVOKED","issuedTokens":0,"accountPreserved":true}`  | C3            |
| A-SEC-003 · N     | 注入唯一测试秘密，模拟成功和异常响应         | 检查页面、网络响应、审计、任务和证据 | 无敏感值，错误绑定上下文不可解密 | `{"leakHits":0,"wrongContextOpens":0,"validRoundTrip":true}`          | C3            |
| A-SEC-004 · N     | 证据路径为越界路径、符号链接，输入含执行指令 | 尝试写证据及提交非法字段             | 只允许约定的结构和根目录         | `{"outsideWrites":0,"executedInput":0,"rejected":3}`                  | C3            |
| A-SEC-005 · N     | 有旧绑定但环境无法解密                       | 执行补齐                             | 保留原绑定并停止签发             | `{"code":"SECRET_UNAVAILABLE","issuedTokens":0,"sealedBytesEq":true}` | C3            |

## REQ-API-001 · 预检、提交和结果查询

| Acceptance · 类型 | Given                                                         | When                            | Then                           | Oracle                                                               | Evidence 命令 |
| ----------------- | ------------------------------------------------------------- | ------------------------------- | ------------------------------ | -------------------------------------------------------------------- | ------------- |
| A-API-001 · P     | 有权限且无旧资源                                              | 分别预检两种 Intent，再读取列表 | 列出计划及缺项，无业务写或计费 | `{"http":200,"remoteWrites":0,"probeCalls":0,"listExternalCalls":0}` | C3            |
| A-API-002 · N     | 提交额外 Key、URL、tenantId、重复员工字段或资源模式附带 grant | 按五个样本分别调用              | 全量拒绝，禁止物化任务         | `{"http":400,"code":"INVALID_INPUT","accepted":0,"remoteWrites":0}`  | C3            |
| A-API-003 · P     | 同一有效计划，同一幂等键重复两次                              | 并发提交相同意图                | 返回同一任务并只消费一次       | `{"http":202,"runIds":1,"consumptions":1}`                           | C3            |
| A-API-004 · N     | 同键变更选择，另取计划在签发后第 300 秒提交                   | 逐例执行                        | 均拒绝新增执行                 | `{"conflicts":2,"extraRuns":0,"extraWrites":0}`                      | C3            |
| A-API-005 · P     | 范围内 101 条摘要，页大小 100，已知任务 ID                    | 请求第二页与任务详情            | 只返回本页及已授权任务         | `{"items":1,"total":101,"detailHttp":200,"externalCalls":0}`         | C3            |

## REQ-UI-001 · 授权页的两种操作模式

| Acceptance · 类型 | Given                            | When                           | Then                       | Oracle                                                                                     | Evidence 命令 |
| ----------------- | -------------------------------- | ------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------ | ------------- |
| A-UI-001 · P      | 老用户所有模板已装，缺员工 Key   | 打开补齐并提交                 | 不需要新模板，保留默认专家 | `{"canFill":true,"mode":"resourcesOnly","octopWrites":0,"defaultEq":true}`                 | C4            |
| A-UI-002 · N      | A 请求未回时切换员工 B，A 后返回 | 渲染结果抽屉                   | 不串用户，关闭后停止轮询   | `{"visibleMember":"B","staleRendered":0,"pollsAfterClose":0}`                              | C4            |
| A-UI-003 · P      | 具权限的新用户，有两个未装模板   | 打开组合弹窗再取消同步选项提交 | 原安装流程仍能独立执行     | `{"initialChecked":true,"legacyCalls":1,"initCalls":0}`                                    | C4            |
| A-UI-004 · P      | Key 待 Owner 且四用途通过        | 查看摘要并展开结果             | 给出授权动作和独立模型计数 | `{"verifiedCount":4,"nextAction":"ASK_OWNER","showAllSuccess":false,"mcpConnected":false}` | C4            |

## REQ-OCT-001 · 复用 Octop 开户和增装

| Acceptance · 类型 | Given                                        | When               | Then                                                          | Oracle                                                                             | Evidence 命令 |
| ----------------- | -------------------------------------------- | ------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------- |
| A-OCT-001 · P     | 新用户选 T1、T2 且 T1 为默认元数据           | 执行组合提交       | 只开户一次，沿用原安装次序                                    | `{"createdAccounts":1,"installed":2,"defaultMeta":"T1","operationLinked":true}`    | C3            |
| A-OCT-002 · P     | 已有采购模板 T1，选 T1、T2、T2               | 提交并重复补齐     | 新增一位销售专家，无默认写入                                  | `{"createdAccounts":0,"installed":1,"defaultWrites":0,"secondInstalls":0}`         | C3            |
| A-OCT-003 · N     | 老用户指定默认模板、账号歧义、空模板安装三组 | 提交组合模式       | 分别拒绝且无写入                                              | `{"rejected":3,"octopWrites":0,"issuedTokens":0}`                                  | C3            |
| A-OCT-004 · F     | Octop 收到创建后响应中断                     | 重新进入并对账     | 不重放 Octop 开户。WeKnora 账号和空间核验不受这次未知结果阻断 | `{"initialStatus":"UNKNOWN","createCalls":1,"replayedOctopCreates":0}`             | C3            |
| A-OCT-005 · F     | 账号已确认，两个模板中一个明确失败           | 继续资源分支再重试 | 保留成功模板，仅补失败模板                                    | `{"firstStatus":"PARTIAL","goodInstallCalls":1,"failedRetryCalls":1,"keyCount":1}` | C3            |

## REQ-KEY-001 · NEW-API 员工 Key 的首次签发与复用

| Acceptance · 类型 | Given                                                                                 | When                     | Then                                   | Oracle                                                                                       | Evidence 命令 |
| ----------------- | ------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------- | -------------------------------------------------------------------------------------------- | ------------- |
| A-KEY-001 · P     | 无 K，模型步骤可执行，策略分组为 fixture-group 且签发账号含该分组，创建仅返回 success | 首次发放后再执行         | 核对唯一 Token ID、加密并复用          | `{"issuedTokens":1,"group":"fixture-group","bindings":1,"plaintextRows":0,"secondIssues":0}` | C3            |
| A-KEY-002 · N     | 策略分组不在签发账号分组中、未设 tokenPolicy、超过账号签发上限三组                    | 尝试发放                 | 保留可说明的失败原因，不回退到 default | `{"blocked":3,"createdTokens":0,"fallbackCalls":0}`                                          | C3            |
| A-KEY-003 · N     | 同名无归属、已有禁用 Token 或远端删除                                                 | 补齐                     | 不认领也不自动重开                     | `{"unknownClaims":0,"issuedTokens":0,"deletedBindings":0}`                                   | C3            |
| A-KEY-004 · F     | 网关收到创建请求但响应丢失                                                            | 重启后重试               | 只核验，未证明归属前不取值             | `{"initialStatus":"UNKNOWN","createCalls":1,"unverifiedKeyReads":0}`                         | C3            |
| A-KEY-005 · P     | 同一员工、两个 Octop、同一网关并发                                                    | 两任务完成或核验后再补齐 | 只有一枚当前受管 Key                   | `{"activeKeys":1,"externalIssues":1,"grants":2}`                                             | C3            |

## REQ-CAT-001 · 员工目录与四个用途解析

| Acceptance · 类型 | Given                                       | When                     | Then                                     | Oracle                                                                                            | Evidence 命令 |
| ----------------- | ------------------------------------------- | ------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------- |
| A-CAT-001 · P     | 目录返回三个目标 ID 和一个重复项            | 以员工 Key 刷新          | 目录去重，四个用途独立                   | `{"uniqueModels":3,"roles":4,"adminOnModelPlane":0}`                                              | C3            |
| A-CAT-002 · N     | 员工目录为空或缺重排名称                    | 重新发现                 | Key 不变，无错误降级                     | `{"code":"MODEL_MISSING","reissue":0,"fallbackModel":0}`                                          | C3            |
| A-CAT-003 · F     | 目录有 deepseek-flash，图文测试返回错误数字 | 完成本次初始化           | 视觉未就绪，会话可继续                   | `{"visionVerified":false,"chatVerified":true,"visionDefaultWrites":0}`                            | C3            |
| A-CAT-004 · N     | 禁用计费探测且无同版证据                    | 执行本次初始化           | 模型步骤受阻，不新发 Key，无推理费       | `{"code":"PROBE_DISABLED","probeCalls":0,"verifiedCount":0,"issuedTokens":0}`                     | C3            |
| A-CAT-005 · P     | 向量维度 1024，另有重排索引越界样本         | 核验并于 24 小时边界刷新 | 保存真实维度，非法结果失败，过期重新验证 | `{"dimension":1024,"badRankVerified":false,"beforeExpiryRepeat":0,"expiredEvidenceReused":false}` | C3            |

## REQ-USR-001 · WeKnora 账号创建与原有身份绑定

| Acceptance · 类型 | Given                                                      | When                                     | Then                                                   | Oracle                                                                                                      | Evidence 命令 |
| ----------------- | ---------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------- |
| A-USR-001 · P     | 无绑定且远端无用户，原生 create_personal                   | 以管理身份创建                           | 读回 UID 和主空间，丢弃随机密码                        | `{"httpNative":201,"bindings":1,"storedPasswords":0,"explicitTenantCreates":0}`                             | C3            |
| A-USR-002 · P     | 稳定身份、邮箱和用户名唯一匹配，原生返回 200               | 重复核验                                 | 复用同一 UID，不创建第二个账号                         | `{"distinctUids":1,"newAccounts":0,"bindingOwnerEq":true}`                                                  | C3            |
| A-USR-003 · N     | 同邮箱异名、两个 ID 冲突、原生 409、已禁用四组             | 提交账号初始化                           | 不错误换绑，不写空间                                   | `{"blocked":4,"rebinds":0,"spaceWrites":0}`                                                                 | C3            |
| A-USR-004 · N     | 缺工号、缺邮箱、binding 无 weknoraInstanceId 三组          | 执行组合任务                             | 三组都不创建 WeKnora 用户，Octop 结果保留              | `{"blocked":3,"userPosts":0,"octopKept":true}`                                                              | C3            |
| A-USR-005 · P     | 系统设置 create_personal、仅限邀请注册、员工自助建空间关闭 | 后台用系统管理接口新增一名测试用户并核验 | 原生自动产生唯一主空间，员工本人为 Owner，全局配置不变 | `{"newUids":1,"personalSpaces":1,"employeeRole":"owner","portalTenantPosts":0,"settingsHashEq":true}`       | C3            |
| A-USR-006 · F     | 后台新增已返回 201 但 tenant_id 缺失或为 0                 | 保存 UID 后只读回查一次仍无主空间        | 标记开户策略异常，不重新开户、不补建空间               | `{"code":"PERSONAL_SPACE_MISSING","userBound":true,"secondAccountPosts":0,"spaceWrites":0,"modelWrites":0}` | C3            |

## REQ-WKS-001 · 保留员工个人空间

| Acceptance · 类型 | Given                                                      | When                    | Then                                     | Oracle                                                                            | Evidence 命令 |
| ----------------- | ---------------------------------------------------------- | ----------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- | ------------- |
| A-WKS-001 · P     | 个人空间 ID 大于 JS 安全整数，员工是 Owner                 | 读取绑定与实际上下文    | 无损保留原 ID                            | `{"targetId":"9007199254740993","homeEq":true,"explicitTenantCreates":0}`         | C3            |
| A-WKS-002 · N     | tenantless 返回 0                                          | 执行空间核验            | 只保留账号，不生成第二空间               | `{"code":"WAIT_SPACE","userBound":true,"spaceWrites":0}`                          | C3            |
| A-WKS-003 · N     | 其他员工是成员，或 current 指向管理员空间                  | 执行模型和 Key 写前核验 | 两个场景均禁止写入                       | `{"blocked":2,"keyWrites":0,"modelWrites":0,"memberWrites":0}`                    | C3            |
| A-WKS-004 · P     | 员工个人空间可核验，管理主体仅为 Admin                     | 执行全部分支            | 保留原空间及 Owner，模型可继续           | `{"homeEq":true,"ownerEq":true,"modelBranchRuns":1,"extraSpaces":0}`              | C3            |
| A-WKS-005 · N     | 历史员工在策略生效前创建，没有个人空间，或已有非个人主空间 | 执行独立补齐            | 原账号保留，不以新策略追溯创建或另选空间 | `{"accountCreates":0,"tenantCreates":0,"ownerChanges":0,"writesToSharedSpace":0}` | C3            |

## REQ-WKY-001 · 空间 API Key 与连接准备

| Acceptance · 类型 | Given                                            | When                 | Then                           | Oracle                                                                                                   | Evidence 命令 |
| ----------------- | ------------------------------------------------ | -------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------- |
| A-WKY-001 · P     | 经批准的实际 Owner、明确检索策略                 | 签发并再次执行       | 仅一个受限 Key，保存受保护引用 | `{"issued":1,"fullAccess":false,"capability":"retrieve","sealed":true,"mcpWrites":0}`                    | C3            |
| A-WKY-002 · N     | 无 Owner 但具模型 Admin，后续具备合规 Owner 授权 | 先执行，再仅重试 Key | 首次待 Owner，二次不重做模型   | `{"firstCode":"WAIT_OWNER","firstStatus":"PARTIAL","firstVerified":4,"secondModels":0,"secondIssued":1}` | C3            |
| A-WKY-003 · N     | selected 策略为空，或未给 keyPolicy              | 提交空间步骤         | 不得意外开放全部知识库         | `{"code":"KEY_SCOPE_REQUIRED","keyWrites":0}`                                                            | C3            |
| A-WKY-004 · F     | 签发成功后一次性秘密丢失                         | 再次补齐并对账       | 冻结丢失记录，不产生第二枚     | `{"code":"SECRET_LOST","createCalls":1,"usable":false}`                                                  | C3            |

## REQ-MDL-001 · WeKnora 四用途模型写入与实测

| Acceptance · 类型 | Given                                        | When               | Then                               | Oracle                                                                     | Evidence 命令 |
| ----------------- | -------------------------------------------- | ------------------ | ---------------------------------- | -------------------------------------------------------------------------- | ------------- |
| A-MDL-001 · P     | 三种名称且图文通过，全新个人空间             | 创建模型并回读     | 会话和视觉复用，向量维度等于实测值 | `{"createdModels":3,"roleIds":4,"chatVisionIdEq":true,"dimensionEq":true}` | C3            |
| A-MDL-002 · P     | 不同视觉别名且图文通过                       | 配置并重复提交     | 创建四条，复用后无写入             | `{"createdModels":4,"visionType":"VLLM","secondWrites":0}`                 | C3            |
| A-MDL-003 · N     | 人工同名模型、个人密钥版本不符、只读角色三组 | 预检和执行         | 保留人工值，拒绝越权               | `{"blocked":3,"manualHashEq":true,"wrongTargetSecrets":0}`                 | C3            |
| A-MDL-004 · F     | 第二个模型创建成功后调试失败                 | 重试并回读         | 只重验失败项，不能重复创建         | `{"createdForSlot":1,"reusedId":true,"badDefaultWrites":0}`                | C3            |
| A-MDL-005 · N     | 部署关闭 D1 管理，或冻结写许可               | 在模型写前切换配置 | 不追加任何模型写入                 | `{"code":"WK_WRITE_BLOCKED","additionalWrites":0}`                         | C3            |

## REQ-DEF-001 · 工作空间默认模型合并与回读

| Acceptance · 类型 | Given                               | When           | Then                      | Oracle                                                                          | Evidence 命令 |
| ----------------- | ----------------------------------- | -------------- | ------------------------- | ------------------------------------------------------------------------------- | ------------- |
| A-DEF-001 · P     | 默认项含 utility、asr，四个目标为空 | 合并并再次执行 | 使用原生 ID，保留其他字段 | `{"configured":4,"verified":4,"otherHashEq":true,"firstPuts":1,"secondPuts":0}` | C3            |
| A-DEF-002 · N     | 读完 T0 后由用户改默认项            | 再次读取并提交 | 拒绝覆盖                  | `{"code":"DEFAULT_DRIFT","puts":0,"manualHashEq":true}`                         | C3            |
| A-DEF-003 · N     | 一个人工默认模型，另三项空          | 提交已验证用途 | 人工值保留，其余三个可写  | `{"manualHashEq":true,"managedChanged":3,"indexWrites":0}`                      | C3            |
| A-DEF-004 · F     | PUT 已受理但回读值不符              | 执行核验       | 保留差异并暂停追写        | `{"code":"VERIFY_MISMATCH","puts":1,"allVerified":false}`                       | C3            |

## REQ-TXN-001 · 串行化、未知结果与恢复

| Acceptance · 类型 | Given                                                                                | When                   | Then                         | Oracle                                                                                  | Evidence 命令 |
| ----------------- | ------------------------------------------------------------------------------------ | ---------------------- | ---------------------------- | --------------------------------------------------------------------------------------- | ------------- |
| A-TXN-001 · P     | 同一用户已成功，另两台工作者争用同一资源                                             | 重复补齐               | 无第二次远端创建             | `{"extraCreates":0,"currentOwners":1,"duplicateBindings":0}`                            | C3            |
| A-TXN-002 · N     | 租约过期后旧工作者迟到提交                                                           | 比较 fence 并尝试写入  | 旧提交被拒                   | `{"code":"LEASE_LOST","staleCommits":0}`                                                | C3            |
| A-TXN-003 · F     | 首次写前、预约后、远端写前、远端写后、绑定提交中、提交后、回读中、汇总中的八个注入点 | 逐点重启执行器         | 按第 23 章分别核验           | `{"points":8,"postconditionsMet":8,"duplicateWrites":0}`                                | C3            |
| A-TXN-004 · F     | 本地回滚失败                                                                         | 生成恢复记录并尝试重试 | 保留恢复副本，禁止进一步写入 | `{"code":"ROLLBACK_FAILED","retained":true,"resourceFrozen":true,"subsequentWrites":0}` | C3            |
| A-TXN-005 · N     | 一个 UNKNOWN 且其他成功，另有一个失败的混合任务                                      | 尝试直接改为 SUCCEEDED | 优先未知并拒绝非法转移       | `{"status":"UNKNOWN","code":"STATE_TRANSITION_DENIED","changedRows":0}`                 | C3            |

## REQ-EVD-001 · 证据、回归与发布闸门

| Acceptance · 类型 | Given                                              | When                                         | Then                                             | Oracle                                                                                                                                                                                                    | Evidence 命令 |
| ----------------- | -------------------------------------------------- | -------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| A-EVD-001 · P     | 真实的离线测试报告样本，附全部合法字段             | 验证一个已执行用例的证据                     | 关联测试 ID、提交和判据                          | `{"valid":true,"matchedTests":1,"hashEq":true}`                                                                                                                                                           | C3            |
| A-EVD-002 · N     | 空测试、漏项、跳过、阻断、伪造摘要、仅给 PASS 六组 | 运行 Gate 负向自测                           | 全部非零退出                                     | `{"rejected":6,"zeroExits":0}`                                                                                                                                                                            | C3            |
| A-EVD-003 · N     | PRD 处于 REVIEW，再分别输入漏项和歧义副本          | 请求生成计划                                 | 原文只评审，歧义样本拒绝计划                     | `{"reviewCode":"APPROVAL_REQUIRED","gapCode":"SPEC_SEMANTIC_GAP","planWrites":0}`                                                                                                                         | C3            |
| A-EVD-004 · G     | 真实联调员工 A 已获授权，无 Octop 和 WeKnora 账号  | 通过真实页面完成组合开通与回读               | 个人空间、个人 Key、四用途和原安装链均有真实证据 | `{"accounts":1,"personalSpaces":1,"modelKeys":1,"verified":4,"ownedTemplateCount":1,"portalTenantPosts":0,"employeeRole":"owner","afterLoginUidEq":true,"afterLoginTenantEq":true,"settingsHashEq":true}` | C5            |
| A-EVD-005 · G     | 真实员工 B 已有采购专家，A、B 两人授权范围独立     | B 增装销售专家再只补资源，核对两人的网关记录 | 旧默认不变，员工、空间、Key 及用量互相隔离       | `{"newExperts":1,"secondOctopWrites":0,"defaultEq":true,"distinctTokens":2,"distinctSpaces":2,"crossBindings":0}`                                                                                         | C5            |
| A-EVD-006 · G     | 真实员工个人空间，管理主体具 Admin 权限，无 Owner  | 执行后只读核验                               | 模型已验证，空间 Key 受阻，不增加空间            | `{"code":"WAIT_OWNER","status":"PARTIAL","verified":4,"additionalSpaces":0,"keyCreates":0}`                                                                                                               | C5            |
| A-EVD-007 · G     | 真实测试空间 Owner 经原生授权可执行，范围已批准    | 仅补齐空间 Key 并重复提交                    | 只签发一次，未发布 MCP，未改模型                 | `{"keyCreates":1,"secondIssues":0,"modelWrites":0,"mcpWrites":0,"secretInResponse":0}`                                                                                                                    | C5            |

# 21. Acceptance Input Matrix

| 输入分类  | 组合与边界                                       | 执行用例                                              |
| --------- | ------------------------------------------------ | ----------------------------------------------------- |
| normal    | 新开户、员工 Key、原生账号、三条模型覆盖四用途   | A-OCT-001、A-KEY-001、A-USR-001、A-MDL-001            |
| empty     | 零授权、空模板、空模型列表、空知识库范围         | A-SYN-005、A-OCT-003、A-CAT-002、A-WKY-003            |
| missing   | 缺登录引用、无真实人员 ID、无主空间              | A-CFG-002、A-SYN-004、A-USR-006、A-WKS-002            |
| existing  | 已存在账号、全装专家、部分个人模型已就绪         | A-USR-002、A-WKS-005、A-UI-001、A-MDL-004             |
| duplicate | 重复提交、同人跨应用、同名资源                   | A-API-003、A-KEY-005、A-KEY-003                       |
| drifted   | 用户改默认、地址漂移、模型未纳管                 | A-DEF-002、A-CFG-003、A-MDL-003                       |
| partial   | 无 Owner、视觉不通过、模板部分成功               | A-WKY-002、A-CAT-003、A-OCT-005                       |
| invalid   | 非法字段、同邮箱冲突、重排索引超界               | A-API-002、A-USR-003、A-CAT-005                       |
| boundary  | 2001 人、超 53 位整数、计划 300 秒、目录 24 小时 | A-SYN-001、A-WKS-001、A-API-004、A-CAT-005            |
| retry     | 重复确认、过期租约、未知响应                     | A-TXN-001、A-TXN-002、A-KEY-004                       |
| failure   | 宕机、撤权、绑定失败、默认值回读不符             | A-TXN-003、A-USR-006、A-SEC-002、A-WKY-004、A-DEF-004 |
| rollback  | 迁移中断、回滚失败、恢复副本保留                 | A-MIG-003、A-TXN-004                                  |

额外边界组随父用例执行并逐组记证。A-API-002 增加未同步的员工子例，断言 HTTP 409、MEMBER_SYNC_REQUIRED 且没有远端写入。A-OCT-003 同时验证模板数 0、1、50、51，老用户 0 和任意 51 均拒绝，1 与 50 在模板均有效、容量充足时按原契约通过。A-API-005 增加 pageSize 0、1、100、101，0 和 101 返回 400。A-API-004 补充签发后 299 秒仍有效的对照。A-SYN-001 覆盖 0、100、2000、2001 四组，分别断言唯一员工数等于输入。主 Oracle 对应主样本，附加样本写入 evidence_files，任一缺失均失败。

# 22. Negative Acceptance

各行的拒绝条件和可执行 Oracle 见第 20 章对应的 N 用例。拒绝范围内业务写入为 0，允许的最小审计不计入业务写入。

| 需求        | 负向用例                                   | 必须保住的边界                                                                                                                    |
| ----------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| REQ-MIG-001 | A-MIG-002                                  | 重写旧迁移、删除旧记录或在迁移中访问外部业务 API                                                                                  |
| REQ-SYN-001 | A-SYN-002、A-SYN-004                       | 凭列表缺失撤权、仅按姓名合并或在同步中开通资源                                                                                    |
| REQ-CFG-001 | A-CFG-002、A-CFG-003                       | 将管理秘密送入通用配置响应、用默认实例代替不匹配实例或放开全局网络保护                                                            |
| REQ-SEC-001 | A-SEC-001、A-SEC-003、A-SEC-004、A-SEC-005 | 跨应用读任务、向前端或日志返回秘密、写受管范围外资源                                                                              |
| REQ-API-001 | A-API-002、A-API-004                       | 接收任意资源引用、重放过期计划、借预检触发外部业务写入或付费调用                                                                  |
| REQ-UI-001  | A-UI-002                                   | 将补齐绑定到非空模板列表、显示明文或用 A 员工的迟到响应覆盖 B 员工                                                                |
| REQ-OCT-001 | A-OCT-003                                  | 在 resourcesOnly 发 Octop 写请求、给已有账号写默认专家或自动重放未知开户                                                          |
| REQ-KEY-001 | A-KEY-002、A-KEY-003                       | 因本地无密文、同名、停用、超时或不同 Octop 应用而重复签发                                                                         |
| REQ-CAT-001 | A-CAT-002、A-CAT-004                       | 用管理身份探测模型、按首个名称降级、把目录存在判为视觉可用                                                                        |
| REQ-USR-001 | A-USR-003、A-USR-004                       | 使用 Casdoor 登录名作为 WeKnora 用户名、编造邮箱、改名或换绑、使用随机生成密码代员工登录、邮箱单字段认领，或在没有 binding 时开户 |
| REQ-WKS-001 | A-WKS-002、A-WKS-003、A-WKS-005            | 创建托管空间、更改原生开户策略、以管理员空间或 probeTenantId 代替                                                                 |
| REQ-WKY-001 | A-WKY-002、A-WKY-003                       | 因无 Owner 停止有权限的模型分支、签发全权限 Key、发布或回填 MCP                                                                   |
| REQ-MDL-001 | A-MDL-003、A-MDL-005                       | 覆盖人工模型、把个人凭据写入多人空间、猜测向量维度或强行开启视觉                                                                  |
| REQ-DEF-001 | A-DEF-002、A-DEF-003                       | 用模型名替代原生 ID、清空辅助或语音项、覆盖人工默认、修改已有索引                                                                 |
| REQ-TXN-001 | A-TXN-002、A-TXN-005                       | 持有数据库事务等待网络、重放未知写入、回滚时删除已成功的远端用户或 Key                                                            |
| REQ-EVD-001 | A-EVD-002、A-EVD-003                       | 用模拟结果代替真实调用、无测试也判通过、把 REVIEW 直接当作可执行计划                                                              |

# 23. Failure Injection

A-TXN-003 的 FI01–FI08 全部必跑。对远端写分别用开户、令牌、模型和默认值的模拟适配器复演，按用例保存调用次数与 T0/T1。FI09–FI14 使用对应父验收。不能只断言抛出异常。

| ID   | 故障位置                                         | 必需后态与判断                                         | 恢复动作                         |
| ---- | ------------------------------------------------ | ------------------------------------------------------ | -------------------------------- |
| FI01 | TX1 首次写入前断开数据库                         | 新 R、T 和远端写均为 0                                 | 同一请求重新提交                 |
| FI02 | 第一个占位行入库后、事务提交前失败               | 本地事务撤回，业务摘要等于 T0                          | 无重复占位                       |
| FI03 | 已提交 SUBMITTED、尚未发包时进程退出             | 重启不能证明未提交时保持 UNKNOWN，自动创建 0 次        | 核查原请求去向                   |
| FI04 | 第 N 次外部写已执行、回执前断开                  | 第 N 项 UNKNOWN，前 N−1 项不变，相关资源无第二次写请求 | 只读对账                         |
| FI05 | 收到一次性值后，TX3 密文提交失败                 | 不能留下可用标记或明文，未能证明值可恢复则 SECRET_LOST | 冻结并进入受控处置               |
| FI06 | TX3 完成后、回读前崩溃                           | 已有绑定和原生 ID，重启创建次数不增加                  | 仅回读                           |
| FI07 | 回读失败或默认值不一致                           | 不标 VERIFIED，保留原始意图、差异及已应用对象          | 恢复依赖后再次核验               |
| FI08 | 验证已提交，汇总前退出                           | 所有成功项保持 VERIFIED                                | 仅汇总，不调用创建接口           |
| FI09 | 回滚时备份恢复失败                               | 资源冻结、恢复引用非空且备份仍在                       | A-TXN-004                        |
| FI10 | 写前角色撤回、管理开关关闭或 fence 过期          | 之后新写入数为 0                                       | A-SEC-002、A-MDL-005、A-TXN-002  |
| FI11 | 第二页目录查询失败                               | 0 误撤，complete=false                                 | A-SYN-002                        |
| FI12 | 原生开户、发放或签发后断连                       | 仅已有远端 ID 能复用，不二次创建                       | A-OCT-004、A-KEY-004、A-WKY-004  |
| FI13 | 业务提交成功后测试报告写失败                     | 保留业务成功状态，验收不可通过                         | A-EVD-002 增加不可写证据目录子例 |
| FI14 | 既有账号模板部分失败、图文调用失败或一项模型超时 | 其他成功项不重放                                       | A-OCT-005、A-CAT-003、A-MDL-004  |

# 24. Evidence Contract

## 24.1 证据文件和模式

固定目录 `artifacts/portal-agent-init/<commitSha>/<executionId>/`。每次运行独立目录，executionId 为 UUIDv4。主文件名 `EVID-<acceptance_id>.json`，另存脱敏原始用例报告、差异和外部回读。下列 JSON Schema 约束单条文件。证据由测试执行产生，本 PRD 不预置通过结果。

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:portal:agent-init:evidence:1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "acceptance_id",
    "status",
    "requirement_ids",
    "test_ids",
    "repository",
    "commit_sha",
    "branch",
    "execution_id",
    "environment",
    "timestamp",
    "tool_version",
    "command",
    "exit_code",
    "pre_digest",
    "post_digest",
    "oracle",
    "evidence_files"
  ],
  "properties": {
    "acceptance_id": {
      "type": "string",
      "pattern": "^A-[A-Z]+-[0-9]{3}$"
    },
    "status": {
      "enum": ["PASS", "FAIL", "BLOCKED", "SKIPPED"]
    },
    "requirement_ids": {
      "type": "array",
      "minItems": 1,
      "uniqueItems": true,
      "items": {
        "type": "string",
        "pattern": "^REQ-[A-Z]+-[0-9]{3}$"
      }
    },
    "test_ids": {
      "type": "array",
      "minItems": 1,
      "uniqueItems": true,
      "items": {
        "type": "string",
        "pattern": "^TEST-A-[A-Z]+-[0-9]{3}$"
      }
    },
    "repository": {
      "const": "smc-copilot/nocobase"
    },
    "commit_sha": {
      "type": "string",
      "pattern": "^[a-f0-9]{40}$"
    },
    "branch": {
      "type": "string",
      "minLength": 1
    },
    "execution_id": {
      "type": "string",
      "format": "uuid"
    },
    "environment": {
      "enum": ["LOCAL", "REAL"]
    },
    "timestamp": {
      "type": "string",
      "format": "date-time"
    },
    "tool_version": {
      "type": "string",
      "minLength": 1
    },
    "command": {
      "type": "string",
      "minLength": 1
    },
    "exit_code": {
      "type": ["integer", "null"]
    },
    "pre_digest": {
      "type": "string",
      "pattern": "^[0-9a-f]{64}$"
    },
    "post_digest": {
      "type": "string",
      "pattern": "^[0-9a-f]{64}$"
    },
    "oracle": {
      "type": "object",
      "additionalProperties": false,
      "required": ["expected", "actual"],
      "properties": {
        "expected": {
          "type": "object",
          "minProperties": 1
        },
        "actual": {
          "type": "object"
        }
      }
    },
    "evidence_files": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["path", "sha256"],
        "properties": {
          "path": {
            "type": "string",
            "minLength": 1
          },
          "sha256": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}$"
          }
        }
      }
    }
  },
  "allOf": [
    {
      "if": {
        "properties": {
          "status": {
            "const": "PASS"
          }
        }
      },
      "then": {
        "properties": {
          "exit_code": {
            "const": 0
          },
          "oracle": {
            "properties": {
              "actual": {
                "minProperties": 1
              }
            }
          }
        }
      }
    }
  ]
}
```

## 24.2 Evidence Integrity

逐条匹配第 27 章三种 ID 与第 20 章命令。记录测试时真实分支、完整 40 位提交 SHA、工具版本、UTC 时间、命令、退出码、独立 actual、前后快照和证据文件。每个文件以相对路径及原始字节 SHA-256 登记。文件不存在、散列不符、引用目录外对象、重复 ID、用另一个提交的结果拼接或没有匹配到执行中的测试名，都不能算 PASS。

| 证据类型   | 必须附带的原始材料                                                                    |
| ---------- | ------------------------------------------------------------------------------------- |
| 迁移与同步 | 脱敏前后结构和行投影、分页次数、幂等执行结果                                          |
| 权限和接口 | 请求类型、状态码、业务码、授权判断、调用计数和秘密扫描结果                            |
| 页面       | 操作步骤、已选员工代号、脱敏 DOM 断言及提交路径。禁止保存含真实员工或密钥的原始网络包 |
| 资源和模型 | 目标标识映射、脱敏原生 ID、用途与默认值比对、成功或失败的真实验证依据                 |
| 恢复       | 故障点、T0/T1 摘要、提交点、写入次数、租约版本、恢复记录                              |
| 真实联调   | 第 26 章的部署身份、两位测试员工矩阵和原生回读，不允许只有页面结论                    |

## 24.3 命令目录

在仓库根执行。以下是实现阶段的验证命令。C2–C5 使用相同的 `TEST-A-…` 唯一测试名与上表匹配。C5 的真实环境测试、证据采集和 C6 的验收程序由本需求新增，当前不声明它们已经存在。

| 命令 | 执行内容                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| C0   | `pnpm --filter @superice/app-plugin-enterprise-app-portal typecheck`                                                                                 |
| C1   | `pnpm --filter @superice/app-enterprise-portal typecheck`                                                                                            |
| C2   | `pnpm --filter @superice/app-plugin-enterprise-app-portal run test tests/database`                                                                   |
| C3   | `pnpm --filter @superice/app-plugin-enterprise-app-portal run test tests/server`                                                                     |
| C4   | `pnpm --filter @superice/app-enterprise-portal test`                                                                                                 |
| C5   | `pnpm --filter @superice/app-enterprise-portal run test:e2e --grep TEST-A-EVD`，仅限授权隔离环境                                                     |
| C6   | `node packages/plugins/app-plugin-enterprise-app-portal/scripts/check-member-init-evidence.mjs --dir <本次证据目录>`，实际报告须记录展开后的完整命令 |
| C7   | `pnpm --filter @superice/app-plugin-enterprise-app-portal test`，回归插件全套用例                                                                    |

测试脚本是否允许零测试退出须单独核查。实际运行记录中缺少预期测试名称时，即使命令返回 0 也不满足 Gate。C0、C1、C7 同提交全量回归报告与用例证据放在同一执行目录。

# 25. Release Gate

| Gate     | 输入                          | 判定                                                                                                                                               |
| -------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 计划准入 | 第 28、31、35 章              | 当前 REVIEW，只允许审阅和差异检查                                                                                                                  |
| 本地验证 | C0–C4、C7 及 74 个 LOCAL 验收 | 命令均通过、测试发现非零、每项证据匹配。只说明本地已核验                                                                                           |
| 真实验证 | C5 的 4 个 REAL 验收          | create_personal 原生开户、首次登录不重复、真实身份链、受管 Key、四个用途、Admin 无 Owner 和 Owner 补办均有回读证据                                 |
| 发布结论 | C6 汇总 78 项及回归           | 仅完整集合均 PASS 返回 0。存在 FAIL 返回 1。无 FAIL 但缺失、BLOCKED 或 SKIPPED 返回 2。证据损坏、伪造、重复 ID 或读取越界返回 3。优先级 3、1、2、0 |

负向用例中业务结果为拒绝、WAIT_OWNER 或 PARTIAL，若其实际断言符合预期，该**用例**可以 PASS。不能把这个业务结果改写为员工已全部初始化。用例自测使用隔离报告样本，不得把自测输入复用作真实验收证据。实际发布仍按组织原有审批执行。

# 26. Golden Consumer / Real-world Acceptance

| 记录       | 真实验收要求                                                                                                                                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 源码       | 仓库、分支、HEAD SHA、工作区 clean/dirty、包管理器及 Node 版本。真实验收须使用干净且与部署一致的提交                                                                                                                                                                    |
| 环境       | 真实联调 Portal、Casdoor、Octop、WeKnora、NEW-API 的版本与不可变构建标识、脱敏部署别名、D1 修订。联调地址与批准范围一致                                                                                                                                                 |
| 员工 A     | 已授权，初始无账号。真实验收显式打开 allowModelProbe，并使用获批测试额度。经 UI 创建用户、安装一个模板，核验员工模型 Key、唯一主空间、员工 Owner 和四个用途。首次经已有 Casdoor 登录后复读 UID 及主空间 ID 并比较，验证全局注册设置无变更。WeKnora 用户名等于该员工工号 |
| 员工 B     | 账号已存在，保留采购专家及原默认项，只增加销售专家，再触发一次仅补齐。读取网关记录证明 A 与 B 的 Token ID 不同                                                                                                                                                          |
| Owner 分支 | 先使用仅有 Admin 的合法主体，保留员工原有 Owner，确认仅缺空间 Key。用事先获原生授权的合法 Owner 主体补办。不得通过测试改员工 Owner 或另建托管空间                                                                                                                       |
| 快照       | 记录 before、after、business_source_digest、user_owned_content_digest、managed_diff、default_before、default_after、调用次数及脱敏原生标识。业务源码运行前后摘要一致，非受管用户内容摘要一致                                                                            |
| 费用与清理 | 真实探测必须使用获批测试额度和合成内容。联调后列出产生的对象及归属，不自动删除任何账号、密钥、专家和知识库                                                                                                                                                              |

真实执行次序为先记录 T0，再执行 A-EVD-004，继而在同一员工上验证 A-EVD-006 和 A-EVD-007，最后执行 A-EVD-005。A-EVD-004 断言开户和模型分支，不提前假设已获得空间 Key。没有合法 Owner 条件时 A-EVD-007 为 BLOCKED，禁止用模拟签发替代。

# 27. Requirement Traceability Matrix

每一行对应一条独立验收。代码位置通过第 29 章工作包与 Requirement 关联。实现后由实际提交和测试报告填充 Evidence。下表为证据标识清单，不代表文件已生成。

| Requirement | Invariant   | Acceptance | Test           | Evidence       | Release Gate     |
| ----------- | ----------- | ---------- | -------------- | -------------- | ---------------- |
| REQ-MIG-001 | INV-MIG-001 | A-MIG-001  | TEST-A-MIG-001 | EVID-A-MIG-001 | REQUIRED · LOCAL |
| REQ-MIG-001 | INV-MIG-001 | A-MIG-002  | TEST-A-MIG-002 | EVID-A-MIG-002 | REQUIRED · LOCAL |
| REQ-MIG-001 | INV-MIG-001 | A-MIG-003  | TEST-A-MIG-003 | EVID-A-MIG-003 | REQUIRED · LOCAL |
| REQ-MIG-001 | INV-MIG-001 | A-MIG-004  | TEST-A-MIG-004 | EVID-A-MIG-004 | REQUIRED · LOCAL |
| REQ-SYN-001 | INV-SYN-001 | A-SYN-001  | TEST-A-SYN-001 | EVID-A-SYN-001 | REQUIRED · LOCAL |
| REQ-SYN-001 | INV-SYN-001 | A-SYN-002  | TEST-A-SYN-002 | EVID-A-SYN-002 | REQUIRED · LOCAL |
| REQ-SYN-001 | INV-SYN-001 | A-SYN-003  | TEST-A-SYN-003 | EVID-A-SYN-003 | REQUIRED · LOCAL |
| REQ-SYN-001 | INV-SYN-001 | A-SYN-004  | TEST-A-SYN-004 | EVID-A-SYN-004 | REQUIRED · LOCAL |
| REQ-SYN-001 | INV-SYN-001 | A-SYN-005  | TEST-A-SYN-005 | EVID-A-SYN-005 | REQUIRED · LOCAL |
| REQ-CFG-001 | INV-CFG-001 | A-CFG-001  | TEST-A-CFG-001 | EVID-A-CFG-001 | REQUIRED · LOCAL |
| REQ-CFG-001 | INV-CFG-001 | A-CFG-002  | TEST-A-CFG-002 | EVID-A-CFG-002 | REQUIRED · LOCAL |
| REQ-CFG-001 | INV-CFG-001 | A-CFG-003  | TEST-A-CFG-003 | EVID-A-CFG-003 | REQUIRED · LOCAL |
| REQ-CFG-001 | INV-CFG-001 | A-CFG-004  | TEST-A-CFG-004 | EVID-A-CFG-004 | REQUIRED · LOCAL |
| REQ-SEC-001 | INV-SEC-001 | A-SEC-001  | TEST-A-SEC-001 | EVID-A-SEC-001 | REQUIRED · LOCAL |
| REQ-SEC-001 | INV-SEC-001 | A-SEC-002  | TEST-A-SEC-002 | EVID-A-SEC-002 | REQUIRED · LOCAL |
| REQ-SEC-001 | INV-SEC-001 | A-SEC-003  | TEST-A-SEC-003 | EVID-A-SEC-003 | REQUIRED · LOCAL |
| REQ-SEC-001 | INV-SEC-001 | A-SEC-004  | TEST-A-SEC-004 | EVID-A-SEC-004 | REQUIRED · LOCAL |
| REQ-SEC-001 | INV-SEC-001 | A-SEC-005  | TEST-A-SEC-005 | EVID-A-SEC-005 | REQUIRED · LOCAL |
| REQ-API-001 | INV-API-001 | A-API-001  | TEST-A-API-001 | EVID-A-API-001 | REQUIRED · LOCAL |
| REQ-API-001 | INV-API-001 | A-API-002  | TEST-A-API-002 | EVID-A-API-002 | REQUIRED · LOCAL |
| REQ-API-001 | INV-API-001 | A-API-003  | TEST-A-API-003 | EVID-A-API-003 | REQUIRED · LOCAL |
| REQ-API-001 | INV-API-001 | A-API-004  | TEST-A-API-004 | EVID-A-API-004 | REQUIRED · LOCAL |
| REQ-API-001 | INV-API-001 | A-API-005  | TEST-A-API-005 | EVID-A-API-005 | REQUIRED · LOCAL |
| REQ-UI-001  | INV-UI-001  | A-UI-001   | TEST-A-UI-001  | EVID-A-UI-001  | REQUIRED · LOCAL |
| REQ-UI-001  | INV-UI-001  | A-UI-002   | TEST-A-UI-002  | EVID-A-UI-002  | REQUIRED · LOCAL |
| REQ-UI-001  | INV-UI-001  | A-UI-003   | TEST-A-UI-003  | EVID-A-UI-003  | REQUIRED · LOCAL |
| REQ-UI-001  | INV-UI-001  | A-UI-004   | TEST-A-UI-004  | EVID-A-UI-004  | REQUIRED · LOCAL |
| REQ-OCT-001 | INV-OCT-001 | A-OCT-001  | TEST-A-OCT-001 | EVID-A-OCT-001 | REQUIRED · LOCAL |
| REQ-OCT-001 | INV-OCT-001 | A-OCT-002  | TEST-A-OCT-002 | EVID-A-OCT-002 | REQUIRED · LOCAL |
| REQ-OCT-001 | INV-OCT-001 | A-OCT-003  | TEST-A-OCT-003 | EVID-A-OCT-003 | REQUIRED · LOCAL |
| REQ-OCT-001 | INV-OCT-001 | A-OCT-004  | TEST-A-OCT-004 | EVID-A-OCT-004 | REQUIRED · LOCAL |
| REQ-OCT-001 | INV-OCT-001 | A-OCT-005  | TEST-A-OCT-005 | EVID-A-OCT-005 | REQUIRED · LOCAL |
| REQ-KEY-001 | INV-KEY-001 | A-KEY-001  | TEST-A-KEY-001 | EVID-A-KEY-001 | REQUIRED · LOCAL |
| REQ-KEY-001 | INV-KEY-001 | A-KEY-002  | TEST-A-KEY-002 | EVID-A-KEY-002 | REQUIRED · LOCAL |
| REQ-KEY-001 | INV-KEY-001 | A-KEY-003  | TEST-A-KEY-003 | EVID-A-KEY-003 | REQUIRED · LOCAL |
| REQ-KEY-001 | INV-KEY-001 | A-KEY-004  | TEST-A-KEY-004 | EVID-A-KEY-004 | REQUIRED · LOCAL |
| REQ-KEY-001 | INV-KEY-001 | A-KEY-005  | TEST-A-KEY-005 | EVID-A-KEY-005 | REQUIRED · LOCAL |
| REQ-CAT-001 | INV-CAT-001 | A-CAT-001  | TEST-A-CAT-001 | EVID-A-CAT-001 | REQUIRED · LOCAL |
| REQ-CAT-001 | INV-CAT-001 | A-CAT-002  | TEST-A-CAT-002 | EVID-A-CAT-002 | REQUIRED · LOCAL |
| REQ-CAT-001 | INV-CAT-001 | A-CAT-003  | TEST-A-CAT-003 | EVID-A-CAT-003 | REQUIRED · LOCAL |
| REQ-CAT-001 | INV-CAT-001 | A-CAT-004  | TEST-A-CAT-004 | EVID-A-CAT-004 | REQUIRED · LOCAL |
| REQ-CAT-001 | INV-CAT-001 | A-CAT-005  | TEST-A-CAT-005 | EVID-A-CAT-005 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-001  | TEST-A-USR-001 | EVID-A-USR-001 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-002  | TEST-A-USR-002 | EVID-A-USR-002 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-003  | TEST-A-USR-003 | EVID-A-USR-003 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-004  | TEST-A-USR-004 | EVID-A-USR-004 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-005  | TEST-A-USR-005 | EVID-A-USR-005 | REQUIRED · LOCAL |
| REQ-USR-001 | INV-USR-001 | A-USR-006  | TEST-A-USR-006 | EVID-A-USR-006 | REQUIRED · LOCAL |
| REQ-WKS-001 | INV-WKS-001 | A-WKS-001  | TEST-A-WKS-001 | EVID-A-WKS-001 | REQUIRED · LOCAL |
| REQ-WKS-001 | INV-WKS-001 | A-WKS-002  | TEST-A-WKS-002 | EVID-A-WKS-002 | REQUIRED · LOCAL |
| REQ-WKS-001 | INV-WKS-001 | A-WKS-003  | TEST-A-WKS-003 | EVID-A-WKS-003 | REQUIRED · LOCAL |
| REQ-WKS-001 | INV-WKS-001 | A-WKS-004  | TEST-A-WKS-004 | EVID-A-WKS-004 | REQUIRED · LOCAL |
| REQ-WKS-001 | INV-WKS-001 | A-WKS-005  | TEST-A-WKS-005 | EVID-A-WKS-005 | REQUIRED · LOCAL |
| REQ-WKY-001 | INV-WKY-001 | A-WKY-001  | TEST-A-WKY-001 | EVID-A-WKY-001 | REQUIRED · LOCAL |
| REQ-WKY-001 | INV-WKY-001 | A-WKY-002  | TEST-A-WKY-002 | EVID-A-WKY-002 | REQUIRED · LOCAL |
| REQ-WKY-001 | INV-WKY-001 | A-WKY-003  | TEST-A-WKY-003 | EVID-A-WKY-003 | REQUIRED · LOCAL |
| REQ-WKY-001 | INV-WKY-001 | A-WKY-004  | TEST-A-WKY-004 | EVID-A-WKY-004 | REQUIRED · LOCAL |
| REQ-MDL-001 | INV-MDL-001 | A-MDL-001  | TEST-A-MDL-001 | EVID-A-MDL-001 | REQUIRED · LOCAL |
| REQ-MDL-001 | INV-MDL-001 | A-MDL-002  | TEST-A-MDL-002 | EVID-A-MDL-002 | REQUIRED · LOCAL |
| REQ-MDL-001 | INV-MDL-001 | A-MDL-003  | TEST-A-MDL-003 | EVID-A-MDL-003 | REQUIRED · LOCAL |
| REQ-MDL-001 | INV-MDL-001 | A-MDL-004  | TEST-A-MDL-004 | EVID-A-MDL-004 | REQUIRED · LOCAL |
| REQ-MDL-001 | INV-MDL-001 | A-MDL-005  | TEST-A-MDL-005 | EVID-A-MDL-005 | REQUIRED · LOCAL |
| REQ-DEF-001 | INV-DEF-001 | A-DEF-001  | TEST-A-DEF-001 | EVID-A-DEF-001 | REQUIRED · LOCAL |
| REQ-DEF-001 | INV-DEF-001 | A-DEF-002  | TEST-A-DEF-002 | EVID-A-DEF-002 | REQUIRED · LOCAL |
| REQ-DEF-001 | INV-DEF-001 | A-DEF-003  | TEST-A-DEF-003 | EVID-A-DEF-003 | REQUIRED · LOCAL |
| REQ-DEF-001 | INV-DEF-001 | A-DEF-004  | TEST-A-DEF-004 | EVID-A-DEF-004 | REQUIRED · LOCAL |
| REQ-TXN-001 | INV-TXN-001 | A-TXN-001  | TEST-A-TXN-001 | EVID-A-TXN-001 | REQUIRED · LOCAL |
| REQ-TXN-001 | INV-TXN-001 | A-TXN-002  | TEST-A-TXN-002 | EVID-A-TXN-002 | REQUIRED · LOCAL |
| REQ-TXN-001 | INV-TXN-001 | A-TXN-003  | TEST-A-TXN-003 | EVID-A-TXN-003 | REQUIRED · LOCAL |
| REQ-TXN-001 | INV-TXN-001 | A-TXN-004  | TEST-A-TXN-004 | EVID-A-TXN-004 | REQUIRED · LOCAL |
| REQ-TXN-001 | INV-TXN-001 | A-TXN-005  | TEST-A-TXN-005 | EVID-A-TXN-005 | REQUIRED · LOCAL |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-001  | TEST-A-EVD-001 | EVID-A-EVD-001 | REQUIRED · LOCAL |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-002  | TEST-A-EVD-002 | EVID-A-EVD-002 | REQUIRED · LOCAL |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-003  | TEST-A-EVD-003 | EVID-A-EVD-003 | REQUIRED · LOCAL |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-004  | TEST-A-EVD-004 | EVID-A-EVD-004 | REQUIRED · REAL  |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-005  | TEST-A-EVD-005 | EVID-A-EVD-005 | REQUIRED · REAL  |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-006  | TEST-A-EVD-006 | EVID-A-EVD-006 | REQUIRED · REAL  |
| REQ-EVD-001 | INV-EVD-001 | A-EVD-007  | TEST-A-EVD-007 | EVID-A-EVD-007 | REQUIRED · REAL  |

# 28. Plan Generation Contract

## 28.1 Semantic Gap Check

**本文件 YAML `status` 为 `APPROVED_FOR_PLAN`。** 可以按第 28.7 节生成计划。批准生成计划不批准修改源码、执行迁移、签发凭据、连接生产或发布。YAML 为 `REVIEW` 时只允许审阅，输出 `APPROVAL_REQUIRED`，`planWrites=0`。第 28.6 节是 `REVIEW` 状态下使用的指令，不描述本文件当前状态。

**正式审批步骤**

1. 产品负责人核对原有个人空间、待 Owner 分支、个人 Key 的计费归属、允许的知识库范围和四个用途。明确计费及策略由部署管理员提供，缺值按照本文的阻断规则执行。
2. 研发和测试负责人检查真实基线差异、扩展点、状态与副作用、故障注入、验收判据及证据可得性。产品负责人处理影响需求的差异，并留下审批记录。
3. 仅在正式通过后，由具备审批权限的人将文件头唯一字段 `status: "REVIEW"` 改为 `status: "APPROVED_FOR_PLAN"`，更新 updated_at，在外部审批记录中登记审批人、时间、批准版本、文件摘要和基线 SHA。历史评审结论保留。正文中描述的交付初始状态不参与状态解析。
4. Cursor 重新读取批准版本。审批记录与当前 PRD 摘要一致，且下列检查全部通过，才允许生成计划。批准生成计划不授予生产操作权限。修改需求、默认值、验收范围或基线语义后须重新进入 REVIEW。

| 条件                                           | 输出                                  | 允许写计划             |
| ---------------------------------------------- | ------------------------------------- | ---------------------- |
| YAML 仍处于 REVIEW，结构无缺陷                 | APPROVAL_REQUIRED                     | 否                     |
| 身份、状态、事务、冲突或断言存在相互矛盾解释   | SPEC_SEMANTIC_GAP，并定位原文         | 否                     |
| 当前工作树与基线在受影响符号存在未经评估的差异 | BASELINE_MISMATCH，列出相关符号和影响 | 否                     |
| 正式审批生效、无语义缺口，全部追踪和边界可解析 | PLAN_READY                            | 仅输出批准范围内的计划 |

检查顺序为语义与基线 → 审批 → 输出权限。配置尚未部署但已给出明确失败行为时，报告为环境条件，不用新增业务默认值填补。

## 28.2 Requirement Coverage Check

检查 16 个 REQ、16 个 INV、78 个 A、78 个 TEST 和 78 个 EVID 的集合相等关系。每个范围至少有一个 REQ，每个 REQ 具备第 10 章的 16 个字段和至少一个 N 类验收。逐项解析 Oracle，空值、未知 ID 或重复 ID 阻断。

## 28.3 Side Effect Check

每个任务按第 11 章确定写入集合、远端动作、文件范围及计费行为。对行为超出原版目标的变更中止并报告。不得把只读预检扩展成批量初始化。

## 28.4 State Authority Check

每个持久字段对应 S1–S9 中的唯一来源，任何由缓存或历史快照授权写入的实现均不通过。受管字段必须能提供最后应用值和当前回读值。

## 28.5 Failure-path Check

每个会产生远端对象的步骤均需包含提交前后中断、状态未知、失败重试、幂等和归属冲突路径。任何重试必须先说明如何排除远端重复写。未能证明时按 UNKNOWN 执行。

## 28.6 Cursor 首轮审阅指令

```text
读取本 PRD 的 YAML 状态和第 28 章。当前交付状态为 REVIEW。
只读检查本地 HEAD 与固定基线、A/P 两个包的实际符号、数据库迁移及原有测试。
逐项核对第 10 章需求和第 27 章追踪表。指出定位、冲突、缺失的可执行断言和受影响 ID。
输出 REVIEW_RESULT，列出 baseline、coverage、semantic_gaps、environment_blocks、
approval_status、allowed_next_action。未获正式审批时不得写计划或代码。
不要请求生产秘密，不连接生产服务，不修改环境。
```

## 28.7 正式审批后的 Cursor 指令

```text
只使用已批准且审批记录匹配的版本。按第 28 章检查全部准入条件。
仅在 PLAN_READY 时按第 29 章生成 portal-agent-init.plan.md。
每个 Todo 填入实际文件或符号、需求和验收 ID、前后状态、允许与禁止的副作用、
失败注入点、命令和证据位置。先列代码基线差异，再按依赖排序。
任何业务歧义报告 SPEC_SEMANTIC_GAP，不补写产品规则。
本轮只生成计划，不修改源码或访问生产。
```

# 29. `.plan.md` 输出标准

## 29.1 工作包约束与代码归属

以下为已限定的需求归属和依赖，供审批后编制 Todo 时引用。新增文件须标记新增，不得将其描述为当前已存在。实际代码改动限定在 A 和 P，测试与证据路径另按第 24 章。相对路径统一以第 1 章为根。

| 工作包         | Requirement                           | 允许落点或现有符号                                                                                                                                                                        | 前置与输出                                                |
| -------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| WP1 本地台账   | REQ-MIG-001、REQ-SYN-001              | P `database/migrations/`、`server/services/casdoor-application-grants.ts`、`casdoor-management-client.ts`、`agent-grants-read.ts`、新增 `server/services/member-initialization/`          | 基线核对后建立可复用的授权记录与同步                      |
| WP2 策略与权限 | REQ-CFG-001、REQ-SEC-001              | A `server/config/enterprise-app-portal.ts` 和应用环境示例，P `server/config.ts`、`server/authorization.ts`、`server/providers/enterprise-app-portal.ts`、`server/services/composition.ts` | 复用 D1、SecretsService 和现有鉴权。配置缺失时保护旧入口  |
| WP3 编排契约   | REQ-API-001、REQ-TXN-001              | P `server/routes/agent-grants.ts`、`server/routes/schemas.ts`、新增初始化路由、存储与任务服务                                                                                             | 依赖 WP1、WP2。持久化任务为恢复依据，现有 jobs 只负责调度 |
| WP4 专家复用   | REQ-OCT-001                           | P `server/services/agent-grants.ts`、`agent-grant-operations.ts`、`createGrant` 及原操作结果转换                                                                                          | 依赖 WP3。原生提交不重写，补充可选操作关联                |
| WP5 员工网关   | REQ-KEY-001、REQ-CAT-001              | P 新增 `server/services/new-api/`。分别封装管理面、员工模型面和受管凭据存储                                                                                                               | 依赖 WP3。确保签发一次和目录按员工隔离                    |
| WP6 个人空间   | REQ-USR-001、REQ-WKS-001、REQ-WKY-001 | P `server/services/weknora/credentials.ts`、`http-client.ts`、`instance-service.ts`、`write-guard.ts` 及新增专用适配方法                                                                  | 依赖 WP3。账号、空间和 Key 三种状态独立                   |
| WP7 模型落地   | REQ-MDL-001、REQ-DEF-001              | P 新增 WeKnora 模型、默认项适配器和用途验证服务                                                                                                                                           | 依赖 WP5、WP6 的已核实空间。无需等待空间 Key 获得 Owner   |
| WP8 授权页面   | REQ-UI-001                            | A `client/pages/settings/portal-agent-grants.tsx`、`portal-agent-grant-install-dialog.tsx`、`portal-agent-grants-model.ts`、`portal-agent-grants-parsers.ts` 及语言资源                   | 依赖 WP3 的 DTO。关联 WP4–WP7 结果。另一个用户页只做回归  |
| WP9 验收       | REQ-EVD-001 及全部相关 REQ            | P `tests/database/`、`tests/server/`、新增 `scripts/check-member-init-evidence.mjs`，A `tests/`                                                                                           | 离线夹具随各包开发，真实验证在单独授权环境完成            |

## 29.2 Todo 结构

此处定义字段类型，所有字段必填。当前文件不生成实际 Todo。

```yaml
id: '稳定且唯一的 TODO 标识'
requirement_refs: ['已有 REQ ID']
acceptance_refs: ['已有 A ID']
files_or_symbols: ['仓库相对路径及符号，区分已有与新增']
implementation_goal: '单一可观察目标'
preconditions: ['实际依赖、权限与输入状态']
state_transition: '前态、事件、后态'
side_effect_scope:
  allow: ['允许的对象和字段']
  deny: ['禁止修改的对象和字段']
failure_cases: ['失败触发、错误码、后态、恢复条件']
verification: ['命令、具体 TEST ID、预期 Oracle']
status: planned
evidence: []
```

`planned` 尚未实现，`implemented` 已有代码差异，`verified` 关联验收均有真实执行证据，`blocked` 指明阻塞原因、影响范围和可继续的独立项。代码存在、测试文件存在或人工勾选均不能单独升级为 verified。

# 30. Code Review Contract

依次核对需求覆盖、事实源、写入边界、失败后态、归属、外部漂移、用例覆盖、证据有效性、边界输入和代码质量。每个发现包含严重度、REQ、A、文件或符号、触发输入、实际结果、目标结果和复验命令。错误员工绑定、密钥泄露、绕过 Owner、重复外部创建和原默认数据被覆盖均阻断合并。额外功能放回产品评审，不由 Cursor 直接扩大本期范围。

# 31. PRD Quality Gate

| 检查面         | 可核查标准                                         | 当前交付结论                                          |
| -------------- | -------------------------------------------------- | ----------------------------------------------------- |
| Architecture   | 目标、范围、系统和两个源码包均已定位               | 见第 1–6 章                                           |
| State          | 所有投影、角色、状态优先级和合法转移有定义         | 见第 7–9 章                                           |
| Semantics      | 个人空间唯一策略，缺 Owner 只阻断空间 Key          | 用户已明确，见第 17 章                                |
| Side Effects   | 每个命令和路由明确数据库、外部写、缓存与计费       | 见第 11–14 章                                         |
| Failure        | 未知结果、失败回滚、冲突、恢复证据、负向用例可定位 | 见第 14、15、22、23 章                                |
| Acceptance     | 16 个需求、78 个用例、逐条 JSON 判据、负向覆盖     | 结构检查与运行结果分开                                |
| Evidence       | 文件结构、运行归属、摘要和发布退出码               | 已定义，尚无应用运行证据                              |
| Plan Readiness | 正式审批记录生效且语义检查通过                     | YAML 为 APPROVED_FOR_PLAN。生成计划前仍检查语义与基线 |

# 32. PRD 禁止写法

| 模糊表述     | 本期唯一判断方式                                                                    |
| ------------ | ----------------------------------------------------------------------------------- |
| 用户已初始化 | 对应应用资格、员工绑定、空间 Key、四个用途和本次所选模板分别核实，再按第 8.3 节汇总 |
| 模型可用     | 读取目录、通过该用途的真实能力验证、确认 WeKnora 默认 ID，三项分别存证              |
| 再试一次     | 已提交结果未知只核验，缺项经新预检确认才执行，实施条件见第 14 章                    |
| 管理员有权限 | 同时核对当前 Portal 操作者、目标员工应用资格、远端执行主体和空间角色                |
| 全部通过     | 逐一检查 78 条有效证据、回归报告、真实联调与进程退出码                              |

# 33. 推荐 ID 体系

固定使用 `REQ-域-序号`、`INV-域-序号`、`A-域-序号`、`TEST-A-域-序号`、`EVID-A-域-序号`。域为 MIG、SYN、CFG、SEC、API、UI、OCT、KEY、CAT、USR、WKS、WKY、MDL、DEF、TXN、EVD。删除的编号不再复用，新增需求追加编号。组合场景通过工作包和第 26 章关联原子断言。

# 34. PRD 最小完整结构

本文件直接采用团队模板的完整章序。下表供 Cursor 定位强制要素。

| 强制要素                               | 本文件位置 |
| -------------------------------------- | ---------- |
| 文档、目标、问题、范围、架构边界、术语 | 0–6        |
| 权威状态、状态转移、字段、需求单元     | 7–10       |
| 副作用、归属、标识、事务、失败、冲突   | 11–15      |
| 迁移、外部依赖、安全和可观测性         | 16–19      |
| 验收、边界、反向用例、注入、证据       | 20–24      |
| 发布、真实场景、追踪                   | 25–27      |
| 审批、计划、评审、质量检查和完成定义   | 28–36      |

# 35. Definition of Done

## 35.1 需求可以进入计划的条件

- [ ] 产品、研发和测试负责人审阅第 4、7–19 章及所有失败分支，未解决的语义缺口数为 0。
- [ ] 16 个需求均具备独立归属、来源、事务和失败规则，78 个验收均具备 Test、Oracle 和 Evidence ID，负向与注入覆盖完整。
- [ ] 正式审批记录与文件版本、摘要和基线一致，YAML 状态已由审批人切换为 APPROVED_FOR_PLAN。

## 35.2 开发与交付完成的条件

- [ ] 迁移可复演，授权列表已核验，原用户页、原安装和已经存在的默认项无回归。
- [ ] 个人 Key、空间和模型绑定按员工隔离，授权不足可恢复，所有已完成操作不被重放。
- [ ] 每个写入分支有前后快照，未知写入和回滚失败的恢复记录可查，审批与执行权限无越界。
- [ ] 本地与真实联调结果均对应同一提交，执行证据与第 27 章逐项匹配，无缺失、阻断、跳过或失败。
- [ ] C6 返回 0，提交范围和发布证据已经独立评审。实际部署仍需按组织流程授权。

# 36. 最终原则

员工原有个人空间和默认专家属于受保护对象。模型 Key、个人空间、空间 Key 和四个模型用途分别核验。缺 Owner 保留待办，未知写入先对账，真实验收由真实环境证明。本文件已批准生成计划，批准不授权生产写入。
