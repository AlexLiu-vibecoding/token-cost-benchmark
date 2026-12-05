import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runBenchmark, summarize } from './benchmark.mjs';
import { loadConfig } from './config.mjs';
import { invokeDemo } from './demo.mjs';
import { createProviderClient } from './providers.mjs';

const defaultCatalog = new URL('../benchmarks/models.json', import.meta.url);
const defaultSuite = new URL('../benchmarks/tasks.json', import.meta.url);
const help = `Token Cost Benchmark (Node.js 22+)

Usage:
  node src/cli.mjs --demo
  node --env-file=.env src/cli.mjs --live [options]
  node src/cli.mjs --list-models

Options:
  --models IDS          Comma-separated catalog IDs (default: all)
  --catalog FILE        Custom model catalog JSON
  --tasks FILE          Custom task suite JSON
  --repeat N            Attempts per model and task (default: 1)
  --min-accuracy N      Minimum fraction correct, 0 to 1 (default: 0.8)
  --timeout-ms N        Timeout per request (default: 30000)
  --out FILE            JSON report path (default: results/<mode>-<timestamp>.json)
  --help                Show this help
`;

async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      demo: { type: 'boolean' },
      live: { type: 'boolean' },
      'list-models': { type: 'boolean' },
      models: { type: 'string' },
      catalog: { type: 'string' },
      tasks: { type: 'string' },
      repeat: { type: 'string', default: '1' },
      'min-accuracy': { type: 'string', default: '0.8' },
      'timeout-ms': { type: 'string', default: '30000' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  });

  if (values.help || !args.length) {
    console.log(help);
    return;
  }
  if ([values.demo, values.live, values['list-models']].filter(Boolean).length !== 1) {
    throw new Error('Choose one of --demo, --live or --list-models.');
  }
  const selectedIds = values.models?.split(',').map((id) => id.trim());
  if (selectedIds && (selectedIds.some((id) => !id) || new Set(selectedIds).size !== selectedIds.length)) {
    throw new Error('--models requires a comma-separated list of unique, non-empty model IDs.');
  }
  const { models, suite, suiteSha256 } = await loadConfig(
    values.catalog ?? defaultCatalog, values.tasks ?? defaultSuite, selectedIds,
  );
  if (values['list-models']) {
    console.table(models.map(({ id, provider, model, apiKeyEnv }) => ({ id, provider, model, apiKeyEnv })));
    return;
  }

  const repeat = positiveInteger(values.repeat, '--repeat');
  const timeoutMs = positiveInteger(values['timeout-ms'], '--timeout-ms', 2147483647);
  const minAccuracy = Number(values['min-accuracy']);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(values['min-accuracy']) || minAccuracy > 1) {
    throw new Error('--min-accuracy must be a fraction from 0 to 1.');
  }

  const mode = values.demo ? 'demo' : 'live';
  const invoke = values.demo ? invokeDemo : liveInvoker(models, timeoutMs);
  const startedAt = new Date().toISOString();
  const output = resolve(values.out ?? `results/${mode}-${startedAt.replace(/[:.]/g, '-')}.json`);
  await mkdir(dirname(output), { recursive: true });
  // Reserve the destination before making billable requests.
  const initialReport = { schemaVersion: 1, mode, currency: 'USD', startedAt, complete: false };
  await writeFile(output, `${JSON.stringify(initialReport, null, 2)}\n`, { flag: 'wx' });
  console.log(`${values.demo ? 'DEMO (simulated)' : 'LIVE'} | ${suite.name} | ${models.length} models × ${suite.tasks.length} tasks × ${repeat}`);

  const results = await runBenchmark({
    models,
    tasks: suite.tasks,
    repeat,
    invoke,
    onResult: ({ status, error, modelId, taskId, trial }) => {
      if (status === 'request_error') console.error(`${modelId} / ${taskId} / ${trial}: ${error}`);
    },
  });
  const ranking = summarize(models, results, minAccuracy);
  const report = {
    ...initialReport,
    complete: true,
    finishedAt: new Date().toISOString(),
    suite: { name: suite.name, sha256: suiteSha256, taskCount: suite.tasks.length },
    repeat,
    minAccuracy,
    timeoutMs,
    models: models.map(({ apiKeyEnv, ...model }) => model),
    ranking,
    results,
  };
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);

  printRanking(ranking, minAccuracy);
  console.log(`Report: ${output}`);
  if (!ranking.some(({ eligible }) => eligible)) process.exitCode = 2;
}

function positiveInteger(raw, option, max = Number.MAX_SAFE_INTEGER) {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < 1 || value > max) {
    throw new Error(`${option} must be a positive integer up to ${max}.`);
  }
  return value;
}

function liveInvoker(models, timeoutMs) {
  const missing = [...new Set(models.map(({ apiKeyEnv }) => apiKeyEnv))]
    .filter((name) => !process.env[name]?.trim());
  if (missing.length) throw new Error(`Missing API keys: ${missing.join(', ')}. Use --models to select a subset.`);
  const clients = new Map(models.map(({ id, provider, apiKeyEnv }) => [
    id, createProviderClient(provider, process.env[apiKeyEnv], { timeoutMs }),
  ]));
  return (model, task) => clients.get(model.id)({
    model: model.model, prompt: task.prompt, maxOutputTokens: model.maxOutputTokens,
  });
}

function printRanking(ranking, minAccuracy) {
  const total = (amount) => amount === null ? '—' : amount.toPrecision(6);
  const latency = (value) => value === null ? '—' : value.toFixed(0);
  console.log(`Accuracy floor: ${(minAccuracy * 100).toFixed(1)}% | Costs in USD`);
  console.table(ranking.map((row) => ({
    Rank: row.rank ?? '—',
    Model: row.modelId,
    Provider: row.provider,
    'Correct / all': `${row.correct}/${row.attempted}`,
    'Accuracy %': (row.accuracy * 100).toFixed(1),
    'USD / correct': total(row.costPerCorrectUsd),
    'Known USD': total(row.knownCostUsd),
    'In / out tokens': `${row.inputTokens}/${row.outputTokens}`,
    'Cache read / write': `${row.cachedInputTokens}/${row.cacheWriteInputTokens}`,
    'Reasoning tokens': row.reasoningTokens,
    'P50 / P95 ms': `${latency(row.p50Ms)}/${latency(row.p95Ms)}`,
    'Unknown cost': row.unknownCostRequests,
  })));
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
