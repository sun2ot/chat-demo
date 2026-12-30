import {
  getModelReasoningLevels,
  isThinkingDisabledLevel,
  modelSupportsThinkingOff,
  type ModelMetadata,
} from './types.js'

export const resolveModelReasoningLevel = (
  model: ModelMetadata | undefined,
  preferred: string | null | undefined,
  thinking: boolean
): string | undefined => {
  if (!model?.reasoning) {
    return undefined
  }
  const levels = getModelReasoningLevels(model)
  if (levels.length === 0) {
    return undefined
  }
  if (preferred && levels.includes(preferred)) {
    return preferred
  }
  if (!thinking) {
    const disabled = levels.find(isThinkingDisabledLevel)
    if (disabled) {
      return disabled
    }
  }
  return levels.find((level) => !isThinkingDisabledLevel(level)) ?? levels[0]
}

export const reasoningLevelEnablesThinking = (
  model: ModelMetadata | undefined,
  level: string | null | undefined
): boolean => {
  if (!model?.reasoning) {
    return false
  }
  if (level) {
    return !isThinkingDisabledLevel(level)
  }
  return !modelSupportsThinkingOff(model)
}
