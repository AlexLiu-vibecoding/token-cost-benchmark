# Token Cost Benchmark

**English** · [简体中文](README.zh-CN.md)

Compare OpenAI, Anthropic, Google Gemini, and DeepSeek by **cost per correct answer in USD**, from lowest to highest. Choose one of three fixed task suites. Every model gets the same tasks, and each suite includes English and Simplified Chinese.

- The **core suite** has 12 tasks covering extraction, classification, reasoning, and code comprehension. [Core suite](benchmarks/tasks.json)
- The **advanced suite** has 8 tasks covering reasoning across multiple constraints, changes in state, and code semantics. [Advanced suite](benchmarks/tasks-advanced.json)
- The **workflow suite** has 4 synthetic workplace cases covering incident triage, migration validation, customer support policy, and procurement reconciliation. Each case asks the model to resolve discrepancies across supplied materials and return structured decisions with supporting evidence. [Workflow suite](benchmarks/tasks-workflows.json)

## Quick start

The benchmark runs on Node.js 22 or later without external dependencies. For a live run, copy `.env.example` to `.env` in the project root and fill in the API keys you have. The command automatically loads `.env` and gives precedence to variables already set in your environment. By default it runs the models with configured keys. Live runs make one billable API call per task per model in each repeat.

```sh
node src/cli.mjs
```

If you have no API keys, use the offline demo. It uses simulated answers, token counts, and latencies.

```sh
node src/cli.mjs --demo
```

The benchmark runs the core suite by default. Use one of the commands below for the advanced or workflow suite. Add `--demo` to try either suite offline.

```sh
node src/cli.mjs --tasks benchmarks/tasks-advanced.json
node src/cli.mjs --tasks benchmarks/tasks-workflows.json
```

To choose specific models, run `node src/cli.mjs --list-models` and pass the catalog IDs to `--models` as a comma-separated list. A live run with `--models` requires keys for all selected models. Use `--catalog FILE` and `--tasks FILE` to supply custom JSON files, or run with `--help` to see the other options. Run `node --test` for the project tests.

## Ranking and metrics

- **Cost per correct answer** is the sum of measured request costs divided by the number of correct answers. Measured costs from incorrect answers, invalid JSON, and truncated responses count toward the total. Every attempt counts toward accuracy. By default, a model ranks if it achieves at least 80% accuracy, answers at least one task correctly, and has measured usage for every request. If no model qualifies, the CLI still writes a report and exits with code `2`.
- **Token cost** is the sum of uncached input, cache reads, cache writes, and output, each charged at its own rate per million tokens. Output already includes reasoning tokens, whose count also appears in a separate column. The model catalog records reference rates and official pricing sources. It uses peak rates for DeepSeek. For live runs, you can update the catalog to match your account and the time of the run. Check your provider bill for taxes, credits, subscriptions, and cache storage fees.
- **The terminal table** shows provider, correct answers, accuracy, cost per correct answer, total known cost, input and output tokens, cache reads and writes, reasoning tokens, P50 and P95 response latency, and the number of requests with unknown costs. Latency percentiles use the nearest-rank method on responses with valid usage.
- **The JSON report** is saved in `results/` by default. It includes a hash of the task suite, usage and outcomes per request, model versions when the provider returns them, the rates used, and the ranking. Raw model replies, prompts, and API keys are omitted. An existing report at the destination triggers an error to prevent overwriting it. If a run is interrupted, `complete: false` in the destination file indicates the run did not finish.

## Customize the benchmark

Each task has an `id`, `category`, `prompt`, and `expected` value. All suites score exact JSON values, ignoring object property order and preserving array order. Ask models to return JSON directly so the benchmark can compare structure and values. Use a representative task suite when comparing models for your own workload. [Model catalog](benchmarks/models.json)

## License

This project is licensed under MIT. [Full license text](LICENSE)
