import type {
  ModelMetadata,
  ModelsDevCatalog,
  ModelsDevModel,
  ModelsDevProvider,
  ProviderConfig,
  ProviderProtocol,
} from './types.js'

export const MODELS_DEV_API = 'https://models.dev/api.json?type=all'

/** A few first-party providers omit `api` because their SDK has a built-in URL. */
const KNOWN_PROVIDER_APIS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta/openai',
  cohere: 'https://api.cohere.com/compatibility/v1',
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
  xai: 'https://api.x.ai/v1',
  togetherai: 'https://api.together.xyz/v1',
  deepinfra: 'https://api.deepinfra.com/v1/openai',
  'fireworks-ai': 'https://api.fireworks.ai/inference/v1',
  perplexity: 'https://api.perplexity.ai',
  cerebras: 'https://api.cerebras.ai/v1',
}

let catalogCache: ModelsDevCatalog | null = null
let catalogRequest: Promise<ModelsDevCatalog> | null = null

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const string = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const normalizeReasoningOptions = (value: unknown) => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const options = value.flatMap((item) => {
    const source = record(item)
    if (!source) {
      return []
    }
    const option = {
      ...(string(source.type) ? { type: string(source.type) } : {}),
      ...(stringArray(source.values).length > 0 ? { values: stringArray(source.values) } : {}),
      ...(finiteNumber(source.min) !== undefined ? { min: finiteNumber(source.min) } : {}),
      ...(finiteNumber(source.max) !== undefined ? { max: finiteNumber(source.max) } : {}),
    }
    return Object.keys(option).length > 0 ? [option] : []
  })
  return options.length > 0 ? options : undefined
}

const normalizeModel = (id: string, value: unknown, source: string): ModelMetadata | null => {
  const item = record(value)
  if (!item) {
    return null
  }
  const modalities = record(item.modalities)
  const limit = record(item.limit)
  const input = stringArray(modalities?.input)
  const output = stringArray(modalities?.output)
  // The provider map key is the id sent to the provider. Keep it stable even
  // when models.dev also exposes a canonical cross-provider id.
  const modelId = id
  const reasoningOptionsValue = item.reasoning_options ?? item.reasoningOptions
  const toolCallValue = item.tool_call ?? item.toolCall
  const reasoningOptions = normalizeReasoningOptions(reasoningOptionsValue)
  return {
    id: modelId,
    name: string(item.name) ?? modelId,
    ...(string(item.description) ? { description: string(item.description) } : {}),
    reasoning: item.reasoning === true,
    ...(reasoningOptions ? { reasoningOptions } : {}),
    attachment: item.attachment === true,
    ...(toolCallValue === true ? { toolCall: true } : {}),
    ...(input.length > 0 || output.length > 0 ? { modalities: { input, output } } : {}),
    ...(limit &&
    (finiteNumber(limit.context) !== undefined || finiteNumber(limit.output) !== undefined)
      ? {
          limit: {
            ...(finiteNumber(limit.context) !== undefined
              ? { context: finiteNumber(limit.context) }
              : {}),
            ...(finiteNumber(limit.output) !== undefined
              ? { output: finiteNumber(limit.output) }
              : {}),
          },
        }
      : {}),
    ...(item.temperature === true ? { temperature: true } : {}),
    source,
  }
}

const normalizeProvider = (id: string, value: unknown): ModelsDevProvider | null => {
  const item = record(value)
  if (!item) {
    return null
  }
  const modelsRecord = record(item.models)
  if (!modelsRecord) {
    return null
  }
  const models = Object.fromEntries(
    Object.entries(modelsRecord).flatMap(([modelId, model]) => {
      const normalized = normalizeModel(modelId, model, id)
      return normalized ? [[modelId, normalized]] : []
    })
  ) as Record<string, ModelsDevModel>
  return {
    id,
    name: string(item.name) ?? id,
    ...(string(item.api) || KNOWN_PROVIDER_APIS[id]
      ? { api: string(item.api) ?? KNOWN_PROVIDER_APIS[id] }
      : {}),
    ...(string(item.npm) ? { npm: string(item.npm) } : {}),
    env: stringArray(item.env),
    models,
  }
}

export const normalizeModelsDevCatalog = (value: unknown): ModelsDevCatalog => {
  const root = record(value)
  if (!root) {
    throw new Error('Invalid models.dev response')
  }
  return Object.fromEntries(
    Object.entries(root).flatMap(([id, provider]) => {
      const normalized = normalizeProvider(id, provider)
      return normalized ? [[id, normalized]] : []
    })
  ) as ModelsDevCatalog
}

/** Fetch once per page load. A later call can still use the last successful cache. */
export const loadModelsDevCatalog = async (signal?: AbortSignal): Promise<ModelsDevCatalog> => {
  if (catalogCache) {
    return catalogCache
  }
  if (!catalogRequest) {
    catalogRequest = fetch(MODELS_DEV_API, { signal: signal ?? undefined })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`models.dev returned ${response.status}`)
        }
        const catalog = normalizeModelsDevCatalog(await response.json())
        catalogCache = catalog
        return catalog
      })
      .finally(() => {
        catalogRequest = null
      })
  }
  return catalogRequest
}

export const clearModelsDevCache = () => {
  catalogCache = null
}

export const inferProviderProtocol = (
  provider: Pick<ModelsDevProvider, 'id' | 'npm'>
): ProviderProtocol =>
  provider.npm?.includes('anthropic') ||
  provider.id.includes('anthropic') ||
  provider.id === 'deepseek'
    ? 'anthropic'
    : provider.id === 'openai' || provider.npm === '@ai-sdk/openai'
      ? 'openai-responses'
      : 'openai-compatible'

export const providerFromModelsDev = (provider: ModelsDevProvider): ProviderConfig => ({
  id: provider.id,
  name: provider.name,
  api: provider.api ?? '',
  ...(provider.env && provider.env.length > 0 ? { env: provider.env } : {}),
  ...(provider.npm ? { npm: provider.npm } : {}),
  protocol: inferProviderProtocol(provider),
  apiKey: null,
  trusted: true,
  models: Object.fromEntries(
    Object.entries(provider.models).flatMap(([id, model]) => {
      const normalized = normalizeModel(id, model, provider.id)
      return normalized ? [[id, normalized]] : []
    })
  ),
  modelId: Object.keys(provider.models)[0] ?? '',
})

export const findModelMetadata = (
  catalog: ModelsDevCatalog,
  reference: string
): ModelMetadata | undefined => {
  const [providerId, ...modelParts] = reference.split('/')
  const modelId = modelParts.length > 0 ? modelParts.join('/') : reference
  const direct = catalog[providerId]?.models[modelId]
  if (direct) {
    return normalizeModel(modelId, direct, providerId) ?? undefined
  }
  for (const [id, provider] of Object.entries(catalog)) {
    const candidate = provider.models[reference] ?? provider.models[modelId]
    if (candidate) {
      return normalizeModel(reference, candidate, id) ?? undefined
    }
  }
  return undefined
}
