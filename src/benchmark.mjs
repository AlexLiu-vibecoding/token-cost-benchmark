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
  if (!task.stages) {
    const { result } = await runRequest(model, task, invoke);
    return { ...id, ...result };
  }

  const stages = [];
  const history = [];
  let stop = false;
  for (const stage of task.stages) {
    if (stop) {
      stages.push({ stageId: stage.id, status: 'skipped', costUsd: null });
      continue;
    }
    const { result, text } = await runRequest(model, stage, invoke, history.slice());
    stages.push({ stageId: stage.id, ...result });
    stop = result.finishReason !== 'stop' || !text.trim();
    if (!stop) history.push({ role: 'user', content: stage.prompt }, { role: 'assistant', content: text });
  }
  const failedRequest = stages.find(({ status }) => status === 'request_error');
  const firstUnsuccessful = stages.find(({ status }) => status !== 'correct');
  return {
    ...id,
    status: failedRequest?.status ?? firstUnsuccessful?.status ?? 'correct',
    ...(failedRequest && { error: failedRequest.error }),
    latencyMs: stages.reduce((total, stage) => total + (stage.latencyMs ?? 0), 0),
    costUsd: failedRequest ? null : stages.reduce((total, stage) => total + (stage.costUsd ?? 0), 0),
    stages,
  };
}

async function runRequest(model, task, invoke, history) {
  const start = performance.now();
  let response;
  try {
    response = history ? await invoke(model, task, history) : await invoke(model, task);
  } catch (error) {
    return {
      text: '',
      result: {
        status: 'request_error',
        latencyMs: performance.now() - start,
        costUsd: null,
        error: error.code ?? 'request_failed',
      },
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
    text,
    result: { status, finishReason, actualModel, latencyMs, usage, costUsd: tokenCost(usage, model.pricesPerMillion) },
  };
}

export function summarize(models, results, minAccuracy) {
  const summaries = models.map((model) => {
    const rows = results.filter(({ modelId }) => modelId === model.id);
    const requests = rows.flatMap((row) => row.stages ?? [row]).filter(({ status }) => status !== 'skipped');
    const measured = requests.filter(({ costUsd }) => costUsd !== null);
    const correct = rows.filter(({ status, costUsd }) => status === 'correct' && costUsd !== null).length;
    const accuracy = correct / rows.length;
    const unknownCostRequests = requests.length - measured.length;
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
    const latencies = rows.filter(({ costUsd }) => costUsd !== null).map((row) => row.latencyMs).sort((a, b) => a - b);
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
