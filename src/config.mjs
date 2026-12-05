import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const providers = new Set(['openai', 'anthropic', 'google', 'deepseek']);
const priceFields = ['input', 'output', 'cachedInput', 'cacheWriteInput'];
const idPattern = /^[a-z0-9][a-z0-9-]*$/;

export async function loadConfig(catalogPath, suitePath, selectedIds) {
  const [catalog, suite] = await Promise.all([readJson(catalogPath), readJson(suitePath)]);

  if (catalog?.currency !== 'USD' || !Array.isArray(catalog.models) || !catalog.models.length) {
    throw new Error('The model catalog must use USD and contain at least one model.');
  }

  const modelsById = new Map();
  for (const model of catalog.models) {
    if (typeof model?.id !== 'string' || !idPattern.test(model.id) || modelsById.has(model.id)) {
      throw new Error('The model catalog contains an invalid or duplicate model ID.');
    }
    const minimumOutputTokens = model.provider === 'openai' ? 16 : 1;
    if (!providers.has(model.provider) || typeof model.model !== 'string' || !model.model.trim() ||
        typeof model.apiKeyEnv !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(model.apiKeyEnv) ||
        !Number.isSafeInteger(model.maxOutputTokens) || model.maxOutputTokens < minimumOutputTokens) {
      throw new Error(`Invalid provider, API model, API key variable or output limit for ${model.id}.`);
    }
    if (priceFields.some((field) => !Number.isFinite(model.pricesPerMillion?.[field]) ||
        model.pricesPerMillion[field] < 0)) {
      throw new Error(`Every token price for ${model.id} must be a finite non-negative number.`);
    }
    if (typeof model.pricingSource !== 'string' || !URL.canParse(model.pricingSource) ||
        new URL(model.pricingSource).protocol !== 'https:' ||
        typeof model.pricingNote !== 'string' || !model.pricingNote.trim()) {
      throw new Error(`A pricing source and pricing note are required for ${model.id}.`);
    }
    modelsById.set(model.id, model);
  }

  if (typeof suite?.name !== 'string' || !suite.name.trim() ||
      !Array.isArray(suite.tasks) || !suite.tasks.length) {
    throw new Error('The task suite must have a name and contain at least one task.');
  }
  const taskIds = new Set();
  for (const task of suite.tasks) {
    if (typeof task?.id !== 'string' || !idPattern.test(task.id) || taskIds.has(task.id) ||
        typeof task.category !== 'string' || !task.category.trim()) {
      throw new Error('Every task needs a unique ID and a category.');
    }
    if (Object.hasOwn(task, 'stages')) {
      if (Object.hasOwn(task, 'prompt') || Object.hasOwn(task, 'expected') ||
          !Array.isArray(task.stages) || task.stages.length < 2) {
        throw new Error(`Task ${task.id} needs at least two stages in place of a top-level prompt and answer.`);
      }
      const stageIds = new Set();
      for (const stage of task.stages) {
        if (typeof stage?.id !== 'string' || !idPattern.test(stage.id) ||
            stageIds.has(stage.id) || !hasPromptAndAnswer(stage)) {
          throw new Error(`Each stage in ${task.id} needs a unique ID, a prompt and an expected JSON value.`);
        }
        stageIds.add(stage.id);
      }
    } else if (!hasPromptAndAnswer(task)) {
      throw new Error(`Task ${task.id} needs a prompt and an expected JSON value.`);
    }
    taskIds.add(task.id);
  }

  const models = selectedIds ? selectedIds.map((id) => {
    const model = modelsById.get(id);
    if (!model) throw new Error(`Unknown model ID ${id}. Available IDs: ${[...modelsById.keys()].join(', ')}.`);
    return model;
  }) : [...modelsById.values()];

  const suiteSha256 = createHash('sha256').update(JSON.stringify(suite)).digest('hex');
  return { models, suite, suiteSha256 };
}

function hasPromptAndAnswer(item) {
  return typeof item.prompt === 'string' && item.prompt.trim() && Object.hasOwn(item, 'expected');
}

async function readJson(path) {
  try {
    // Accept a UTF-8 BOM from Windows text editors.
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Could not read ${path} as a JSON file (${error.code ?? 'invalid JSON'}).`);
  }
}
