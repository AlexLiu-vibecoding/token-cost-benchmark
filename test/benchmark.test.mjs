import assert from 'node:assert/strict';
import test from 'node:test';
import { runBenchmark, summarize, tokenCost } from '../src/benchmark.mjs';

const prices = { input: 2, cachedInput: 0.2, cacheWriteInput: 3, output: 8 };
const usage = {
  inputTokens: 100,
  cachedInputTokens: 50,
  cacheWriteInputTokens: 20,
  outputTokens: 40,
  reasoningTokens: 30,
};

test('charges each cache bucket and includes reasoning in output exactly once', () => {
  assert.equal(tokenCost(usage, prices), 0.00045);
});

test('scores JSON, includes wrong and truncated responses in cost, and excludes unknown costs', async () => {
  const models = [
    { id: 'expensive', provider: 'anthropic', pricesPerMillion: prices },
    { id: 'cheap', provider: 'google', pricesPerMillion: { ...prices, output: 4 } },
    { id: 'missing-usage', provider: 'openai', pricesPerMillion: prices },
  ];
  const expected = { a: 1, b: [2, 3] };
  const tasks = ['right', 'wrong', 'truncated'].map((id) => ({ id, expected, category: 'reasoning' }));
  const results = await runBenchmark({
    models,
    tasks,
    repeat: 1,
    invoke(model, task) {
      if (model.id === 'missing-usage' && task.id === 'wrong') {
        throw new Error('No usage', { cause: 'provider detail' });
      }
      return {
        ...usage,
        text: task.id === 'wrong' ? '{"b":[3,2],"a":1}' : '{"b":[2,3],"a":1}',
        finishReason: task.id === 'truncated' ? 'length' : 'stop',
        actualModel: model.id,
        latencyMs: { right: 120, wrong: 210, truncated: 470 }[task.id],
      };
    },
  });
  assert.equal(results.length, 9);
  assert.ok(results.every((row) => !Object.hasOwn(row, 'text')));
  const [cheap, expensive, missing] = summarize(models, results, 1 / 3);
  assert.deepEqual([cheap.modelId, expensive.modelId, missing.modelId], ['cheap', 'expensive', 'missing-usage']);
  assert.deepEqual([cheap.rank, expensive.rank, missing.rank], [1, 2, null]);
  assert.equal(cheap.correct, 1);
  assert.equal(cheap.p50Ms, 210);
  assert.equal(cheap.p95Ms, 470);
  assert.equal(cheap.costPerCorrectUsd, 3 * tokenCost(usage, models[1].pricesPerMillion));
  assert.equal(missing.costPerCorrectUsd, null);
  assert.equal(missing.unknownCostRequests, 1);
  assert.ok(summarize(models, results, 0.8).every(({ rank }) => rank === null));
});

test('replays each model’s own replies and prices each stage while grading the entire task', async () => {
  const models = ['complete', 'wrong', 'failed', 'truncated'].map((id) => ({
    id, provider: 'openai', pricesPerMillion: prices,
  }));
  const stages = ['draft', 'revision', 'close'].map((id) => ({ id, prompt: id, expected: id }));
  const task = { id: 'month-end', category: 'reconciliation', stages };
  const traces = new Map();
  const results = await runBenchmark({
    models,
    tasks: [task],
    repeat: 2,
    invoke(model, stage, history) {
      const trace = traces.get(model.id) ?? [];
      trace.push({ stage: stage.id, history });
      traces.set(model.id, trace);
      if (stage.id === 'revision' && model.id === 'failed') {
        throw Object.assign(new Error('Provider failure'), { code: 'network_error' });
      }
      const answer = model.id === 'wrong' && stage.id === 'draft' ? 'wrong draft' : stage.expected;
      return {
        ...usage,
        text: JSON.stringify(answer),
        finishReason: stage.id === 'revision' && model.id === 'truncated' ? 'length' : 'stop',
        actualModel: model.id,
      };
    },
  });

  assert.deepEqual(traces.get('complete').map(({ history }) => history.length), [0, 2, 4, 0, 2, 4]);
  assert.deepEqual(traces.get('wrong')[1].history, [
    { role: 'user', content: 'draft' },
    { role: 'assistant', content: '"wrong draft"' },
  ]);
  for (const [modelId, statuses] of [
    ['complete', ['correct', 'correct', 'correct']],
    ['wrong', ['incorrect', 'correct', 'correct']],
    ['failed', ['correct', 'request_error', 'skipped']],
    ['truncated', ['correct', 'incomplete', 'skipped']],
  ]) {
    for (const row of results.filter((row) => row.modelId === modelId)) {
      assert.deepEqual(row.stages.map(({ status }) => status), statuses);
    }
  }
  assert.doesNotMatch(JSON.stringify(results), /wrong draft|\btext\b/);
  const ranking = Object.fromEntries(summarize(models, results, 0.8).map((row) => [row.modelId, row]));
  assert.equal(ranking.complete.correct, 2);
  assert.equal(ranking.complete.rank, 1);
  assert.equal(ranking.complete.inputTokens, 600);
  assert.ok(Math.abs(ranking.complete.costPerCorrectUsd - 3 * tokenCost(usage, prices)) < 1e-12);
  assert.equal(ranking.wrong.correct, 0);
  assert.equal(ranking.failed.unknownCostRequests, 2);
  assert.equal(ranking.failed.knownCostUsd, 2 * tokenCost(usage, prices));
  assert.equal(ranking.failed.rank, null);
  assert.equal(ranking.truncated.outputTokens, 160);
  assert.equal(ranking.truncated.unknownCostRequests, 0);
});
