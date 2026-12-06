# Token Cost Benchmark

[English](README.md) · **简体中文**

比较 OpenAI、Anthropic、Google Gemini 和 DeepSeek，按 **每完成一个正确任务的成本（USD）从低到高** 排名。各模型使用所选题集中的相同题目。

- **基础题集**有 12 道题，覆盖信息抽取、分类、推理和代码理解。[基础题集](benchmarks/tasks.json)
- **进阶题集**有 8 道题，考查多约束推理、状态变化和代码语义。[进阶题集](benchmarks/tasks-advanced.json)
- **工作流题集**有 4 个虚构业务案例，覆盖故障研判、迁移验收、客服政策判断和采购对账。每道题要求模型核对多份有出入的材料，给出结构化决策和对应证据。[工作流题集](benchmarks/tasks-workflows.json)
- **长任务题集**是一个简体中文的虚构电商平台月结案例。模型分 5 个阶段核对记录、处理补发的更正，最后提交对账结果。[长任务题集](benchmarks/tasks-long.json)
- **公开基准精选**收录 2 道 ARC-AGI-2 网格推理题和 2 道改编自 NVIDIA RULER 的纯合成题。每道题都记录来源、上游版本、许可和改编说明。[公开基准精选](benchmarks/tasks-public.json)
- **配送调度挑战**要求在车辆故障后，为 3 辆车和 13 笔订单制定全局最优方案，并交付路线、服务时间和优化指标。[配送调度挑战](benchmarks/tasks-challenge.json)
- **配送重规划题集**有三个两轮场景。首轮使用同一道配送题，第二轮才给出车辆故障与订单或运力变更。已完成站点固定，模型需要重新优化剩余路线。[配送重规划题集](benchmarks/tasks-replan.json)

## 快速开始

需要 Node.js 22 或更高版本，无需安装依赖。实测时，把项目根目录的 `.env.example` 复制为 `.env`，填入手头的厂商 API Key。命令会自动读取 `.env`，优先使用环境中已设置的同名变量，默认测试已配置 Key 的模型。每轮实测中，每个模型对单阶段题目发起一次计费 API 调用，对长任务的每个实际执行阶段各发起一次。

```sh
node src/cli.mjs
```

没有 API Key 时，可以运行离线演示。演示使用模拟的答案、用量和延迟。

```sh
node src/cli.mjs --demo
```

默认运行基础题集。可用以下命令选择其他题集，添加 `--demo` 即可离线演示。

```sh
node src/cli.mjs --tasks benchmarks/tasks-advanced.json
node src/cli.mjs --tasks benchmarks/tasks-workflows.json
node src/cli.mjs --tasks benchmarks/tasks-long.json --timeout-ms 120000
node src/cli.mjs --tasks benchmarks/tasks-public.json
node src/cli.mjs --tasks benchmarks/tasks-challenge.json --timeout-ms 120000
node src/cli.mjs --tasks benchmarks/tasks-replan.json --timeout-ms 180000
```

只比较指定模型时，运行 `node src/cli.mjs --list-models` 查找模型 ID，再用 `--models` 传入以逗号分隔的 ID。实测时需为明确选中的每个模型配置 Key。可通过 `--catalog FILE` 和 `--tasks FILE` 指定自定义 JSON，或用 `--help` 查看其余选项。运行 `node --test` 检查项目测试。

### 长任务判分

每个阶段会收到自己的提示和此前的对话记录，包括前面阶段的提示与模型实际回复。标准答案仅用于判分。完整但有误的回复仍会进入下一阶段。请求失败、回复不完整或回复为空时，跳过后续阶段。

所有阶段均答对才算完成一个正确任务。实际发出的每个阶段请求都计入任务成本。报告逐阶段记录结果、token 用量和成本，并将各阶段耗时相加作为整个任务的耗时。需要更长的回复时，可通过 `--catalog` 传入自定义模型目录并修改 `maxOutputTokens`。默认目录中每次请求的输出上限为 1,024 token。

## 排名和指标

- **每完成一个正确任务的成本**等于该模型全部请求的可计量成本除以正确完成的任务数。答错、无效 JSON 和截断响应中已计量的消耗都计入成本。准确率的分母包含全部任务尝试。默认准确率达到 80%、至少正确完成一个任务且每次实际请求的用量已知时才有名次。无模型满足条件时，CLI 仍输出报告并返回退出码 `2`。
- **Token 费用**按未缓存输入、缓存读取、缓存写入和输出分别乘以对应的每百万 token 单价，再相加。推理 token 已计入输出，表格同时单列推理 token 用量。模型目录记录参考费率和官方来源。DeepSeek 默认按峰时费率估算，实测前可用当前账户和运行时段适用的费率更新目录。税费、赠金、订阅及缓存存储费以账户账单为准。
- **终端排名**显示供应商、正确完成的任务数、准确率、每个正确任务的成本、总已知成本、输入和输出 token、缓存读取和写入、推理 token、P50 和 P95 耗时以及成本未知的请求数。耗时分位数基于成本已知的任务尝试，采用最近秩法计算。
- **JSON 报告**默认写入 `results/`，记录题集哈希、每次请求的用量和结果、模型版本（厂商返回时）、使用的价格和汇总排名。报告不包含原始模型回复、题目正文或 API Key。已有同名报告时命令会报错，避免覆盖。运行中断时，目标文件中的 `complete: false` 表示整次运行未完成。

## 自定义基准

每个任务提供 `id` 和 `category`。单阶段任务直接提供 `prompt` 和 `expected`。长任务提供按顺序排列的 `stages`，每个阶段包含 `id`、`prompt` 和 `expected`。所有题集都要求 JSON 值完全匹配，判分时忽略对象字段顺序，并保留数组元素顺序。要求模型直接输出 JSON，以便比较结构与值。[模型目录](benchmarks/models.json)

## 许可证

项目代码和原创题集采用 MIT 许可证。公开基准精选沿用上游 Apache-2.0 条款及署名。[MIT 许可证](LICENSE) · [第三方来源和许可](benchmarks/THIRD_PARTY_NOTICES.md)
