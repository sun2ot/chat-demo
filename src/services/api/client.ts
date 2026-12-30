import { translate, type TranslationMessage } from '../../i18n/index.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { readMessageEvent } from './parseEvent.js'
import { formatLocalFileText } from '../files/localFile.js'
import { usesDeepseekExtensions } from '../providers/capabilities.js'
import { readServerSentEvents } from './sse.js'
import type { ProviderConfig } from '../providers/types.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileBlockParam,
  FileObject,
  FilePurpose,
  LocalFileSource,
  TextBlockParam,
  MessageStreamEvent,
  WebSearchToolResultBlock,
} from './types.js'

/** 构建期 API 地址，默认 https://api.deepseek.com；本地开发支持开发服务器代理 */
export const API_ORIGIN = __API_ORIGIN__
/** Anthropic 兼容接口的前缀 */
const ANTHROPIC_BASE_URL = `${API_ORIGIN}/anthropic/v1`
/** 引用 Files API 上传的图片、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  const requestUrl = (() => {
    if (typeof window === 'undefined') {
      return url
    }
    try {
      const target = new URL(url, window.location.href)
      const local =
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
        target.origin !== window.location.origin &&
        target.hostname !== 'models.dev'
      return local ? `/__provider_proxy?url=${encodeURIComponent(target.href)}` : url
    } catch {
      return url
    }
  })()
  let response: Response
  try {
    response = await fetch(requestUrl, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

const anthropicHeaders = (apiKey: string, beta: boolean): Record<string, string> => ({
  // DeepSeek 兼容接口的鉴权方式，也可使用 Authorization: Bearer。
  'x-api-key': apiKey,
  'anthropic-version': '2023-06-01',
  // Files API 和通过 file_id 引用图片时必传；纯文本聊天无需携带。
  ...(beta ? { 'anthropic-beta': FILES_BETA } : {}),
})

/** 用 GET /models 校验 API Key（不产生费用） */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
}

/** Verify a configured provider without sending a paid completion request. */
export const verifyProviderApiKey = async (
  provider: Pick<ProviderConfig, 'api' | 'protocol' | 'id'>,
  apiKey: string,
  signal?: AbortSignal
): Promise<void> => {
  const providerRoot = trimTrailingSlash(provider.api).replace(/\/chat\/completions$/, '')
  const endpoint =
    provider.id === 'deepseek' || /api\.deepseek\.com$/i.test(provider.api)
      ? `${API_ORIGIN}/models`
      : `${providerRoot}/models`
  await request(endpoint, {
    method: 'GET',
    headers:
      provider.protocol === 'anthropic'
        ? { 'x-api-key': apiKey, Authorization: `Bearer ${apiKey}` }
        : { Authorization: `Bearer ${apiKey}` },
    signal,
  })
}

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '')

/** Resolve the Messages endpoint used by DeepSeek and other Anthropic-compatible gateways. */
const anthropicMessagesUrl = (api: string) => {
  const base = trimTrailingSlash(api)
  if (base.endsWith('/messages')) {
    return base
  }
  if (base.endsWith('/v1')) {
    return `${base}/messages`
  }
  if (/api\.deepseek\.com$/i.test(base)) {
    return `${base}/anthropic/v1/messages`
  }
  return `${base}/v1/messages`
}

