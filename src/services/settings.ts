import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'
import {
  DEFAULT_REASONING_LEVELS,
  getModelReasoningLevels,
  type ModelMetadata,
  type ProviderConfig,
  type ProviderProtocol,
} from './providers/types.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、深度思考与智能搜索开关、侧边栏收起状态 */
export type Settings = {
  /** 兼容旧版本的当前供应商 API Key 快照。新代码通过 providers 读取。 */
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  imageGeneration: boolean
  siderCollapsed: boolean
  providers: ProviderConfig[]
  activeProviderId: string
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  imageGeneration: 'chat-demo:image-generation',
  siderCollapsed: 'chat-demo:sider-collapsed',
  providers: 'chat-demo:providers',
  activeProviderId: 'chat-demo:active-provider',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const deepSeekReasoningOptions = () => [
  { type: 'toggle' },
  { type: 'effort', values: [...DEFAULT_REASONING_LEVELS] },
]

const DEFAULT_PROVIDER: ProviderConfig = {
  id: 'deepseek',
  name: 'DeepSeek',
  api: 'https://api.deepseek.com',
  protocol: 'anthropic',
  apiKey: null,
  trusted: true,
  modelId: 'deepseek-flash',
  models: {
    'deepseek-flash': {
      id: 'deepseek-flash',
      name: 'DeepSeek Flash',
      reasoning: true,
      reasoningOptions: deepSeekReasoningOptions(),
      attachment: true,
      modalities: { input: ['text', 'image'], output: ['text'] },
      limit: { context: 128000, output: 8192 },
      source: 'builtin',
    },
    'deepseek-v4-pro': {
      id: 'deepseek-v4-pro',
      name: 'DeepSeek V4 Pro',
      reasoning: true,
      reasoningOptions: deepSeekReasoningOptions(),
      attachment: true,
      modalities: { input: ['text', 'image'], output: ['text'] },
      limit: { context: 128000, output: 8192 },
      source: 'builtin',
    },
  },
}

const providerRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const providerProtocol = (value: unknown): ProviderProtocol =>
  value === 'openai-compatible' || value === 'openai-responses' || value === 'anthropic'
    ? value
    : 'anthropic'

const readModelMetadata = (id: string, value: unknown): ModelMetadata | null => {
  if (!providerRecord(value) || typeof value.name !== 'string') {
    return null
  }
  const modalities = providerRecord(value.modalities) ? value.modalities : undefined
  const limit = providerRecord(value.limit) ? value.limit : undefined
  const reasoningOptions = Array.isArray(value.reasoningOptions)
    ? value.reasoningOptions.filter(providerRecord).map((option) => ({
        ...(typeof option.type === 'string' ? { type: option.type } : {}),
        ...(Array.isArray(option.values)
          ? { values: option.values.filter((item): item is string => typeof item === 'string') }
          : {}),
        ...(typeof option.min === 'number' ? { min: option.min } : {}),
        ...(typeof option.max === 'number' ? { max: option.max } : {}),
      }))
    : undefined
  const metadata: ModelMetadata = {
    id,
    name: value.name,
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    reasoning: value.reasoning === true,
    ...(reasoningOptions && reasoningOptions.length > 0 ? { reasoningOptions } : {}),
    attachment: value.attachment === true,
    ...(value.toolCall === true ? { toolCall: true } : {}),
    ...(modalities
      ? {
          modalities: {
            input: Array.isArray(modalities.input)
              ? modalities.input.filter((item): item is string => typeof item === 'string')
              : [],
            output: Array.isArray(modalities.output)
              ? modalities.output.filter((item): item is string => typeof item === 'string')
              : [],
          },
        }
      : {}),
    ...(limit
      ? {
          limit: {
            ...(typeof limit.context === 'number' ? { context: limit.context } : {}),
            ...(typeof limit.output === 'number' ? { output: limit.output } : {}),
          },
        }
      : {}),
    ...(value.source === 'string' ? { source: value.source } : {}),
  }
  if (
    metadata.reasoning &&
    !metadata.reasoningOptions &&
    (id === 'deepseek-flash' || id === 'deepseek-v4-pro')
  ) {
    metadata.reasoningOptions = deepSeekReasoningOptions()
  }
  return metadata
}

const readProvider = (value: unknown): ProviderConfig | null => {
  if (!providerRecord(value)) {
    return null
  }
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.api !== 'string' ||
    typeof value.modelId !== 'string'
  ) {
    return null
  }
  const modelsValue = providerRecord(value.models) ? value.models : {}
  const models = Object.fromEntries(
    Object.entries(modelsValue).flatMap(([id, model]) => {
      const metadata = readModelMetadata(id, model)
      return metadata ? [[id, metadata]] : []
    })
  )
  const protocol = providerProtocol(value.protocol)
  const api = value.api
  return {
    id: value.id,
    name: value.name,
    api,
    ...(Array.isArray(value.env)
      ? { env: value.env.filter((item): item is string => typeof item === 'string') }
      : {}),
    ...(typeof value.npm === 'string' ? { npm: value.npm } : {}),
    protocol,
    apiKey: typeof value.apiKey === 'string' && value.apiKey ? value.apiKey : null,
    trusted: value.trusted === true,
    models,
    modelId: value.modelId,
    ...(typeof value.reasoningEffort === 'string'
      ? { reasoningEffort: value.reasoningEffort }
      : {}),
  }
}

