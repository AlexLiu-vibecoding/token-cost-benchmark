import assert from 'node:assert/strict';
import test from 'node:test';
import { createProviderClient } from '../src/providers.mjs';

const request = { model: 'fixture-model', prompt: 'Return only JSON.', maxOutputTokens: 1024 };
const call = (provider, fetchImpl) => createProviderClient(provider, 'fixture-key', { fetchImpl })(request);

test('keeps OpenAI cached input and reasoning as subsets of reported totals', async () => {
  const result = await call('openai', (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer fixture-key');
    assert.deepEqual(JSON.parse(options.body), {
      model: request.model, input: request.prompt, max_output_tokens: 1024, store: false,
    });
    return Response.json({
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{}' }] }],
      usage: {
        input_tokens: 100,
        output_tokens: 60,
        input_tokens_details: { cached_tokens: 40 },
        output_tokens_details: { reasoning_tokens: 50 },
      },
    });
  });
  assert.deepEqual(result, {
    text: '{}', finishReason: 'length', actualModel: null, inputTokens: 100, outputTokens: 60,
    cachedInputTokens: 40, cacheWriteInputTokens: 0, reasoningTokens: 50,
  });
});

test('adds Anthropic fresh, cached, and cache-write input counts', async () => {
  const result = await call('anthropic', () => Response.json({
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 40, cache_creation_input_tokens: 20 },
  }));
  assert.deepEqual([result.inputTokens, result.cachedInputTokens, result.cacheWriteInputTokens], [70, 40, 20]);
});

test('adds Gemini billable thinking to candidate tokens and excludes thought text', async () => {
  const result = await call('google', (url, options) => {
    assert.match(url, /\/v1beta\/models\/fixture-model:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], 'fixture-key');
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'hidden' }, { text: '{}' }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30 },
    });
  });
  assert.deepEqual([result.outputTokens, result.reasoningTokens, result.text], [50, 30, '{}']);
});

test('uses DeepSeek cache counters and reports HTTP failures without vendor messages', async () => {
  const result = await call('deepseek', () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '{}', reasoning_content: 'hidden' } }],
    usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 60, prompt_cache_miss_tokens: 40, completion_tokens: 5 },
  }));
  assert.deepEqual([result.inputTokens, result.cachedInputTokens, result.text], [100, 60, '{}']);
  await assert.rejects(
    call('deepseek', () => Response.json({ error: 'sensitive provider detail' }, { status: 429 })),
    { code: 'http_429', message: 'deepseek returned HTTP 429.' },
  );
});

test('replays previous prompts and visible replies in each provider format', async () => {
  const history = [
    { role: 'user', content: 'Stage one' },
    { role: 'assistant', content: '{"stage":1}', reasoning_content: 'Private text' },
    { role: 'user', content: 'Stage two' },
    { role: 'assistant', content: '{"stage":2}' },
  ];
  const messages = [
    { role: 'user', content: 'Stage one' },
    { role: 'assistant', content: '{"stage":1}' },
    { role: 'user', content: 'Stage two' },
    { role: 'assistant', content: '{"stage":2}' },
    { role: 'user', content: request.prompt },
  ];

  for (const provider of ['openai', 'anthropic', 'google', 'deepseek']) {
    let requestBody;
    const invoke = createProviderClient(provider, 'fixture-key', {
      fetchImpl: async (url, options) => {
        requestBody = JSON.parse(options.body);
        return new Response(null, { status: 429 });
      },
    });
    await assert.rejects(invoke({ ...request, history }), { code: 'http_429' });
    const expected = {
      openai: { model: request.model, input: messages, max_output_tokens: 1024, store: false },
      anthropic: { model: request.model, messages, max_tokens: 1024 },
      google: {
        contents: [
          { role: 'user', parts: [{ text: 'Stage one' }] },
          { role: 'model', parts: [{ text: '{"stage":1}' }] },
          { role: 'user', parts: [{ text: 'Stage two' }] },
          { role: 'model', parts: [{ text: '{"stage":2}' }] },
          { role: 'user', parts: [{ text: request.prompt }] },
        ],
        generationConfig: { maxOutputTokens: 1024 },
      },
      deepseek: { model: request.model, messages, max_tokens: 1024 },
    };
    assert.deepEqual(requestBody, expected[provider], provider);
  }
});

test('rejects incomplete or out-of-order history before issuing requests', async () => {
  const invoke = createProviderClient('openai', 'fixture-key', {
    fetchImpl: () => { throw new Error('Unexpected network request'); },
  });
  await assert.rejects(invoke({ ...request, history: [{ role: 'user', content: 'Earlier' }] }), /pairs/);
  await assert.rejects(invoke({
    ...request,
    history: [{ role: 'assistant', content: 'First' }, { role: 'user', content: 'Second' }],
  }), /alternate/);
});
