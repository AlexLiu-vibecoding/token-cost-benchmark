# Token Cost Benchmark

[English](README.md) · **简体中文**

用同一套题比较 OpenAI、Anthropic、Google Gemini 和 DeepSeek。按 **每答对一题的成本（USD）从低到高** 排名。内置 12 道中英文题，覆盖信息抽取、分类、推理和代码理解。

## 快速开始

需要 Node.js 22 或更高版本，无需安装依赖。离线演示使用模拟的答案、用量和延迟，方便检查排名和报告格式。

```sh
node src/cli.mjs --demo
node src/cli.mjs --list-models
node --test
```

实测时，把 `.env.example` 复制为 `.env`，填写要比较的厂商 API Key。也可以在环境中设置同名变量，并省略 `--env-file=.env`。每个所选模型都会收到同样的题目。每轮运行每题调用一次，实测产生 API 费用。

```sh
node --env-file=.env src/cli.mjs --live
node --env-file=.env src/cli.mjs --live --repeat 3 --min-accuracy 0.8 --out results/comparison.json
```

只比较部分模型时，使用 `--models`，传入从 `--list-models` 查到的模型 ID，多个 ID 用逗号分隔。也可以通过 `--catalog FILE` 和 `--tasks FILE` 指定自定义 JSON。使用 `--help` 查看其余选项。

## 排名和指标

- **每答对一题的成本**等于该模型全部请求的可计量成本除以答对次数。答错、无效 JSON 和截断响应中已计量的消耗都计入成本。准确率的分母包含全部尝试。默认准确率达到 80%、至少答对一题且每次请求的用量已知时才有名次。无模型满足条件时，CLI 仍输出报告并返回退出码 `2`。
- **Token 费用**按未缓存输入、缓存读取、缓存写入和输出分别乘以对应的每百万 token 单价，再相加。推理 token 已计入输出，表格同时单列推理 token 用量。模型目录记录参考费率和官方来源。DeepSeek 默认按峰时费率估算，实测前可用当前账户和运行时段适用的费率更新目录。税费、赠金、订阅及缓存存储费以账户账单为准。
- **终端排名**显示供应商、答对数、准确率、每题成本、总已知成本、输入和输出 token、缓存读取和写入、推理 token、P50 和 P95 响应耗时以及成本未知的请求数。耗时分位数采用最近秩法，基于返回有效用量的响应。
- **JSON 报告**默认写入 `results/`，记录题集哈希、每次请求的用量和结果、模型版本（厂商返回时）、使用的价格和汇总排名。报告不包含原始模型回复、题目正文或 API Key。已有同名报告时命令会报错，避免覆盖。运行中断时，目标文件中的 `complete: false` 表示整次运行未完成。

## 自定义基准

每题提供 `id`、`category`、`prompt` 和 `expected`。判分按 JSON 值比较，忽略对象字段顺序，并保留数组元素顺序。要求模型直接输出 JSON，以便比较结构与值。内置题集衡量这 12 道任务的表现，比较具体业务时可替换为代表性题集。添加模型或题目时可参考以下示例。[模型目录](benchmarks/models.json) · [中英文题集](benchmarks/tasks.json)

## 许可证

项目采用 MIT 许可证。[许可证全文](LICENSE)
