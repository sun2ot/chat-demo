/**
 * Provider/model metadata used by the browser client.
 * The shape intentionally mirrors the useful parts of models.dev while keeping
 * unknown provider-specific fields out of local settings.
 */
export type ProviderProtocol = 'openai-compatible' | 'openai-responses' | 'anthropic'

export type ReasoningOption = {
  type?: string
  values?: string[]
  min?: number
  max?: number
}

export type ModelModalities = {
  input: string[]
  output: string[]
}

export type ModelLimit = {
  context?: number
  output?: number
}

export type ModelMetadata = {
  id: string
  name: string
  description?: string
  reasoning: boolean
  reasoningOptions?: ReasoningOption[]
  attachment: boolean
  toolCall?: boolean
  modalities?: ModelModalities
  limit?: ModelLimit
  temperature?: boolean
  source?: string
}

export type ProviderConfig = {
  /** OpenCode-style provider id. Model references use `${id}/${modelId}`. */
  id: string
  name: string
  /** Provider root or API base URL. */
  api: string
  /** OpenCode-compatible catalog hints retained for future adapters. */
  env?: string[]
  npm?: string
  protocol: ProviderProtocol
  /** The API key is kept per provider, never shared between providers. */
  apiKey: string | null
  /** A provider from models.dev, as opposed to a user-created provider. */
  trusted: boolean
  /** Models from models.dev or manually entered custom models. */
  models: Record<string, ModelMetadata>
  /** Selected model for this provider. */
  modelId: string
  /** Selected reasoning effort when the model exposes levels. */
  reasoningEffort?: string
}

export type ModelsDevProvider = {
  id: string
  name: string
  api?: string
  npm?: string
  env?: string[]
  models: Record<string, ModelsDevModel>
}

export type ModelsDevModel = {
  id?: string
  name?: string
  description?: string
  reasoning?: boolean
  reasoning_options?: ReasoningOption[]
  attachment?: boolean
  tool_call?: boolean
  modalities?: { input?: unknown; output?: unknown }
  limit?: { context?: unknown; output?: unknown }
  temperature?: boolean
}

export type ModelsDevCatalog = Record<string, ModelsDevProvider>

export const REASONING_LEVELS = ['none', 'low', 'medium', 'high', 'max'] as const
export const DEFAULT_REASONING_LEVELS = ['low', 'medium', 'high', 'max'] as const
const THINKING_OFF_LEVELS = new Set(['none', 'off', 'disabled', 'no_thinking'])

export const isThinkingDisabledLevel = (level: string | null | undefined): boolean =>
  level !== null && level !== undefined && THINKING_OFF_LEVELS.has(level.toLowerCase())

export const getModelReasoningLevels = (model: ModelMetadata | undefined): string[] => {
  if (!model?.reasoning) {
    return []
  }
  const hasToggle = model.reasoningOptions?.some((option) => option.type === 'toggle') ?? false
  const configured = [
    ...new Set(
      model.reasoningOptions?.flatMap((option) => option.values ?? []).filter(Boolean) ?? []
    ),
  ]
  if (configured.length > 0) {
    return hasToggle && !configured.some(isThinkingDisabledLevel)
      ? [...configured, 'none']
      : configured
  }
  return hasToggle ? [...DEFAULT_REASONING_LEVELS, 'none'] : [...DEFAULT_REASONING_LEVELS]
}

export const modelSupportsThinkingOff = (model: ModelMetadata | undefined): boolean => {
  if (!model?.reasoning) {
    return true
  }
  return (
    model.reasoningOptions?.some(
      (option) => option.type === 'toggle' || option.values?.some(isThinkingDisabledLevel)
    ) ?? false
  )
}
