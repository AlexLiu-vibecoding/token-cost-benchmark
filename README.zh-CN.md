# Token Cost Benchmark

[English](README.md) · **简体中文**

比较 OpenAI、Anthropic、Google Gemini 和 DeepSeek，按 **每答对一题的成本（USD）从低到高** 排名。可从三套固定题集中任选一套，各模型使用相同的题目。每套题都包含简体中文和英文。

- **基础题集**有 12 道题，覆盖信息抽取、分类、推理和代码理解。[基础题集](benchmarks/tasks.json)
- **进阶题集**有 8 道题，考查多约束推理、状态变化和代码语义。[进阶题集](benchmarks/tasks-advanced.json)
- **工作流题集**有 4 个虚构业务案例，覆盖故障研判、迁移验收、客服政策判断和采购对账。每道题要求模型核对多份有出入的材料，给出结构化决策和对应证据。[工作流题集](benchmarks/tasks-workflows.json)

## 快速开始

需要 Node.js 22 或更高版本，无需安装依赖。实测时，把项目根目录的 `.env.example` 复制为 `.env`，填入手头的厂商 API Key。命令会自动读取 `.env`，优先使用环境中已设置的同名变量，默认测试已配置 Key 的模型。每轮实测中，每个模型对每道题发起一次计费 API 调用。

```sh
node src/cli.mjs
```

没有 API Key 时，可以运行离线演示。演示使用模拟的答案、用量和延迟。

```sh
node src/cli.mjs --demo
```

默认运行基础题集。可用以下命令运行进阶题集或工作流题集，添加 `--demo` 即可离线演示。

```sh
node src/cli.mjs --tasks benchmarks/tasks-advanced.json
node src/cli.mjs --tasks benchmarks/tasks-workflows.json
```

只比较指定模型时，运行 `node src/cli.mjs --list-models` 查找模型 ID，再用 `--models` 传入以逗号分隔的 ID。实测时需为明确选中的每个模型配置 Key。可通过 `--catalog FILE` 和 `--tasks FILE` 指定自定义 JSON，或用 `--help` 查看其余选项。运行 `node --test` 检查项目测试。

## 排名和指标

- **每答对一题的成本**等于该模型全部请求的可计量成本除以答对次数。答错、无效 JSON 和截断响应中已计量的消耗都计入成本。准确率的分母包含全部尝试。默认准确率达到 80%、至少答对一题且每次请求的用量已知时才有名次。无模型满足条件时，CLI 仍输出报告并返回退出码 `2`。
- **Token 费用**按未缓存输入、缓存读取、缓存写入和输出分别乘以对应的每百万 token 单价，再相加。推理 token 已计入输出，表格同时单列推理 token 用量。模型目录记录参考费率和官方来源。DeepSeek 默认按峰时费率估算，实测前可用当前账户和运行时段适用的费率更新目录。税费、赠金、订阅及缓存存储费以账户账单为准。
- **终端排名**显示供应商、答对数、准确率、每题成本、总已知成本、输入和输出 token、缓存读取和写入、推理 token、P50 和 P95 响应耗时以及成本未知的请求数。耗时分位数采用最近秩法，基于返回有效用量的响应。
- **JSON 报告**默认写入 `results/`，记录题集哈希、每次请求的用量和结果、模型版本（厂商返回时）、使用的价格和汇总排名。报告不包含原始模型回复、题目正文或 API Key。已有同名报告时命令会报错，避免覆盖。运行中断时，目标文件中的 `complete: false` 表示整次运行未完成。

## 自定义基准

每题提供 `id`、`category`、`prompt` 和 `expected`。所有题集都要求 JSON 值完全匹配，判分时忽略对象字段顺序，并保留数组元素顺序。要求模型直接输出 JSON，以便比较结构与值。比较具体业务时可使用代表性题集。[模型目录](benchmarks/models.json)

## 许可证

项目采用 MIT 许可证。[许可证全文](LICENSE)
