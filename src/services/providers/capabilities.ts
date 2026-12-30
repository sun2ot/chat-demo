import type { ModelMetadata, ProviderConfig } from './types.js'

/**
 * DeepSeek 的扩展接口（联网搜索、链接阅读、Files 解析）只属于官方内置供应商。
 * 第三方供应商无论模型名称如何，都按用户配置的协议处理。
 */
export const usesDeepseekExtensions = (provider: Pick<ProviderConfig, 'id'>): boolean =>
  provider.id === 'deepseek'

export const providerSupportsSearch = (
  provider: Pick<ProviderConfig, 'id' | 'protocol'>
): boolean =>
  usesDeepseekExtensions(provider) ||
  provider.protocol === 'openai-responses' ||
  provider.protocol === 'anthropic'

export const providerSupportsImageGeneration = (
  provider: Pick<ProviderConfig, 'id' | 'protocol'>
): boolean => provider.protocol === 'openai-responses' && !usesDeepseekExtensions(provider)

export const modelSupportsAttachments = (model: ModelMetadata | undefined): boolean => {
  if (!model) {
    return false
  }
  if (model.attachment) {
    return true
  }
  return (
    model.modalities?.input?.some((modality) => modality === 'image' || modality === 'pdf') ?? false
  )
}