const loadProviders = (): ProviderConfig[] => {
  const legacyApiKey = read(KEYS.apiKey)
  try {
    const saved = JSON.parse(read(KEYS.providers) ?? 'null')
    if (Array.isArray(saved)) {
      const providers = saved
        .map(readProvider)
        .filter((provider): provider is ProviderConfig => !!provider)
      if (providers.length > 0) {
        const defaultProvider = providers.find((provider) => provider.id === DEFAULT_PROVIDER.id)
        if (defaultProvider && !defaultProvider.apiKey && legacyApiKey) {
          defaultProvider.apiKey = legacyApiKey
        }
        return defaultProvider
          ? providers
          : [{ ...DEFAULT_PROVIDER, apiKey: legacyApiKey }, ...providers]
      }
    }
  } catch {
    // Ignore malformed settings and rebuild the default provider.
  }
  return [{ ...DEFAULT_PROVIDER, apiKey: legacyApiKey }]
}

const initialProviders = loadProviders()
const initialActiveProviderId = (() => {
  const saved = read(KEYS.activeProviderId)
  return initialProviders.some((provider) => provider.id === saved)
    ? String(saved)
    : (initialProviders[0]?.id ?? DEFAULT_PROVIDER.id)
})()

const activeProvider = (providers: ProviderConfig[], id: string): ProviderConfig =>
  providers.find((provider) => provider.id === id) ?? providers[0] ?? DEFAULT_PROVIDER

export const useSettings = create<Settings>(() => ({
  apiKey: activeProvider(initialProviders, initialActiveProviderId).apiKey,
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  imageGeneration: read(KEYS.imageGeneration) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  providers: initialProviders,
  activeProviderId: initialActiveProviderId,
}))

const saveProviders = (providers: ProviderConfig[]) =>
  write(KEYS.providers, JSON.stringify(providers))

export const getActiveProvider = (): ProviderConfig => {
  const state = useSettings.getState()
  return activeProvider(state.providers, state.activeProviderId)
}

export const getProvider = (id: string | null | undefined): ProviderConfig => {
  const state = useSettings.getState()
  return activeProvider(state.providers, id ?? state.activeProviderId)
}

export const getActiveModel = (): ModelMetadata | undefined => {
  const provider = getActiveProvider()
  return provider.models[provider.modelId]
}

