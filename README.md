# Token Cost Benchmark

**English** · [简体中文](README.zh-CN.md)

Compare OpenAI, Anthropic, Google Gemini, and DeepSeek on the same tasks. Models are ranked from lowest to highest **cost per correct answer in USD**. The benchmark includes 12 tasks in English and Simplified Chinese covering extraction, classification, reasoning, and code comprehension.

## Quick start

The benchmark runs on Node.js 22 or later without external dependencies. The offline demo uses simulated answers, token counts, and latencies so you can inspect the ranking and report format.

```sh
node src/cli.mjs --demo
node src/cli.mjs --list-models
node --test
```

For a live run, copy `.env.example` to `.env` and set the API keys for the providers you want to compare. You can also set the same variables in your environment and omit `--env-file=.env`. Each selected model receives the same prompts, with one API call per task per repeat. Providers charge for live API calls.

```sh
node --env-file=.env src/cli.mjs --live
node --env-file=.env src/cli.mjs --live --repeat 3 --min-accuracy 0.8 --out results/comparison.json
```

To compare a subset, pass the catalog IDs from `--list-models` to `--models` as a comma-separated list. Use `--catalog FILE` and `--tasks FILE` to supply custom JSON files. Run with `--help` to see the other options.

## Ranking and metrics

- **Cost per correct answer** is the sum of measured request costs divided by the number of correct answers. Measured costs from incorrect answers, invalid JSON, and truncated responses count toward the total. Every attempt counts toward accuracy. By default, a model ranks if it achieves at least 80% accuracy, answers at least one task correctly, and has measured usage for every request. If no model qualifies, the CLI still writes a report and exits with code `2`.
- **Token cost** is the sum of uncached input, cache reads, cache writes, and output, each charged at its own rate per million tokens. Output already includes reasoning tokens, whose count also appears in a separate column. The model catalog records reference rates and official pricing sources. It uses peak rates for DeepSeek. For live runs, you can update the catalog to match your account and the time of the run. Check your provider bill for taxes, credits, subscriptions, and cache storage fees.
- **The terminal table** shows provider, correct answers, accuracy, cost per correct answer, total known cost, input and output tokens, cache reads and writes, reasoning tokens, P50 and P95 response latency, and the number of requests with unknown costs. Latency percentiles use the nearest-rank method on responses with valid usage.
- **The JSON report** is saved in `results/` by default. It includes a hash of the task suite, usage and outcomes per request, model versions when the provider returns them, the rates used, and the ranking. Raw model replies, prompts, and API keys are omitted. An existing report at the destination triggers an error to prevent overwriting it. If a run is interrupted, `complete: false` in the destination file indicates the run did not finish.

## Customize the benchmark

Each task has an `id`, `category`, `prompt`, and `expected` value. Scoring compares JSON values, ignoring object property order and preserving array order. Ask models to return JSON directly so the benchmark can compare structure and values. The built-in suite measures performance on these 12 tasks. Use a representative suite when comparing models for your own workload. [Model catalog](benchmarks/models.json) · [Bilingual task suite](benchmarks/tasks.json)

## License

This project is licensed under MIT. [Full license text](LICENSE)
