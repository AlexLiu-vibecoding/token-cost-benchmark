import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';

export function tokenCost(usage, prices) {
  const uncachedInput = usage.inputTokens - usage.cachedInputTokens - usage.cacheWriteInputTokens;
  return (
    uncachedInput * prices.input +
    usage.cachedInputTokens * prices.cachedInput +
    usage.cacheWriteInputTokens * prices.cacheWriteInput +
    usage.outputTokens * prices.output
  ) / 1_000_000;
}

export async function runBenchmark({ models, tasks, repeat, invoke, onResult = () => {} }) {
  const results = [];
  for (let trial = 1; trial <= repeat; trial += 1) {
    for (const task of tasks) {
      // Rotate requests so one model is not consistently earlier in a run.
      const offset = (results.length / models.length) % models.length;
      const order = [...models.slice(offset), ...models.slice(0, offset)];
      for (const model of order) {
        const result = await runTask(model, task, trial, invoke);
        results.push(result);
        onResult(result);
      }
    }
  }
  return results;
}

async function runTask(model, task, trial, invoke) {
  const id = { modelId: model.id, taskId: task.id, category: task.category, trial };
  const start = performance.now();
  let response;
  try {
    response = await invoke(model, task);
  } catch (error) {
    return {
      ...id,
      status: 'request_error',
      latencyMs: performance.now() - start,
      costUsd: null,
      error: error.code ?? 'request_failed',
    };
  }
  const { text, finishReason, actualModel, latencyMs = performance.now() - start, ...usage } = response;

  let status = 'incomplete';
  if (finishReason === 'stop') {
    try {
      status = isDeepStrictEqual(JSON.parse(text), task.expected) ? 'correct' : 'incorrect';
    } catch {
      status = 'invalid_json';
    }
  }
  return {
    ...id,
    status,
    finishReason,
    actualModel,
    latencyMs,
    usage,
    costUsd: tokenCost(usage, model.pricesPerMillion),
  };
}

export function summarize(models, results, minAccuracy) {
  const summaries = models.map((model) => {
    const rows = results.filter(({ modelId }) => modelId === model.id);
    const measured = rows.filter(({ costUsd }) => costUsd !== null);
    const correct = measured.filter(({ status }) => status === 'correct').length;
    const accuracy = correct / rows.length;
    const unknownCostRequests = rows.length - measured.length;
    const knownCostUsd = measured.reduce((total, row) => total + row.costUsd, 0);
    const costPerCorrectUsd = !unknownCostRequests && correct ? knownCostUsd / correct : null;
    const eligible = costPerCorrectUsd !== null && accuracy >= minAccuracy;
    const tokens = {
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      reasoningTokens: 0,
    };
    for (const row of measured) {
      for (const field of Object.keys(tokens)) tokens[field] += row.usage[field];
    }
    const latencies = measured.map((row) => row.latencyMs).sort((a, b) => a - b);
    return {
      modelId: model.id,
      provider: model.provider,
      actualModels: [...new Set(measured.map(({ actualModel }) => actualModel).filter(Boolean))],
      attempted: rows.length,
      correct,
      accuracy,
      unknownCostRequests,
      ...tokens,
      knownCostUsd,
      costPerCorrectUsd,
      p50Ms: percentile(latencies, 0.50),
      p95Ms: percentile(latencies, 0.95),
      eligible,
    };
  });

  const ranked = summaries.filter(({ eligible }) => eligible).sort((a, b) =>
    a.costPerCorrectUsd - b.costPerCorrectUsd || a.modelId.localeCompare(b.modelId),
  );
  return [
    ...ranked.map((summary, index) => ({ rank: index + 1, ...summary })),
    ...summaries.filter(({ eligible }) => !eligible).map((summary) => ({ rank: null, ...summary })),
  ];
}

function percentile(sorted, quantile) {
  return sorted.length ? sorted[Math.ceil(sorted.length * quantile) - 1] : null;
}
