const ENDPOINTS = {
  openai: 'https://api.openai.com/v1/responses',
  anthropic: 'https://api.anthropic.com/v1/messages',
  google: 'https://generativelanguage.googleapis.com/v1beta/models/',
  deepseek: 'https://api.deepseek.com/chat/completions',
};

const PROVIDER_FINISH_REASONS = {
  anthropic: {
    end_turn: 'stop',
    stop_sequence: 'stop',
    max_tokens: 'length',
    model_context_window_exceeded: 'length',
    refusal: 'refusal',
    tool_use: 'tool_calls',
  },
  google: {
    STOP: 'stop',
    MAX_TOKENS: 'length',
    SAFETY: 'content_filter',
    RECITATION: 'content_filter',
    BLOCKLIST: 'content_filter',
    PROHIBITED_CONTENT: 'content_filter',
    SPII: 'content_filter',
    MODEL_ARMOR: 'content_filter',
    MALFORMED_FUNCTION_CALL: 'tool_calls',
    UNEXPECTED_TOOL_CALL: 'tool_calls',
  },
  deepseek: {
    stop: 'stop',
    length: 'length',
    content_filter: 'content_filter',
    tool_calls: 'tool_calls',
    insufficient_system_resource: 'error',
  },
};

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function tokenCount(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw providerError('invalid_usage', `Invalid or missing token usage (${field}).`);
  }
  return value;
}

function optionalCount(value, field) {
  return value === undefined ? 0 : tokenCount(value, field);
}

function partsList(parts) {
  return Array.isArray(parts) ? parts.filter((part) => part && typeof part === 'object') : [];
}

function textParts(parts, partType) {
  return partsList(parts)
    .filter((part) => part.type === partType && typeof part.text === 'string')
    .map((part) => part.text)
    .join('');
}

function normalizeOpenAI(response) {
  const usage = response.usage;
  const parts = partsList(response.output)
    .filter((item) => item.type === 'message' && item.role === 'assistant')
    .flatMap((item) => partsList(item.content));

  let finishReason = 'unknown';
  if (response.status === 'completed') {
    finishReason = parts.some((part) => part.type === 'refusal') ? 'refusal' : 'stop';
  } else if (response.status === 'incomplete') {
    if (response.incomplete_details?.reason === 'max_output_tokens') {
      finishReason = 'length';
    } else if (response.incomplete_details?.reason === 'content_filter') {
      finishReason = 'content_filter';
    }
  } else if (response.status === 'failed' || response.status === 'cancelled') {
    finishReason = 'error';
  }

  return {
    text: textParts(parts, 'output_text'),
    inputTokens: tokenCount(usage?.input_tokens, 'input_tokens'),
    outputTokens: tokenCount(usage?.output_tokens, 'output_tokens'),
    cachedInputTokens: optionalCount(usage?.input_tokens_details?.cached_tokens, 'cached_tokens'),
    reasoningTokens: optionalCount(usage?.output_tokens_details?.reasoning_tokens, 'reasoning_tokens'),
    finishReason,
    actualModel: response.model,
  };
}

function finishReason(provider, reason) {
  const reasons = PROVIDER_FINISH_REASONS[provider];
  return Object.hasOwn(reasons, reason) ? reasons[reason] : 'unknown';
}

function normalizeAnthropic(response) {
  const usage = response.usage;
  const cachedInputTokens = optionalCount(usage?.cache_read_input_tokens, 'cache_read_input_tokens');
  const cacheWriteInputTokens = optionalCount(
    usage?.cache_creation_input_tokens,
    'cache_creation_input_tokens',
  );
  // Anthropic reports fresh, read, and write input as separate billable counters.
  const freshInputTokens = tokenCount(usage?.input_tokens, 'input_tokens');

  return {
    text: textParts(response.content, 'text'),
    inputTokens: freshInputTokens + cachedInputTokens + cacheWriteInputTokens,
    outputTokens: tokenCount(usage?.output_tokens, 'output_tokens'),
    cachedInputTokens,
    cacheWriteInputTokens,
    finishReason: finishReason('anthropic', response.stop_reason),
    actualModel: response.model,
  };
}

function normalizeGoogle(response) {
  const usage = response.usageMetadata;
  const candidate = response.candidates?.[0];
  const inputTokens = tokenCount(usage?.promptTokenCount, 'promptTokenCount');
  const reasoningTokens = optionalCount(usage?.thoughtsTokenCount, 'thoughtsTokenCount');
  let candidateTokens = usage?.candidatesTokenCount;
  // Gemini can omit zero-valued counts from a blocked or empty response.
  if (candidateTokens === undefined && usage?.totalTokenCount === inputTokens + reasoningTokens) {
    candidateTokens = 0;
  }
  const outputTokens = tokenCount(candidateTokens, 'candidatesTokenCount') + reasoningTokens;
  const parts = partsList(candidate?.content?.parts);

  return {
    text: parts
      .filter((part) => !part.thought && typeof part.text === 'string')
      .map((part) => part.text)
      .join(''),
    inputTokens,
    outputTokens,
    cachedInputTokens: optionalCount(usage?.cachedContentTokenCount, 'cachedContentTokenCount'),
    reasoningTokens,
    finishReason: response.promptFeedback?.blockReason
      ? 'content_filter'
      : finishReason('google', candidate?.finishReason),
    actualModel: response.modelVersion,
  };
}

