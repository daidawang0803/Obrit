# Obrit

A local-first personal AI agent with long-term memory, hybrid retrieval, multi-agent planning and verifiable MCP tool execution.

Windows 本地个人 Agent。它能记住用户纠正过的偏好，把长期目标拆成需要验收的步骤，还能通过只读 MCP 工具复核公开科研实验。默认离线，适合用合成数据演示。

[五分钟演示](docs/demo.md) · [评测报告](docs/benchmark.md) · [工作台手册](docs/workbench.md) · [工具协议](docs/mcp.md) · [执行追踪](docs/observability.md)

![合成档案跨会话查询与执行记录](docs/showcase/memory.png)

## 为什么做

用户说“杭州也可以”时，助手要判断是追加还是替换。问“提前一年呢”时，需要沿用毕业主题，又不能把假设写回长期档案。等到要做投递计划或比较实验时，用户还需要知道依据、代价和失败原因。Obrit 把这些决定分别放在可检查的数据、授权和执行步骤中。

## 快速启动

使用 Node.js 22.x（至少 22.19，验证版本 22.24.0）与 npm。已有依赖可跳过安装。全新目录首次安装需要联网或完整 npm 缓存，运行以下演示不需要模型密钥。

~~~powershell
node -v
npm.cmd ci --ignore-scripts --registry=https://registry.npmjs.org
npm.cmd run preview
~~~

打开 [临时工作台](http://127.0.0.1:43822)，跳过称呼设置。进程结束时内存库清空。若本机有项目便携版 Node，可先在当前终端执行 `$env:Path="$PWD\.runtime\node_modules\node-win-x64\bin;$env:Path"`。若 npm 提示 EBADENGINE，检查 npm.cmd 是否来自另一个旧版 Node 目录。无浏览器可用 npm.cmd run demo 跑一次 Pi 工具循环。

个人工作台用 npm.cmd run ui 或 Obrit-UI.cmd，端口 43821，写入 .obrit/journal.db。切勿用个人库做公开演示。可选云端配置见 [千问接入](docs/day-02.md)。

## 三条演示路线

| 目标 | 输入与操作 | 可以看到 |
| --- | --- | --- |
| 记忆 | “我想去上海找实习” → “杭州也可以考虑” → 新会话问“我的求职城市有哪些？” | 生效的多个城市、记忆来源，明确更新后可撤销 |
| 协作 | 新建空目标，自动协作输入“结合我的求职方向，帮我制定两周实习投递计划” | [双路时间线](docs/showcase/team.png)、审核、保存和独立审批 |
| 证据 | 先按 [MCP 准备](docs/mcp.md) 安装 Python 依赖并准备相邻 [RunReview](https://github.com/daidawang0803/runreview) 公开样例，点击“实验示例” | [工具与来源](docs/showcase/evidence.png)、预测复算与两次证据读取 |

基础演示不依赖 RunReview。没有相邻样例仍能导入 examples/run.json，查看本地合成清单，这与 MCP 复算是两条路径。另支持到期提醒、笔记检索、技能审批和人工编码交接。详见 [操作与边界](docs/delivery.md)。

![并行规划执行时间线](docs/showcase/team.png)

## 架构与执行流程

~~~mermaid
flowchart TD
 U[本机浏览器] --> H[HTTP /api 与请求追踪]
 H --> X{权限与意图}
 X --> M[记忆问答与资料检索]
 X --> P[Pi 简报或可选千问聊天]
 X --> T[协作调度与审核]
 X --> R[科研意图和执行器]
 R --> Y[stdio Python 复算公开预测]
 R --> T
 M --> D[(SQLite)]
 P --> D
 T --> D
 T --> A[用户保存和批准]
 A --> V[任务与证据验收]
 V --> D
 H --> B[JSON 状态或 NDJSON 事件]
 B --> U
~~~

1. 浏览器发 POST /api，宿主检查来源、输入、忙状态和权限。科研意图优先，复杂规划可选择自动协作，其余走本地或显式云端路径。
2. 记忆按最新版本和有效期过滤。FTS5、本地稀疏向量、字段和可选千问向量产生候选，加权排名融合后再按字段筛选。云端历史和本轮资料独立控制。
3. 聊天规划首轮并行生成两个候选。宿主等待分支收齐，校验前序依赖，再审核或有限重拟。单支失败可降级，授权变化、取消或预算不足必须停止。目标详情用单路规划。
4. 执行记录可展开耗时、错误和重试。科研数据由 Python 按清单复算，不能让模型自行执行建议文本。审批后仍要提交验收材料。

## 技术栈与难点

| 选择 | 原因与代价 |
| --- | --- |
| TypeScript、Node.js、原生浏览器界面 | 一条本地 HTTP 链路支持 JSON 与 NDJSON。单进程互斥简单，但无法提供多租户并发隔离 |
| Pi Agent Core、可选 Qwen | 复用消息与工具回合，宿主掌握轮次和预算。离线角色为脚本模拟 |
| SQLite、FTS5 | 在同一事务绑定消息和事实来源。检索时临时建索引适合小库，大库需要另测 |
| MCP SDK、Python FastMCP、Zod | 兼容结构化与单块 JSON 返回，再核对参数、编号和数值。需管理子进程启动与断线 |
| AsyncLocalStorage、AbortSignal | 跨异步调用关联追踪，组合超时与取消。下游必须配合中止 |

## 实验结果

![合成任务上的规划延迟和费用](docs/benchmark-latency.svg)


- **并行规划**　100 道配对合成任务，串并行各 300 次真实千问调用，平均耗时 3.37 → 1.94 秒，P95 5.45 → 2.68 秒。任务成功数 37 → 35，没有稳定质量提升证据。
- **记忆问答**　60 道冻结合成题，结构化答案完全匹配从无资料的 14 题增至本地记忆的 36 题。加向量后为 37 题，但检索输入一致，不能归因于向量。
- **可靠性**　100 组受控故障与并发场景，26 组恢复、68 组停止或拒绝、6 组去重。详见 [计时和边界](docs/performance.md)。

## 目录与验证

| 路径 | 内容 |
| --- | --- |
| src/ | HTTP、Pi、记忆、规划、工具、存储、测试和恢复 |
| web/ | 原生工作台及执行详情 |
| runreview_mcp.py、examples/ | 只读适配器、合成样例、Edge 与中断测试 |
| bench/ | 冻结合成数据、实验入口、计分与审计 |
| docs/、docs/interview/ | 报告、图表、源码阅读与独立练习 |

~~~powershell
npm.cmd test
npm.cmd run check
# 已准备 Python 和 RunReview 样例时
npm.cmd run test:mcp
npm.cmd run test:restart
~~~

Edge 验收需要已安装的 Playwright，设置 OBRIT_PLAYWRIGHT 为模块目录后运行 node examples/browser.cjs。加 --screenshots 将刷新合成截图。完整工作区可运行 node bench/report.mjs --archive 和 node bench/audit.mjs 复算历史数据。[实验命令与冻结边界](docs/benchmark.md) 说明如何区分历史和新评测。

~~~powershell
npm.cmd run build
node bench/report.mjs --archive
node bench/audit.mjs
~~~

评测使用合成档案和公开样例。离线复算无需 API 密钥。此项目使用 Codex 辅助开发。

## 限制

仅限可信单用户电脑，回环服务没有账户认证，SQLite 明文保存。规则可能误判第三方和拒绝共享表达，敏感信息请保持离线。云端可能产生费用。没有线上生产数据、自动求职投递、持续后台调度或通用科研目录访问。
