import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { parseArgs } from 'node:util';
import { runBenchmark, summarize } from './benchmark.mjs';
import { loadConfig } from './config.mjs';
import { invokeDemo } from './demo.mjs';
import { createProviderClient } from './providers.mjs';

const defaultCatalog = new URL('../benchmarks/models.json', import.meta.url);
const defaultSuite = new URL('../benchmarks/tasks.json', import.meta.url);
const envFile = new URL('../.env', import.meta.url);
const help = `Token Cost Benchmark (Node.js 22+)

Usage:
  node src/cli.mjs [options]        Run live with the configured API keys
  node src/cli.mjs --demo           Run offline with simulated results
  node src/cli.mjs --list-models

Live mode reads .env from the project root and also accepts environment variables.

Options:
  --models IDS          Comma-separated catalog IDs (live default: models with keys)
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

  if (values.help) {
    console.log(help);
    return;
  }
  if ([values.demo, values.live, values['list-models']].filter(Boolean).length > 1) {
    throw new Error('Use at most one of --demo, --live and --list-models.');
  }
  const selectedIds = values.models?.split(',').map((id) => id.trim());
  if (selectedIds && (selectedIds.some((id) => !id) || new Set(selectedIds).size !== selectedIds.length)) {
    throw new Error('--models requires a comma-separated list of unique, non-empty model IDs.');
  }
  const { models: requestedModels, suite, suiteSha256 } = await loadConfig(
    values.catalog ?? defaultCatalog, values.tasks ?? defaultSuite, selectedIds,
  );
  if (values['list-models']) {
    console.table(requestedModels.map(({ id, provider, model, apiKeyEnv }) => ({ id, provider, model, apiKeyEnv })));
    return;
  }

  const repeat = positiveInteger(values.repeat, '--repeat');
  const timeoutMs = positiveInteger(values['timeout-ms'], '--timeout-ms', 2147483647);
  const minAccuracy = Number(values['min-accuracy']);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(values['min-accuracy']) || minAccuracy > 1) {
    throw new Error('--min-accuracy must be a fraction from 0 to 1.');
  }

  const mode = values.demo ? 'demo' : 'live';
  const models = values.demo ? requestedModels : selectLiveModels(requestedModels, selectedIds);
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

function selectLiveModels(requestedModels, selectedIds) {
  try {
    loadEnvFile(envFile);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`Could not load the project .env file (${error.code ?? 'invalid file'}).`);
    }
  }

  const available = requestedModels.filter(({ apiKeyEnv }) => process.env[apiKeyEnv]?.trim());
  const skipped = requestedModels.filter(({ apiKeyEnv }) => !process.env[apiKeyEnv]?.trim());
  if (!available.length || (selectedIds && skipped.length)) {
    const missingKeys = [...new Set(skipped.map(({ apiKeyEnv }) => apiKeyEnv))];
    throw new Error(`Missing API keys: ${missingKeys.join(', ')}. Set them in .env or the environment, or use --demo for an offline run.`);
  }
  if (skipped.length) {
    console.log(`Skipped models without API keys: ${skipped.map(({ id }) => id).join(', ')}`);
  }
  return available;
}

function liveInvoker(models, timeoutMs) {
  const clients = new Map(models.map(({ id, provider, apiKeyEnv }) => [
    id, createProviderClient(provider, process.env[apiKeyEnv], { timeoutMs }),
  ]));
  return (model, task, history) => clients.get(model.id)({
    model: model.model, prompt: task.prompt, maxOutputTokens: model.maxOutputTokens, history,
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