export const getProviderModel = (
  providerId: string | null | undefined,
  modelId: string | null | undefined
): ModelMetadata | undefined => {
  const provider = getProvider(providerId)
  return modelId ? provider.models[modelId] : undefined
}

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) =>
    provider.id === state.activeProviderId ? { ...provider, apiKey } : provider
  )
  write(KEYS.apiKey, apiKey)
  saveProviders(providers)
  useSettings.setState({ apiKey, providers })
}

export const setProviderApiKey = (providerId: string, apiKey: string | null) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) =>
    provider.id === providerId ? { ...provider, apiKey } : provider
  )
  const current = activeProvider(providers, state.activeProviderId)
  write(KEYS.apiKey, current.apiKey)
  saveProviders(providers)
  useSettings.setState({ apiKey: current.apiKey, providers })
}

export const setActiveProvider = (providerId: string) => {
  const state = useSettings.getState()
  const provider = state.providers.find((item) => item.id === providerId)
  if (!provider) {
    return
  }
  write(KEYS.activeProviderId, provider.id)
  write(KEYS.apiKey, provider.apiKey)
  useSettings.setState({ activeProviderId: provider.id, apiKey: provider.apiKey })
}

export const setProviderModel = (providerId: string, modelId: string) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) =>
    provider.id === providerId && provider.models[modelId]
      ? { ...provider, modelId, reasoningEffort: undefined }
      : provider
  )
  saveProviders(providers)
  useSettings.setState({ providers })
}

export const setProviderReasoningEffort = (providerId: string, reasoningEffort: string | null) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) =>
    provider.id === providerId
      ? { ...provider, ...(reasoningEffort ? { reasoningEffort } : { reasoningEffort: undefined }) }
      : provider
  )
  saveProviders(providers)
  useSettings.setState({ providers })
}

export const setProviderModelMetadata = (providerId: string, model: ModelMetadata) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) => {
    if (provider.id !== providerId) {
      return provider
    }
    const models = { ...provider.models, [model.id]: model }
    const selected = models[provider.modelId]
    return {
      ...provider,
      models,
      ...(provider.reasoningEffort &&
      !getModelReasoningLevels(selected).includes(provider.reasoningEffort)
        ? { reasoningEffort: undefined }
        : {}),
    }
  })
  saveProviders(providers)
  useSettings.setState({ providers })
}

export const addProvider = (provider: ProviderConfig, activate = true) => {
  const state = useSettings.getState()
  const providers = [...state.providers.filter((item) => item.id !== provider.id), provider]
  saveProviders(providers)
  if (activate) {
    write(KEYS.activeProviderId, provider.id)
    write(KEYS.apiKey, provider.apiKey)
    useSettings.setState({ providers, activeProviderId: provider.id, apiKey: provider.apiKey })
  } else {
    useSettings.setState({ providers })
  }
}

export const updateProvider = (providerId: string, update: Partial<ProviderConfig>) => {
  const state = useSettings.getState()
  const providers = state.providers.map((provider) =>
    provider.id === providerId ? { ...provider, ...update, id: provider.id } : provider
  )
  const current = activeProvider(providers, state.activeProviderId)
  saveProviders(providers)
  useSettings.setState({ providers, apiKey: current.apiKey })
}

export const removeProvider = (providerId: string) => {
  const state = useSettings.getState()
  if (state.providers.length <= 1 || providerId === DEFAULT_PROVIDER.id) {
    return
  }
  const providers = state.providers.filter((provider) => provider.id !== providerId)
  const active = activeProvider(providers, state.activeProviderId)
  saveProviders(providers)
  write(KEYS.activeProviderId, active.id)
  write(KEYS.apiKey, active.apiKey)
  useSettings.setState({ providers, activeProviderId: active.id, apiKey: active.apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setImageGeneration = (imageGeneration: boolean) => {
  write(KEYS.imageGeneration, String(imageGeneration))
  useSettings.setState({ imageGeneration })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