/**
 * POST /anthropic/v1/files 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append('file', purpose === null ? await resizeUploadImage(file, signal) : file)
  const response = await request(`${ANTHROPIC_BASE_URL}/files`, {
    method: 'POST',
    headers: anthropicHeaders(apiKey, true),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

/** DELETE /anthropic/v1/files/{file_id} */
export const deleteFile = async (apiKey: string, fileId: string): Promise<void> => {
  await request(`${ANTHROPIC_BASE_URL}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, true),
  })
}

const hasRemoteFile = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some(
        (block) =>
          (block.type === 'image' || block.type === 'document') && block.source.type === 'file'
      )
  )

type StandardAnthropicBlock =
  | TextBlockParam
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: string; data: string } }

const localFileToAnthropicBlocks = (
  block: FileBlockParam,
  source: LocalFileSource
): StandardAnthropicBlock[] => {
  if ((block.type === 'image' || source.is_image) && source.base64) {
    return [
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: source.mime_type || 'image/png',
          data: source.base64,
        },
      },
    ]
  }
  if (source.text) {
    return [{ type: 'text', text: formatLocalFileText(source) }]
  }
  if (source.base64 && source.mime_type === 'application/pdf') {
    return [
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: source.base64 },
      },
    ]
  }
  return [{ type: 'text', text: `[File: ${source.name}]` }]
}

const toStandardAnthropicContent = (
  content: CreateMessageRequest['messages'][number]['content']
): string | StandardAnthropicBlock[] => {
  if (typeof content === 'string') {
    return content
  }
  return content.flatMap((block) => {
    if (block.type === 'text') {
      return [block]
    }
    if (block.type === 'thinking') {
      return [{ type: 'text' as const, text: block.thinking }]
    }
    if (block.type === 'image' || block.type === 'document') {
      if (block.source.type === 'local') {
        return localFileToAnthropicBlocks(block, block.source)
      }
      return [{ type: 'text' as const, text: `[${block.type} attachment]` }]
    }
    return []
  })
}

const reasoningBudgetTokens = (effort: string | undefined): number => {
  const numeric = Number(effort)
  if (Number.isInteger(numeric) && numeric >= 1024) {
    return Math.min(numeric, 12288)
  }
  switch (effort?.toLowerCase()) {
    case 'minimal':
      return 1024
    case 'low':
      return 2048
    case 'medium':
      return 4096
    case 'max':
    case 'xhigh':
      return 12288
    default:
      return 8192
  }
}

const toStandardAnthropicBody = (body: CreateMessageRequest, options?: StreamOptions) => {
  const reminders = body.messages
    .filter((message) => message.role === 'latest_reminder')
    .map((message) => message.content)
  return {
    model: body.model,
    max_tokens: 16384,
    system: [body.system, ...reminders].filter(Boolean).join('\n\n'),
    messages: body.messages
      .filter((message) => message.role !== 'latest_reminder')
      .map((message) => ({
        role: message.role,
        content: toStandardAnthropicContent(message.content),
      })),
    stream: true,
    ...(options?.search ? { tools: [{ type: 'web_search_20250305', name: 'web_search' }] } : {}),
    ...(body.thinking.type === 'enabled'
      ? {
          thinking: {
            type: 'enabled' as const,
            budget_tokens: reasoningBudgetTokens(body.reasoning_effort),
          },
        }
      : {}),
  }
}

const hasDeepseekDocument = (body: CreateMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some((block) => block.type === 'document')
  )

const toDeepseekDocumentContent = (content: ChatMessageParam['content']) => {
  if (typeof content === 'string') {
    return content
  }
  const blocks: (FileBlockParam | StandardAnthropicBlock)[] = []
  for (const block of content) {
    if (block.type === 'text') {
      blocks.push(block)
    } else if (block.type === 'thinking') {
      blocks.push({ type: 'text', text: block.thinking })
    } else if (block.type === 'image' || block.type === 'document') {
      if (block.source.type === 'file') {
        blocks.push(block)
      } else {
        blocks.push(...localFileToAnthropicBlocks(block, block.source))
      }
    }
  }
  return blocks
}

const toDeepseekDocumentBody = (body: CreateMessageRequest) => {
  const reminders = body.messages
    .filter((message) => message.role === 'latest_reminder')
    .map((message) => message.content)
  return {
    model: body.model,
    system: [body.system, ...reminders].filter(Boolean).join('\n\n'),
    messages: body.messages
      .filter((message) => message.role !== 'latest_reminder')
      .map((message) => ({
        role: message.role,
        content: toDeepseekDocumentContent(message.content),
      })),
    thinking: body.thinking,
    ...(body.reasoning_effort ? { reasoning_effort: body.reasoning_effort } : {}),
    stream: true,
  }
}

export type StreamOptions = {
  search?: boolean
  imageGeneration?: boolean
  /** 是否使用官方 DeepSeek 扩展接口；缺省按内置供应商判断 */
  deepseekExtensions?: boolean
}

/**
 * POST /anthropic/v1/messages（stream: true），逐个产出流式事件，收到 message_stop 时结束。
 * ping、保活注释与无法解析的内容不产出；中止请求时抛出 signal 的 AbortError。
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider?: ProviderConfig,
  options?: StreamOptions
): AsyncGenerator<MessageStreamEvent> {
  const deepseekExtensions =
    options?.deepseekExtensions ?? (provider ? usesDeepseekExtensions(provider) : true)
  if (!deepseekExtensions && provider?.protocol === 'openai-compatible') {
    yield* streamOpenAiMessage(apiKey, body, signal, provider)
    return
  }
  if (!deepseekExtensions && provider?.protocol === 'openai-responses') {
    yield* streamOpenAiResponse(apiKey, body, signal, provider, options)
    return
  }

  let response: Response
  if (deepseekExtensions) {
    const requestBody = JSON.stringify(
      hasDeepseekDocument(body) ? toDeepseekDocumentBody(body) : { ...body, stream: true }
    )
    response = await request(`${ANTHROPIC_BASE_URL}/messages`, {
      method: 'POST',
      headers: {
        ...anthropicHeaders(apiKey, hasRemoteFile(body)),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: requestBody,
      signal,
    })
  } else {
    const endpoint = provider
      ? anthropicMessagesUrl(provider.api)
      : `${ANTHROPIC_BASE_URL}/messages`
    response = await request(endpoint, {
      method: 'POST',
      headers: {
        ...anthropicHeaders(apiKey, false),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(toStandardAnthropicBody(body, options)),
      signal,
    })
  }
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    const event = readMessageEvent(payload)
    if (!event) {
      continue
    }
    yield event
    if (event.type === 'message_stop') {
      return
    }
  }
  // 服务端没有提供错误内容时保持为空，不推测断流原因。
  throw new ApiError('interrupted', '')
}

type OpenAiChunk = {
  id?: string
  model?: string
  choices?: Array<{
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
    finish_reason?: unknown
  }>
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown }
}

const openAiText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') {
          return item
        }
        if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
          return item.text
        }
        return ''
      })
      .join('')
  }
  return ''
}
const openAiNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

type ChatMessageParam = CreateMessageRequest['messages'][number]
type OpenAiPart = Record<string, unknown>

const toOpenAiUserParts = (
  content: Exclude<ChatMessageParam['content'], string>,
  mode: 'chat' | 'responses'
): OpenAiPart[] => {
  const parts: OpenAiPart[] = []
  for (const block of content) {
    if (block.type === 'text') {
      parts.push(
        mode === 'chat'
          ? { type: 'text', text: block.text }
          : { type: 'input_text', text: block.text }
      )
      continue
    }
    if (block.type === 'thinking') {
      parts.push(
        mode === 'chat'
          ? { type: 'text', text: block.thinking }
          : { type: 'input_text', text: block.thinking }
      )
      continue
    }
    if (block.type !== 'image' && block.type !== 'document') {
      continue
    }
    if (block.source.type !== 'local') {
      parts.push({
        type: mode === 'chat' ? 'text' : 'input_text',
        text: `[${block.type} attachment]`,
      })
      continue
    }
    const source = block.source
    if ((block.type === 'image' || source.is_image) && source.data_url) {
      parts.push(
        mode === 'chat'
          ? { type: 'image_url', image_url: { url: source.data_url } }
          : { type: 'input_image', image_url: source.data_url }
      )
      continue
    }
    if (source.text) {
      parts.push({
        type: mode === 'chat' ? 'text' : 'input_text',
        text: formatLocalFileText(source),
      })
      continue
    }
    if (source.data_url) {
      parts.push(
        mode === 'chat'
          ? { type: 'file', file: { filename: source.name, file_data: source.data_url } }
          : { type: 'input_file', filename: source.name, file_data: source.data_url }
      )
      continue
    }
    parts.push({
      type: mode === 'chat' ? 'text' : 'input_text',
      text: `[File: ${source.name}]`,
    })
  }
  return parts
}

const toOpenAiContent = (content: ChatMessageParam['content']): string => {
  if (typeof content === 'string') {
    return content
  }
  return toOpenAiUserParts(content, 'chat')
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
}

const toOpenAiMessages = (messages: CreateMessageRequest['messages']) =>
  messages.map((message) => {
    if (message.role === 'latest_reminder') {
      return { role: 'system' as const, content: message.content }
    }
    if (message.role === 'user' && typeof message.content !== 'string') {
      const parts = toOpenAiUserParts(message.content, 'chat')
      if (parts.some((part) => part.type !== 'text')) {
        return { role: 'user' as const, content: parts }
      }
      return {
        role: 'user' as const,
        content: parts
          .map((part) => (typeof part.text === 'string' ? part.text : ''))
          .filter(Boolean)
          .join('\n'),
      }
    }
    return { role: message.role, content: toOpenAiContent(message.content) }
  })

const toOpenAiResponsesInput = (
  messages: CreateMessageRequest['messages']
): Record<string, unknown>[] =>
  messages.flatMap((message): Record<string, unknown>[] => {
    if (message.role === 'latest_reminder') {
      return [{ role: 'system' as const, content: message.content }]
    }
    if (message.role === 'user' && typeof message.content !== 'string') {
      const parts = toOpenAiUserParts(message.content, 'responses')
      if (parts.some((part) => part.type !== 'input_text')) {
        return [{ role: 'user' as const, content: parts }]
      }
      return [
        {
          role: 'user' as const,
          content: parts
            .map((part) => (typeof part.text === 'string' ? part.text : ''))
            .filter(Boolean)
            .join('\n'),
        },
      ]
    }
    return [{ role: message.role, content: toOpenAiContent(message.content) }]
  })

const openAiEndpoint = (api: string) => {
  const base = trimTrailingSlash(api)
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
}

const openAiResponsesEndpoint = (api: string) => {
  const base = trimTrailingSlash(api)
  return base.endsWith('/responses') ? base : `${base}/responses`
}

/** Convert OpenAI-compatible SSE chunks to the app's Anthropic-shaped stream events. */
async function* streamOpenAiMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider: ProviderConfig
): AsyncGenerator<MessageStreamEvent> {
  const response = await request(openAiEndpoint(provider.api), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model: body.model,
      messages: [{ role: 'system', content: body.system }, ...toOpenAiMessages(body.messages)],
      stream: true,
      ...(body.thinking.type === 'enabled' && body.reasoning_effort
        ? { reasoning_effort: body.reasoning_effort }
        : {}),
    }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let textStarted = false
  let thinkingStarted = false
  const thinkingIndex = 0
  const textIndex = 1
  let lastModel = body.model
  let lastId = `openai-${Date.now().toString(36)}`
  let outputTokens = 0
  let inputTokens = 0
  let stopped = false
  const start = () => {
    if (!started) {
      started = true
    }
  }
  for await (const { data } of readServerSentEvents(response.body, signal)) {
    if (data === '[DONE]') {
      break
    }
    let payload: OpenAiChunk
    try {
      payload = JSON.parse(data) as OpenAiChunk
    } catch {
      continue
    }
    lastId = typeof payload.id === 'string' ? payload.id : lastId
    lastModel = typeof payload.model === 'string' ? payload.model : lastModel
    const choice = payload.choices?.[0]
    const delta = choice?.delta
    if (!started) {
      start()
      yield {
        type: 'message_start',
        message: {
          id: lastId,
          model: lastModel,
          usage: {
            input_tokens: 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            output_tokens: 0,
          },
        },
      }
    }
    const reasoning = openAiText(delta?.reasoning_content) || openAiText(delta?.reasoning)
    if (reasoning) {
      if (!thinkingStarted) {
        thinkingStarted = true
        yield {
          type: 'content_block_start',
          index: thinkingIndex,
          content_block: { type: 'thinking', thinking: '', signature: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: thinkingIndex,
        delta: { type: 'thinking_delta', thinking: reasoning },
      }
    }
    const text = openAiText(delta?.content)
    if (text) {
      if (!textStarted) {
        textStarted = true
        yield {
          type: 'content_block_start',
          index: textIndex,
          content_block: { type: 'text', text: '' },
        }
      }
      yield {
        type: 'content_block_delta',
        index: textIndex,
        delta: { type: 'text_delta', text },
      }
    }
    outputTokens = Math.max(outputTokens, openAiNumber(payload.usage?.completion_tokens))
    inputTokens = Math.max(inputTokens, openAiNumber(payload.usage?.prompt_tokens))
    const finish = choice?.finish_reason
    if (typeof finish === 'string' && !stopped) {
      stopped = true
      if (thinkingStarted) {
        yield { type: 'content_block_stop', index: thinkingIndex }
      }
      if (textStarted) {
        yield { type: 'content_block_stop', index: textIndex }
      }
      yield {
        type: 'message_delta',
        delta: {
          stop_reason:
            finish === 'length' ? 'max_tokens' : finish === 'tool_calls' ? 'tool_use' : 'end_turn',
          stop_sequence: null,
        },
        usage: {
          input_tokens: inputTokens,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: outputTokens,
        },
      }
    }
  }
  if (!started) {
    throw new ApiError('interrupted', '')
  }
  if (!stopped) {
    if (thinkingStarted) {
      yield { type: 'content_block_stop', index: thinkingIndex }
    }
    if (textStarted) {
      yield { type: 'content_block_stop', index: textIndex }
    }
    yield {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: {
        input_tokens: inputTokens,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: outputTokens,
      },
    }
  }
  yield { type: 'message_stop' }
}

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const stringValue = (value: unknown) => (typeof value === 'string' ? value : undefined)

const readResponsesUsage = (value: unknown) => {
  const usage = isRecordValue(value) ? value : undefined
  const details = isRecordValue(usage?.input_tokens_details)
    ? usage.input_tokens_details
    : undefined
  return {
    input: openAiNumber(usage?.input_tokens),
    output: openAiNumber(usage?.output_tokens),
    cached: openAiNumber(details?.cached_tokens),
  }
}

type ResponsesWebSearchCall = {
  id: string
  query: string
  sources: WebSearchToolResultBlock['content']
}

const readResponsesWebSearchCall = (
  value: Record<string, unknown>,
  fallbackId: string
): ResponsesWebSearchCall => {
  const action = isRecordValue(value.action) ? value.action : {}
  const rawQuery = stringValue(action.query)
  const rawQueries = Array.isArray(action.queries)
    ? action.queries.filter((item): item is string => typeof item === 'string')
    : []
  const query =
    rawQuery ??
    rawQueries[0] ??
    (action.type === 'open_page' ? (stringValue(action.url) ?? '') : '')
  const sources: WebSearchToolResultBlock['content'] = []
  const seen = new Set<string>()
  const addSource = (raw: unknown) => {
    if (typeof raw === 'string') {
      if (!raw || seen.has(raw)) {
        return
      }
      seen.add(raw)
      sources.push({
        type: 'web_search_result',
        title: raw,
        url: raw,
        snippet: '',
        site_icon: null,
        site_name: null,
        encrypted_content: '',
        page_age: null,
      })
      return
    }
    if (!isRecordValue(raw)) {
      return
    }
    const url = stringValue(raw.url) ?? stringValue(raw.link)
    if (!url || seen.has(url)) {
      return
    }
    seen.add(url)
    const title = stringValue(raw.title) ?? stringValue(raw.name) ?? url
    const snippet =
      stringValue(raw.snippet) ?? stringValue(raw.text) ?? stringValue(raw.content) ?? ''
    const pageAge = stringValue(raw.page_age) ?? stringValue(raw.published_at) ?? null
    const imageUrl = stringValue(raw.image_url)
    sources.push({
      type: 'web_search_result',
      title,
      url,
      ...(imageUrl ? { image_url: imageUrl } : {}),
      snippet,
      site_icon: stringValue(raw.site_icon) ?? null,
      site_name: stringValue(raw.site_name) ?? null,
      encrypted_content: '',
      page_age: pageAge,
    })
  }
  if (Array.isArray(value.results)) {
    value.results.forEach(addSource)
  }
  if (Array.isArray(action.sources)) {
    action.sources.forEach(addSource)
  }
  if (Array.isArray(value.sources)) {
    value.sources.forEach(addSource)
  }
  if (sources.length === 0 && value.status === 'failed') {
    sources.push({ type: 'web_search_tool_result_error', error_code: 'unavailable' })
  }
  return {
    id: stringValue(value.id) ?? fallbackId,
    query,
    sources,
  }
}

/** Convert OpenAI Responses API events to the app's normalized stream events. */
async function* streamOpenAiResponse(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal,
  provider: ProviderConfig,
  options?: StreamOptions
): AsyncGenerator<MessageStreamEvent> {
  const input = toOpenAiResponsesInput(body.messages)
  const reasoning =
    body.thinking.type === 'enabled' && body.reasoning_effort
      ? { reasoning: { effort: body.reasoning_effort, summary: 'auto' } }
      : {}
  const attempts = options?.search
    ? [
        { webSearchType: 'web_search', includeSources: true },
        { webSearchType: 'web_search', includeSources: false },
        { webSearchType: 'web_search_preview', includeSources: false },
      ]
    : [{ webSearchType: 'web_search', includeSources: false }]
  let response: Response | undefined
  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index]
    const tools: Record<string, unknown>[] = []
    if (options?.search) {
      tools.push({ type: attempt.webSearchType })
    }
    if (options?.imageGeneration) {
      tools.push({ type: 'image_generation' })
    }
    try {
      response = await request(openAiResponsesEndpoint(provider.api), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: body.model,
          instructions: body.system,
          input,
          stream: true,
          ...reasoning,
          ...(tools.length > 0 ? { tools } : {}),
          ...(options?.search && attempt.includeSources
            ? { include: ['web_search_call.action.sources'] }
            : {}),
        }),
        signal,
      })
      break
    } catch (error) {
      const retryable =
        options?.search &&
        index + 1 < attempts.length &&
        error instanceof ApiError &&
        error.status === 400
      if (!retryable) {
        throw error
      }
    }
  }
  if (!response) {
    throw new ApiError('interrupted', '')
  }
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let started = false
  let stopped = false
  let lastId = `responses-${Date.now().toString(36)}`
  let lastModel = body.model
  let inputTokens = 0
  let outputTokens = 0
  let cachedTokens = 0
  let nextIndex = 0
  let textIndex: number | null = null
  let thinkingIndex: number | null = null
  let thinkingTextReceived = false
  let generatedCalls = 0
  let generatedImages = 0
  const toolQueries = new Map<string, string>()
  const startedTools = new Set<string>()
  const imageBlocks = new Map<string, number>()
  const currentUsage = () => ({
    input_tokens: inputTokens,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cachedTokens,
    output_tokens: outputTokens,
  })
  const emitStart = (): MessageStreamEvent | null => {
    if (started) {
      return null
    }
    started = true
    return {
      type: 'message_start',
      message: { id: lastId, model: lastModel, usage: currentUsage() },
    }
  }
  const closeText = (): MessageStreamEvent[] => {
    if (textIndex === null) {
      return []
    }
    const index = textIndex
    textIndex = null
    return [{ type: 'content_block_stop', index }]
  }
  const closeThinking = (): MessageStreamEvent[] => {
    if (thinkingIndex === null) {
      return []
    }
    const index = thinkingIndex
    thinkingIndex = null
    return [{ type: 'content_block_stop', index }]
  }
  const closeActive = () => [...closeText(), ...closeThinking()]
  const startText = (): MessageStreamEvent[] => {
    if (textIndex !== null) {
      return []
    }
    const events = closeThinking()
    const index = nextIndex
    nextIndex += 1
    textIndex = index
    events.push({
      type: 'content_block_start',
      index,
      content_block: { type: 'text', text: '' },
    })
    return events
  }
  const startThinking = (): MessageStreamEvent[] => {
    if (thinkingIndex !== null) {
      return []
    }
    const events = closeText()
    const index = nextIndex
    nextIndex += 1
    thinkingIndex = index
    events.push({
      type: 'content_block_start',
      index,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    })
    return events
  }
  const emitToolUse = (id: string, query: string): MessageStreamEvent[] => {
    const previousQuery = toolQueries.get(id)
    if (startedTools.has(id) && (previousQuery || !query)) {
      return []
    }
    startedTools.add(id)
    toolQueries.set(id, previousQuery || query)
    const events = closeActive()
    const index = nextIndex
    nextIndex += 1
    events.push({
      type: 'content_block_start',
      index,
      content_block: {
        type: 'server_tool_use',
        id,
        name: 'web_search',
        input: {
          action: 'search',
          ...(query ? { query } : {}),
          queries: query ? [query] : [],
        },
        caller: { type: 'direct' },
        kind: 'search',
      },
    })
    events.push({ type: 'content_block_stop', index })
    return events
  }
  const emitToolResult = (
    id: string,
    content: WebSearchToolResultBlock['content']
  ): MessageStreamEvent[] => {
    const events = closeActive()
    const index = nextIndex
    nextIndex += 1
    events.push({
      type: 'content_block_start',
      index,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: id,
        content,
        kind: 'search',
      },
    })
    events.push({ type: 'content_block_stop', index })
    return events
  }
  const startImage = (id: string): MessageStreamEvent[] => {
    if (imageBlocks.has(id)) {
      return []
    }
    const events = closeActive()
    const index = nextIndex
    nextIndex += 1
    imageBlocks.set(id, index)
    events.push({
      type: 'content_block_start',
      index,
      content_block: { type: 'image', src: '', status: 'generating' },
    })
    return events
  }
  const updateImage = (
    id: string,
    update: {
      src?: string
      status?: 'generating' | 'done' | 'failed'
      progress?: string
      revisedPrompt?: string
    }
  ): MessageStreamEvent[] => {
    const index = imageBlocks.get(id)
    if (index === undefined) {
      return []
    }
    return [
      {
        type: 'content_block_delta',
        index,
        delta: { type: 'image_update', ...update },
      },
    ]
  }
  const stopImage = (id: string): MessageStreamEvent[] => {
    const index = imageBlocks.get(id)
    if (index === undefined) {
      return []
    }
    imageBlocks.delete(id)
    return [{ type: 'content_block_stop', index }]
  }
  const closeImages = (): MessageStreamEvent[] => {
    const events: MessageStreamEvent[] = []
    for (const index of imageBlocks.values()) {
      events.push({ type: 'content_block_stop', index })
    }
    imageBlocks.clear()
    return events
  }

  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    if (data === '[DONE]') {
      break
    }
    let payload: Record<string, unknown>
    try {
      const parsed = JSON.parse(data)
      if (!isRecordValue(parsed)) {
        continue
      }
      payload = parsed
    } catch {
      continue
    }
    const type = stringValue(payload.type) ?? eventName
    const responseValue = isRecordValue(payload.response) ? payload.response : undefined
    if (responseValue) {
      lastId = stringValue(responseValue.id) ?? lastId
      lastModel = stringValue(responseValue.model) ?? lastModel
      const parsedUsage = readResponsesUsage(responseValue.usage)
      if (parsedUsage.input > 0 || parsedUsage.output > 0 || parsedUsage.cached > 0) {
        inputTokens = parsedUsage.input
        outputTokens = parsedUsage.output
        cachedTokens = parsedUsage.cached
      }
    }
    const initial = emitStart()
    if (initial) {
      yield initial
    }
    if (
      (type === 'response.created' || type === 'response.in_progress') &&
      body.thinking.type === 'enabled'
    ) {
      for (const event of startThinking()) {
        yield event
      }
      continue
    }
    if (type === 'response.output_text.delta') {
      const delta = openAiText(payload.delta)
      if (delta) {
        for (const event of startText()) {
          yield event
        }
        if (textIndex !== null) {
          yield {
            type: 'content_block_delta',
            index: textIndex,
            delta: { type: 'text_delta', text: delta },
          }
        }
      }
      continue
    }
    if (type === 'response.output_text.annotation.added') {
      const annotation = isRecordValue(payload.annotation) ? payload.annotation : undefined
      const url = stringValue(annotation?.url)
      const annotationType = stringValue(annotation?.type) ?? ''
      if (
        !annotation ||
        !url ||
        !['url_citation', 'web_search_result_location'].includes(annotationType)
      ) {
        continue
      }
      for (const event of startText()) {
        yield event
      }
      if (textIndex === null) {
        continue
      }
      yield {
        type: 'content_block_delta',
        index: textIndex,
        delta: {
          type: 'citations_delta',
          citation: {
            type: 'web_search_result_location',
            url,
            title: stringValue(annotation.title) ?? null,
            cited_text: stringValue(annotation.text) ?? '',
            encrypted_index: '',
          },
        },
      }
      continue
    }
    if (
      type === 'response.reasoning_summary_text.delta' ||
      type === 'response.reasoning_text.delta'
    ) {
      const delta = openAiText(payload.delta)
      if (delta) {
        for (const event of startThinking()) {
          yield event
        }
        if (thinkingIndex !== null) {
          thinkingTextReceived = true
          yield {
            type: 'content_block_delta',
            index: thinkingIndex,
            delta: { type: 'thinking_delta', thinking: delta },
          }
        }
      }
      continue
    }
    if (
      type === 'response.image_generation_call.in_progress' ||
      type === 'response.image_generation_call.generating'
    ) {
      const outputIndex =
        typeof payload.output_index === 'number' ? payload.output_index : generatedImages
      const id = stringValue(payload.item_id) ?? stringValue(payload.id) ?? `image-${outputIndex}`
      for (const event of startImage(id)) {
        yield event
      }
      for (const event of updateImage(id, {
        status: 'generating',
        progress: type.endsWith('.generating') ? 'generating' : 'in_progress',
      })) {
        yield event
      }
      continue
    }
    if (type === 'response.image_generation_call.partial_image') {
      const outputIndex =
        typeof payload.output_index === 'number' ? payload.output_index : generatedImages
      const id = stringValue(payload.item_id) ?? stringValue(payload.id) ?? `image-${outputIndex}`
      const partial = stringValue(payload.partial_image_b64) ?? stringValue(payload.partial_image)
      for (const event of startImage(id)) {
        yield event
      }
      if (partial) {
        const rawFormat = stringValue(payload.output_format) ?? 'png'
        const format = rawFormat === 'jpg' ? 'jpeg' : rawFormat
        const src = partial.startsWith('data:') ? partial : `data:image/${format};base64,${partial}`
        for (const event of updateImage(id, { src, status: 'generating' })) {
          yield event
        }
      }
      continue
    }
    if (type === 'response.output_item.added' || type === 'response.output_item.done') {
      const item = isRecordValue(payload.item) ? payload.item : undefined
      if (!item) {
        continue
      }
      const itemType = stringValue(item.type)
      if (itemType === 'reasoning') {
        if (type === 'response.output_item.added') {
          for (const event of startThinking()) {
            yield event
          }
        } else {
          if (!thinkingTextReceived) {
            const parts = [
              ...(Array.isArray(item.summary) ? item.summary : []),
              ...(Array.isArray(item.content) ? item.content : []),
            ]
            const text = parts
              .flatMap((part) =>
                isRecordValue(part) && typeof part.text === 'string' ? [part.text] : []
              )
              .join('\n')
            if (text) {
              for (const event of startThinking()) {
                yield event
              }
              if (thinkingIndex !== null) {
                thinkingTextReceived = true
                yield {
                  type: 'content_block_delta',
                  index: thinkingIndex,
                  delta: { type: 'thinking_delta', thinking: text },
                }
              }
            }
          }
          for (const event of closeThinking()) {
            yield event
          }
        }
      } else if (itemType === 'web_search_call') {
        const outputIndex =
          typeof payload.output_index === 'number' ? payload.output_index : generatedCalls
        const call = readResponsesWebSearchCall(item, `web-search-${outputIndex}`)
        if (typeof payload.output_index !== 'number') {
          generatedCalls += 1
        }
        for (const event of emitToolUse(call.id, call.query)) {
          yield event
        }
        if (type === 'response.output_item.done') {
          for (const event of emitToolResult(call.id, call.sources)) {
            yield event
          }
        }
      } else if (itemType === 'image_generation_call') {
        const outputIndex =
          typeof payload.output_index === 'number' ? payload.output_index : generatedImages
        if (typeof payload.output_index !== 'number' && type === 'response.output_item.added') {
          generatedImages += 1
        }
        const id = stringValue(item.id) ?? `image-${outputIndex}`
        if (type === 'response.output_item.added') {
          for (const event of startImage(id)) {
            yield event
          }
        } else {
          const result = stringValue(item.result)
          const revisedPrompt = stringValue(item.revised_prompt)
          for (const event of startImage(id)) {
            yield event
          }
          if (result) {
            const rawFormat = stringValue(item.output_format) ?? 'png'
            const format = rawFormat === 'jpg' ? 'jpeg' : rawFormat
            const src = result.startsWith('data:')
              ? result
              : `data:image/${format};base64,${result}`
            for (const event of updateImage(id, {
              src,
              status: 'done',
              ...(revisedPrompt ? { revisedPrompt } : {}),
            })) {
              yield event
            }
          } else {
            for (const event of updateImage(id, { status: 'failed' })) {
              yield event
            }
          }
          for (const event of stopImage(id)) {
            yield event
          }
        }
      }
      continue
    }
    if (
      type === 'response.completed' ||
      type === 'response.incomplete' ||
      type === 'response.failed'
    ) {
      if (stopped) {
        continue
      }
      if (type === 'response.failed') {
        const errorValue = isRecordValue(responseValue?.error) ? responseValue.error : undefined
        const message = stringValue(errorValue?.message)
        if (message) {
          throw new ApiError('stream', message)
        }
      }
      stopped = true
      for (const event of closeActive()) {
        yield event
      }
      for (const event of closeImages()) {
        yield event
      }
      yield {
        type: 'message_delta',
        delta: {
          stop_reason: type === 'response.incomplete' ? 'max_tokens' : 'end_turn',
          stop_sequence: null,
        },
        usage: currentUsage(),
      }
    }
  }
  if (!started) {
    throw new ApiError('interrupted', '')
  }
  if (!stopped) {
    for (const event of closeActive()) {
      yield event
    }
    for (const event of closeImages()) {
      yield event
    }
    yield {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: currentUsage(),
    }
  }
  yield { type: 'message_stop' }
}
