const profiles = {
  openai: { input: 92, output: 41, reasoning: 0, wrongEvery: 0, latency: 290 },
  anthropic: { input: 95, output: 27, reasoning: 0, wrongEvery: 0, latency: 320 },
  google: { input: 89, output: 49, reasoning: 18, wrongEvery: 12, latency: 230 },
  deepseek: { input: 93, output: 37, reasoning: 9, wrongEvery: 17, latency: 260 },
};

export function invokeDemo(model, task, history) {
  const profile = profiles[model.provider];
  const seed = [...task.id].reduce((sum, character) => sum + character.codePointAt(0), 0);
  const wrong = profile.wrongEvery && seed % profile.wrongEvery === 0;
  const text = wrong ? 'simulated non-JSON reply' : JSON.stringify(task.expected);
  const inputLength = history?.reduce((length, { content }) => length + content.length, task.prompt.length)
    ?? task.prompt.length;
  return {
    text,
    inputTokens: profile.input + Math.floor(inputLength / 4),
    outputTokens: profile.output + seed % 10 + (history ? Math.floor(text.length / 4) : 0),
    cachedInputTokens: model.provider === 'deepseek' && seed % 3 === 0 ? 32 : 0,
    cacheWriteInputTokens: 0,
    reasoningTokens: profile.reasoning,
    finishReason: 'stop',
    actualModel: null,
    latencyMs: profile.latency + seed % 70,
  };
}
