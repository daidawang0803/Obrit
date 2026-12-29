# Obrit 连接 RunReview

## 两分钟演示

在 Obrit 根目录使用 PowerShell。需要 Node 22.19+、Python 3.10+ 和同级目录 Personal_for_job/runreview 下的公开示例。本机验证使用 Python 3.13。新环境先执行 npm.cmd ci --ignore-scripts 和 python -m pip install -r requirements-mcp.txt。使用虚拟环境时，可把 OBRIT_MCP_PYTHON 设为装好依赖的解释器绝对路径。隔离模式 -I 不会读取用户级 site-packages。

~~~powershell
$env:Path="$PWD\.runtime\node_modules\node-win-x64\bin;$env:Path"
npm.cmd run preview
~~~

打开 [独立演示](http://127.0.0.1:43822)，跳过称呼设置，使用默认自动协作，点「实验示例」。展开「MCP 调用与证据」查看两份清单、两份预测的相对路径与 SHA-256。展开「协作记录」查看两个 Planner 和审核结果。停止演示进程后，内存数据库清空。桌面版使用 Obrit-UI.cmd，已运行旧版时先在「数据与用量」停止本地服务。

| 输入 | 预期 |
| --- | --- |
| 帮我查看最近两次实验的结果。 | list_runs 给出两条记录。无时间戳，按报告顺序展示 |
| 查询实验 cnn-lstm-balanced | get_run 返回数据集、协议、划分摘要和指标 |
| 比较两次实验的 Macro-F1，分析变化情况。 | compare_runs 和 get_review 输出差值和逐类变化 |
| 查看实验 cnn-lstm-unweighted 的证据 | get_evidence 复算正确数 |
| 根据实验结果给我制定下一步验证计划。 | 先比较复盘，规划审核后再核验两份预测 |
| 查询实验 missing-run | 说明未命中，不猜测其他编号 |
| 读取 D:\private\run.json | 拒绝访问，不启动子进程 |

## 为什么用 MCP

Function Calling 让模型表达调用某个工具及其参数的意图。MCP 约定宿主如何连接服务、协商能力、发现工具、调用并接收结果。两者可以配合使用。本阶段由本地规则选择有限工具，即使没有模型密钥也能完成真实跨语言调用。代价是首次查询需要启动 Python，并维护协议、数据结构和子进程生命周期。

从 src/mcp.ts 的 localTransport 开始读。TypeScript 官方 SDK 通过标准输入输出拉起固定的 runreview_mcp.py。Client.connect 完成初始化，listTools 返回的声明与本轮许可、客户端已知结构取交集。Executor.execute 用 Zod 严格校验参数，callTool 经真实 stdio 发出请求。Python 官方 FastMCP 只接受固定编号。客户端优先读取 structuredContent，也兼容单个文本块中的 JSON，再核对返回编号、比例、差值或正确数。没有启动对公网开放的 MCP 端口。

## 能证明什么

只读目录为 ../Personal_for_job/runreview/examples/public-traffic-class-weight/experiments。对照文件是该示例下的 example-report.md。仅支持 cnn-lstm-unweighted 和 cnn-lstm-balanced。路径、文件名和清单哈希由代码固定，预测哈希来自已验证清单。服务拒绝解析后路径不一致、超过 1 MiB、重复样本、样本数不符或校验失败的文件。外部内容仅作数据。更新样例需人工复核来源和哈希，换行转换也可能导致校验失败。

每个类别的 F1 等于两倍正确数除以真实数与预测数之和，再对类别取算术平均。复算结果须与清单相符。比较前核对项目、任务、数据快照、协议、指标注册表、逐指标版本、标签、划分指纹、样本数和样本 ID 对应的真值。公开样例两份逐指标版本均为空，依赖共同的 metrics-v1 注册表和本地复算，不能推断其他数据源也适用。条件不符返回 comparable=false 和原因，不输出差值。不同协议测试仅在独立测试进程内改动内存副本。

| 同一批 3,826 条测试样本 | 基线 | 候选 |
| --- | ---: | ---: |
| Macro-F1 | 35.80% | 34.19% |
| 正确数 | 1824 | 1571 |
| P2P 命中 | 141/200 | 67/200 |
| MAIL 命中 | 0/49 | 15/49 |

候选减基线为 −1.61 个百分点。召回升降不能直接解释全部 Macro-F1 变化，也不能从这两次运行证明加权的普遍影响。这里只验证公开预测复算，没有训练模型或读取个人科研目录。这里的文件摘要用于核对内容，无法替代对原始数据质量的审核。

更多细节见 [执行控制](execution.md) 和 [复验指南](demo.md)。
