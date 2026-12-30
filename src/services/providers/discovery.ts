import { request } from '../api/client.js'
import { findModelMetadata, loadModelsDevCatalog } from './modelsDev.js'
import type { ModelMetadata, ProviderConfig, ProviderProtocol } from './types.js'

export type ProviderModelRecord = {
  id: string
  name?: string
  description?: string
  reasoning?: boolean
  reasoningOptions?: { type?: string; values?: string[]; min?: number; max?: number }[]
  attachment?: boolean
  modalities?: { input?: string[]; output?: string[] }
  limit?: { context?: number; output?: number }
}

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '')

const apiRoot = (api: string) =>
  trimTrailingSlash(api).replace(/\/(chat\/completions|responses|models)$/, '')

const modelsUrl = (api: string, protocol: ProviderProtocol) => {
  const root = apiRoot(api)
  return protocol === 'anthropic' && !/api\.deepseek\.com$/i.test(root) && !root.endsWith('/v1')
    ? `${root}/v1/models`
    : `${root}/models`
}

const localModelsProxyUrl = (target: string) =>
  `/__provider_models?url=${encodeURIComponent(target)}`

const shouldUseLocalProxy = () =>
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

const authHeaders = (
  provider: Pick<ProviderConfig, 'protocol'>,
  apiKey: string
): Record<string, string> =>
  provider.protocol === 'anthropic'
    ? ({
        'x-api-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
        'anthropic-version': '2023-06-01',
      } satisfies Record<string, string>)
    : ({ Authorization: `Bearer ${apiKey}` } satisfies Record<string, string>)

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const string = (value: unknown) => (typeof value === 'string' ? value : undefined)

const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const stringArray = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const readReasoningOptions = (value: unknown) => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const options = value.flatMap((item) => {
    const option = record(item)
    if (!option) {
      return []
    }
    return [
      {
        ...(string(option.type) ? { type: string(option.type) } : {}),
        ...(stringArray(option.values).length > 0 ? { values: stringArray(option.values) } : {}),
        ...(number(option.min) !== undefined ? { min: number(option.min) } : {}),
        ...(number(option.max) !== undefined ? { max: number(option.max) } : {}),
      },
    ]
  })
  return options.length > 0 ? options : undefined
}

const readModels = (value: unknown): ProviderModelRecord[] => {
  const root = record(value)
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const model = record(item)
      const id = string(model?.id) ?? string(model?.name)
      return id ? [{ id, ...(model ?? {}) }] : []
    })
  }
  const modelsRecord = root ? record(root.models) : null
  const data = Array.isArray(root?.data)
    ? root.data
    : modelsRecord
      ? Object.entries(modelsRecord).map(([id, model]) => ({ id, ...(record(model) ?? {}) }))
      : []
  return data.flatMap((item) => {
    const model = record(item)
    const id = string(model?.id) ?? string(model?.name)
    if (!id) {
      return []
    }
    const modalities = record(model?.modalities)
    const limit = record(model?.limit)
    const inputModalities = stringArray(model?.input_modalities)
    const outputModalities = stringArray(model?.output_modalities)
    const contextLimit = number(model?.context_length) ?? number(model?.context_window)
    const outputLimit = number(model?.max_output_tokens) ?? number(model?.max_tokens)
    const reasoningOptions = readReasoningOptions(model?.reasoning_options)
    const supportsVision = model?.supports_vision === true || inputModalities.includes('image')
    return [
      {
        id,
        ...(string(model?.display_name) || string(model?.name)
          ? { name: string(model?.display_name) ?? string(model?.name) }
          : {}),
        ...(string(model?.description) ? { description: string(model?.description) } : {}),
        ...(model?.reasoning === true || reasoningOptions ? { reasoning: true } : {}),
        ...(reasoningOptions ? { reasoningOptions } : {}),
        ...(model?.attachment === true || supportsVision ? { attachment: true } : {}),
        ...(modalities
          ? {
              modalities: {
                input: stringArray(modalities.input),
                output: stringArray(modalities.output),
              },
            }
          : {}),
        ...(inputModalities.length > 0 || outputModalities.length > 0
          ? { modalities: { input: inputModalities, output: outputModalities } }
          : {}),
        ...(limit
          ? {
              limit: {
                ...(number(limit.context) !== undefined ? { context: number(limit.context) } : {}),
                ...(number(limit.output) !== undefined ? { output: number(limit.output) } : {}),
              },
            }
          : {}),
        ...(contextLimit !== undefined || outputLimit !== undefined
          ? {
              limit: {
                ...(contextLimit !== undefined ? { context: contextLimit } : {}),
                ...(outputLimit !== undefined ? { output: outputLimit } : {}),
              },
            }
          : {}),
      },
    ]
  })
}

const defaultMetadata = (model: ProviderModelRecord): ModelMetadata => ({
  id: model.id,
  name: model.name ?? model.id,
  ...(model.description ? { description: model.description } : {}),
  reasoning: model.reasoning === true,
  ...(model.reasoningOptions ? { reasoningOptions: model.reasoningOptions } : {}),
  attachment: model.attachment === true,
  ...(model.modalities
    ? {
        modalities: {
          input: model.modalities.input ?? ['text'],
          output: model.modalities.output ?? ['text'],
        },
      }
    : { modalities: { input: ['text'], output: ['text'] } }),
  ...(model.limit ? { limit: model.limit } : {}),
  source: 'provider-api',
})

const mergeModelsDevMetadata = async (
  provider: Pick<ProviderConfig, 'id'>,
  models: ProviderModelRecord[]
): Promise<Record<string, ModelMetadata>> => {
  let catalog
  try {
    catalog = await loadModelsDevCatalog()
  } catch {
    catalog = null
  }
  return Object.fromEntries(
    models.map((model) => {
      const metadata =
        catalog &&
        (findModelMetadata(catalog, `${provider.id}/${model.id}`) ??
          findModelMetadata(catalog, model.id))
      const fallback = defaultMetadata(model)
      return [
        model.id,
        metadata
          ? {
              ...metadata,
              id: model.id,
              name: model.name ?? metadata.name,
              ...(model.description ? { description: model.description } : {}),
              source: 'models.dev',
            }
          : fallback,
      ]
    })
  )
}

/** Fetch a provider's model list and enrich each model with models.dev metadata. */
export const fetchProviderModels = async (
  provider: Pick<ProviderConfig, 'id' | 'api' | 'protocol'>,
  apiKey: string,
  signal?: AbortSignal
): Promise<Record<string, ModelMetadata>> => {
  const targetUrl = modelsUrl(provider.api, provider.protocol)
  const headers = authHeaders(provider, apiKey)
  const url = shouldUseLocalProxy() ? localModelsProxyUrl(targetUrl) : targetUrl
  if (shouldUseLocalProxy()) {
    headers['x-provider-api-key'] = apiKey
    headers['x-provider-protocol'] = provider.protocol
    delete headers.Authorization
    delete headers['x-api-key']
    delete headers['anthropic-version']
  }
  const response = await request(url, {
    method: 'GET',
    headers,
    signal,
  })
  return mergeModelsDevMetadata(provider, readModels(await response.json()))
}

export const protocolOptions: { value: ProviderProtocol; label: string }[] = [
  { value: 'openai-compatible', label: 'OpenAI Compatible' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic' },
]
