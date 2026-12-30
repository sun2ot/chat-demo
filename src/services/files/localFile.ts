import { strFromU8, unzipSync } from 'fflate'
import { throwIfAborted } from '../../utils/abort.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'

/** 单文件提取文本上限，避免把超大文件整体塞进上下文 */
const MAX_TEXT_CHARS = 120_000

export type LocalFileData = {
  name: string
  mime_type: string
  is_image: boolean
  data_url?: string
  base64?: string
  text?: string
  truncated?: boolean
}

const getExt = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

const decodeXml = (value: string) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&amp;/g, '&')

const stripTags = (xml: string) => decodeXml(xml.replace(/<[^>]+>/g, ''))

const extractDocx = (entries: Record<string, Uint8Array>) => {
  const xml = entries['word/document.xml']
  if (!xml) {
    return null
  }
  const text = strFromU8(xml)
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
  return stripTags(text)
}

const extractXlsx = (entries: Record<string, Uint8Array>) => {
  const sharedXml = entries['xl/sharedStrings.xml']
  const shared = sharedXml
    ? [...strFromU8(sharedXml).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
        stripTags(match[1])
      )
    : []
  const sheets = Object.keys(entries)
    .filter((key) => /^xl\/worksheets\/sheet\d+\.xml$/.test(key))
    .sort((a, b) => {
      const aNum = Number(a.match(/sheet(\d+)\.xml$/)?.[1] ?? 0)
      const bNum = Number(b.match(/sheet(\d+)\.xml$/)?.[1] ?? 0)
      return aNum - bNum
    })
  const parts: string[] = []
  sheets.forEach((key, sheetIndex) => {
    const xml = strFromU8(entries[key])
    const rows = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)]
    const lines = rows.map((row) => {
      const cells = [...row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
      return cells
        .map((cell) => {
          const attrs = cell[1]
          const content = cell[2] ?? ''
          if (/\bt="s"/.test(attrs)) {
            const index = Number(stripTags(content))
            return Number.isSafeInteger(index) ? (shared[index] ?? '') : ''
          }
          if (/\bt="inlineStr"/.test(attrs)) {
            return [...content.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
              .map((item) => decodeXml(item[1]))
              .join('')
          }
          return stripTags(content)
        })
        .join('\t')
    })
    if (lines.length > 0) {
      parts.push(`[Sheet ${sheetIndex + 1}]\n${lines.join('\n')}`)
    }
  })
  return parts.length > 0 ? parts.join('\n\n') : null
}

const extractPptx = (entries: Record<string, Uint8Array>) => {
  const slides = Object.keys(entries)
    .filter((key) => /^ppt\/slides\/slide\d+\.xml$/.test(key))
    .sort((a, b) => {
      const aNum = Number(a.match(/slide(\d+)\.xml$/)?.[1] ?? 0)
      const bNum = Number(b.match(/slide(\d+)\.xml$/)?.[1] ?? 0)
      return aNum - bNum
    })
  const parts = slides.flatMap((key, index) => {
    const texts = [...strFromU8(entries[key]).matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map(
      (match) => decodeXml(match[1])
    )
    return texts.length > 0 ? [`[Slide ${index + 1}]\n${texts.join(' ')}`] : []
  })
  return parts.length > 0 ? parts.join('\n\n') : null
}

const extractOffice = (ext: string, bytes: Uint8Array): string | null => {
  if (!['docx', 'xlsx', 'pptx'].includes(ext)) {
    return null
  }
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes)
  } catch {
    return null
  }
  if (ext === 'docx') {
    return extractDocx(entries)
  }
  if (ext === 'xlsx') {
    return extractXlsx(entries)
  }
  return extractPptx(entries)
}

const tryExtractText = async (blob: Blob): Promise<string | null> => {
  if (blob.size > 32 * 1024 * 1024) {
    return null
  }
  const text = await blob.text()
  // 简单识别二进制文件，避免把乱码塞进上下文
  if (text.slice(0, 2048).includes('\u0000')) {
    return null
  }
  return text
}

const capText = (text: string) => ({
  text: text.slice(0, MAX_TEXT_CHARS),
  truncated: text.length > MAX_TEXT_CHARS,
})

/** 读取本地原件，按文件类型准备为内联 base64 / 提取文本；不向 API 服务发起请求。 */
export const prepareLocalFile = async (
  blob: Blob,
  name: string,
  mimeType: string,
  isImageFile: boolean,
  signal?: AbortSignal
): Promise<LocalFileData> => {
  throwIfAborted(signal)
  const ext = getExt(name)
  const isImage = isImageFile || mimeType.startsWith('image/')
  if (isImage) {
    let file = new File([blob], name, { type: mimeType || 'image/png' })
    try {
      file = await resizeUploadImage(file, signal)
    } catch {
      throwIfAborted(signal)
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    throwIfAborted(signal)
    const base64 = bytesToBase64(bytes)
    const type = file.type || mimeType || 'image/png'
    return {
      name,
      mime_type: type,
      is_image: true,
      base64,
      data_url: `data:${type};base64,${base64}`,
    }
  }
  if (ext === 'pdf' || mimeType === 'application/pdf') {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    throwIfAborted(signal)
    const base64 = bytesToBase64(bytes)
    return {
      name,
      mime_type: 'application/pdf',
      is_image: false,
      base64,
      data_url: `data:application/pdf;base64,${base64}`,
    }
  }
  if (['docx', 'xlsx', 'pptx'].includes(ext)) {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    throwIfAborted(signal)
    const extracted = extractOffice(ext, bytes)
    if (extracted) {
      return {
        name,
        mime_type: mimeType,
        is_image: false,
        ...capText(extracted),
      }
    }
  }
  const text = await tryExtractText(blob)
  throwIfAborted(signal)
  if (text !== null) {
    return {
      name,
      mime_type: mimeType,
      is_image: false,
      ...capText(text),
    }
  }
  return { name, mime_type: mimeType, is_image: false }
}

/** 在文本中标注附件来源，供不支持原生文件的供应商直接阅读 */
export const formatLocalFileText = (
  source: { name: string; text?: string; truncated?: boolean },
  text = source.text ?? ''
) => `[File: ${source.name}]\n${text}${source.truncated ? '\n[File content truncated]' : ''}`
