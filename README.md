# Token Cost Benchmark

**English** · [简体中文](README.zh-CN.md)

Compare OpenAI, Anthropic, Google Gemini, and DeepSeek by **cost per correct task in USD**, from lowest to highest. Every model gets the same tasks from the selected suite.

- The **core suite** has 12 tasks covering extraction, classification, reasoning, and code comprehension. [Core suite](benchmarks/tasks.json)
- The **advanced suite** has 8 tasks covering reasoning across multiple constraints, changes in state, and code semantics. [Advanced suite](benchmarks/tasks-advanced.json)
- The **workflow suite** has 4 synthetic workplace cases covering incident triage, migration validation, customer support policy, and procurement reconciliation. Each case asks the model to resolve discrepancies across supplied materials and return structured decisions with supporting evidence. [Workflow suite](benchmarks/tasks-workflows.json)
- The **long-task suite** follows a synthetic marketplace month-end close in Simplified Chinese. The model reconciles records over 5 stages, incorporates late corrections, and delivers a final reconciliation. [Long-task suite](benchmarks/tasks-long.json)
- The **public benchmark sampler** combines 2 ARC-AGI-2 grid reasoning tasks and 2 synthetic tasks adapted from NVIDIA RULER. Each task records its source, upstream revision, license, and adaptations. [Public benchmark sampler](benchmarks/tasks-public.json)
- The **dispatch challenge** asks for an optimal route plan for three vans and 13 orders after a vehicle breakdown. The answer includes the routes, service times, and objective values. [Dispatch challenge](benchmarks/tasks-challenge.json)
- The **dispatch replanning suite** has three two-stage scenarios. Each starts with the same dispatch problem, then reveals a breakdown and updated orders or vehicle limits. Completed stops are fixed, and the model must optimize the remaining routes. [Dispatch replanning suite](benchmarks/tasks-replan.json)

## Quick start

The benchmark runs on Node.js 22 or later without external dependencies. For a live run, copy `.env.example` to `.env` in the project root and fill in the API keys you have. The command automatically loads `.env` and gives precedence to variables already set in your environment. By default it runs the models with configured keys. Each model makes one billable API call for a single-stage task and one per stage reached in a long task, for every repeat.

```sh
node src/cli.mjs
```

If you have no API keys, use the offline demo. It uses simulated answers, token counts, and latencies.

```sh
node src/cli.mjs --demo
```

The benchmark runs the core suite by default. Use one of the commands below to select another suite. Add `--demo` to try any suite offline.

```sh
node src/cli.mjs --tasks benchmarks/tasks-advanced.json
node src/cli.mjs --tasks benchmarks/tasks-workflows.json
node src/cli.mjs --tasks benchmarks/tasks-long.json --timeout-ms 120000
node src/cli.mjs --tasks benchmarks/tasks-public.json
node src/cli.mjs --tasks benchmarks/tasks-challenge.json --timeout-ms 120000
node src/cli.mjs --tasks benchmarks/tasks-replan.json --timeout-ms 180000
```

To choose specific models, run `node src/cli.mjs --list-models` and pass the catalog IDs to `--models` as a comma-separated list. A live run with `--models` requires keys for all selected models. Use `--catalog FILE` and `--tasks FILE` to supply custom JSON files, or run with `--help` to see the other options. Run `node --test` for the project tests.

### Long-task scoring

Each stage receives its own prompt and the conversation so far, including earlier prompts and the model's actual replies. The benchmark holds the reference answers back for scoring. It continues after an incorrect response returned in full. A failed request, an incomplete response, or an empty reply ends the task and marks any remaining stages as skipped.

All stages must be correct for the task to count as correct. Every attempted stage contributes to the task's cost. The report records each stage's status, token usage, and cost, and adds the stage latencies to calculate the task latency. For longer replies, set `maxOutputTokens` in a custom catalog passed with `--catalog`. The default catalog allows 1,024 output tokens per request.

## Ranking and metrics

- **Cost per correct task** is the sum of measured request costs divided by the number of correct tasks. Measured costs from incorrect answers, invalid JSON, and truncated responses count toward the total. Every task attempt counts toward accuracy. By default, a model ranks if it achieves at least 80% accuracy, completes at least one task correctly, and has measured usage for every request it made. If no model qualifies, the CLI still writes a report and exits with code `2`.
- **Token cost** is the sum of uncached input, cache reads, cache writes, and output, each charged at its own rate per million tokens. Output already includes reasoning tokens, whose count also appears in a separate column. The model catalog records reference rates and official pricing sources. It uses peak rates for DeepSeek. For live runs, you can update the catalog to match your account and the time of the run. Check your provider bill for taxes, credits, subscriptions, and cache storage fees.
- **The terminal table** shows provider, correct tasks, accuracy, cost per correct task, total known cost, input and output tokens, cache reads and writes, reasoning tokens, P50 and P95 latency, and the number of requests with unknown costs. Latency percentiles use the nearest-rank method on task attempts with known cost.
- **The JSON report** is saved in `results/` by default. It includes a hash of the task suite, usage and outcomes per request, model versions when the provider returns them, the rates used, and the ranking. Raw model replies, prompts, and API keys are omitted. An existing report at the destination triggers an error to prevent overwriting it. If a run is interrupted, `complete: false` in the destination file indicates the run did not finish.

## Customize the benchmark

Each task has an `id` and `category`. Provide a `prompt` and `expected` value for a single-stage task. For a long task, provide an ordered `stages` array whose entries each have an `id`, `prompt`, and `expected` value. All suites score exact JSON values, ignoring object property order and preserving array order. Ask models to return JSON directly so the benchmark can compare structure and values. [Model catalog](benchmarks/models.json)

## License

Project code and original task suites are licensed under MIT. The public benchmark sampler carries its upstream Apache-2.0 terms and attribution. [MIT license](LICENSE) · [Third-party attribution](benchmarks/THIRD_PARTY_NOTICES.md)