function normalizeDeepSeek(response) {
  const usage = response.usage;
  const choice = response.choices?.[0];
  const inputTokens = tokenCount(usage?.prompt_tokens, 'prompt_tokens');
  const cachedInputTokens = optionalCount(usage?.prompt_cache_hit_tokens, 'prompt_cache_hit_tokens');
  if (usage?.prompt_cache_miss_tokens !== undefined) {
    const cacheMisses = tokenCount(usage.prompt_cache_miss_tokens, 'prompt_cache_miss_tokens');
    if (inputTokens !== cachedInputTokens + cacheMisses) {
      throw providerError('invalid_usage', 'DeepSeek input tokens disagree with its cache counters.');
    }
  }

  return {
    text: choice?.message?.content ?? '',
    inputTokens,
    outputTokens: tokenCount(usage?.completion_tokens, 'completion_tokens'),
    cachedInputTokens,
    reasoningTokens: optionalCount(usage?.completion_tokens_details?.reasoning_tokens, 'reasoning_tokens'),
    finishReason: finishReason('deepseek', choice?.finish_reason),
    actualModel: response.model,
  };
}

const NORMALIZERS = {
  openai: normalizeOpenAI,
  anthropic: normalizeAnthropic,
  google: normalizeGoogle,
  deepseek: normalizeDeepSeek,
};

function requestFor(provider, apiKey, { model, prompt, messages, maxOutputTokens }) {
  const headers = { 'Content-Type': 'application/json' };
  if (provider === 'openai') {
    return {
      url: ENDPOINTS.openai,
      headers: { ...headers, Authorization: `Bearer ${apiKey}` },
      body: {
        model, input: messages.length === 1 ? prompt : messages,
        max_output_tokens: maxOutputTokens, store: false,
      },
    };
  }
  if (provider === 'anthropic') {
    return {
      url: ENDPOINTS.anthropic,
      headers: { ...headers, 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: { model, messages, max_tokens: maxOutputTokens },
    };
  }
  if (provider === 'google') {
    const modelId = model.replace(/^models\//u, '');
    return {
      url: `${ENDPOINTS.google}${encodeURIComponent(modelId)}:generateContent`,
      headers: { ...headers, 'x-goog-api-key': apiKey },
      body: {
        contents: messages.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [{ text: content }],
        })),
        generationConfig: { maxOutputTokens },
      },
    };
  }
  return {
    url: ENDPOINTS.deepseek,
    headers: { ...headers, Authorization: `Bearer ${apiKey}` },
    body: { model, messages, max_tokens: maxOutputTokens },
  };
}

function conversationMessages(history, prompt) {
  if (!Array.isArray(history) || history.length % 2 !== 0) {
    throw new Error('History must contain complete user and assistant pairs.');
  }
  const messages = [];
  for (const [index, message] of history.entries()) {
    const role = index % 2 === 0 ? 'user' : 'assistant';
    if (message?.role !== role || typeof message.content !== 'string' || !message.content.trim()) {
      throw new Error('History must alternate user and assistant messages with non-empty text.');
    }
    messages.push({ role, content: message.content });
  }
  messages.push({ role: 'user', content: prompt });
  return messages;
}

export function createProviderClient(
  provider,
  apiKey,
  { timeoutMs = 30000, fetchImpl = globalThis.fetch } = {},
) {
  if (!Object.hasOwn(ENDPOINTS, provider)) {
    throw new Error('Unsupported provider.');
  }
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error(`${provider} requires an API key.`);
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    throw new Error('Timeout must be a positive integer no greater than 2147483647 ms.');
  }

  return async function invoke({ model, prompt, history = [], maxOutputTokens }) {
    const minimumOutputTokens = provider === 'openai' ? 16 : 1;
    if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < minimumOutputTokens) {
      throw new Error(`${provider} requires maxOutputTokens of at least ${minimumOutputTokens}.`);
    }
    if (typeof model !== 'string' || !model.trim() || typeof prompt !== 'string') {
      throw new Error('A model ID and string prompt are required.');
    }

    const messages = conversationMessages(history, prompt);
    const { url, headers, body } = requestFor(provider, apiKey.trim(), {
      model, prompt, messages, maxOutputTokens,
    });
    const signal = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      });
    } catch {
      if (signal.aborted) throw providerError('timeout', `${provider} request timed out.`);
      throw providerError('network_error', `${provider} request failed.`);
    }
    if (!response.ok) {
      // Discard error bodies because vendors can echo request data in them.
      await response.body?.cancel().catch(() => {});
      throw providerError(`http_${response.status}`, `${provider} returned HTTP ${response.status}.`);
    }

    let result;
    try {
      result = await response.json();
    } catch {
      if (signal.aborted) throw providerError('timeout', `${provider} request timed out.`);
      throw providerError('invalid_response', `${provider} returned invalid JSON.`);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw providerError('invalid_response', `${provider} returned an invalid response.`);
    }

    const normalized = {
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      reasoningTokens: 0,
      ...NORMALIZERS[provider](result),
    };
    tokenCount(normalized.inputTokens, 'inputTokens');
    tokenCount(normalized.outputTokens, 'outputTokens');
    if (normalized.cachedInputTokens + normalized.cacheWriteInputTokens > normalized.inputTokens
      || normalized.reasoningTokens > normalized.outputTokens) {
      throw providerError('invalid_usage', `${provider} returned inconsistent token totals.`);
    }
    return {
      ...normalized,
      text: typeof normalized.text === 'string' ? normalized.text : '',
      actualModel: typeof normalized.actualModel === 'string' ? normalized.actualModel : null,
    };
  };
}
