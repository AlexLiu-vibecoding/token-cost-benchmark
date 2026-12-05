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
