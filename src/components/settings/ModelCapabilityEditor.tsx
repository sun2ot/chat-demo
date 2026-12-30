import { useMemo } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  getModelReasoningLevels,
  isThinkingDisabledLevel,
  REASONING_LEVELS,
  type ModelMetadata,
} from '../../services/providers/types.js'
import styles from './Settings.module.css'

const MODALITIES = ['text', 'image', 'audio', 'video', 'pdf']

const toggle = (values: string[], value: string) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]

export const ModelCapabilityEditor = ({
  model,
  onChange,
}: {
  model: ModelMetadata
  onChange: (model: ModelMetadata) => void
}) => {
  const t = useTranslate()
  const inputModalities = model.modalities?.input ?? ['text']
  const outputModalities = model.modalities?.output ?? ['text']
  const selectedReasoningLevels = useMemo(() => getModelReasoningLevels(model), [model])
  const reasoningLevels = useMemo(() => {
    const hasDisabledLevel = selectedReasoningLevels.some(isThinkingDisabledLevel)
    const standardLevels = REASONING_LEVELS.filter(
      (level) => !hasDisabledLevel || !isThinkingDisabledLevel(level)
    )
    return [...new Set([...standardLevels, ...selectedReasoningLevels])]
  }, [selectedReasoningLevels])
  const set = (update: Partial<ModelMetadata>) => onChange({ ...model, ...update })
  const setLimit = (key: 'context' | 'output', value: string) => {
    const parsed = Number(value)
    const current = model.limit ?? {}
    set({
      limit: { ...current, [key]: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined },
    })
  }
  const setReasoningLevel = (value: string) => {
    const next = toggle(selectedReasoningLevels, value)
    const values = reasoningLevels.filter((level) => next.includes(level))
    set({
      reasoning: values.length > 0,
      reasoningOptions: values.length > 0 ? [{ type: 'effort', values }] : undefined,
    })
  }

  return (
    <div className={styles.modelEditor}>
      <div className={styles.modelEditorChecks}>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={model.reasoning}
            onChange={(event) => set({ reasoning: event.target.checked })}
          />
          {t('providerReasoning')}
        </label>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={model.attachment}
            onChange={(event) => set({ attachment: event.target.checked })}
          />
          {t('providerMultimodal')}
        </label>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={model.toolCall === true}
            onChange={(event) => set({ toolCall: event.target.checked })}
          />
          {t('providerToolCall')}
        </label>
      </div>
      {model.reasoning ? (
        <div className={styles.modelEditorGroup}>
          <span className={styles.modelEditorLabel}>{t('providerReasoningLevel')}</span>
          <div className={styles.modelPills}>
            {reasoningLevels.map((level) => {
              const selected = selectedReasoningLevels.includes(level)
              return (
                <label
                  key={level}
                  className={`${styles.modelPill} ${selected ? styles.modelPillSelected : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => setReasoningLevel(level)}
                  />
                  <span>{isThinkingDisabledLevel(level) ? t('providerReasoningNone') : level}</span>
                </label>
              )
            })}
          </div>
          <span className={styles.description}>{t('providerReasoningLevelsHint')}</span>
        </div>
      ) : null}
      <div className={styles.modelEditorLimits}>
        <label className={styles.providerField}>
          <span>{t('providerContext')}</span>
          <input
            className={styles.providerInput}
            type="number"
            min="1"
            value={model.limit?.context ?? ''}
            onChange={(event) => setLimit('context', event.target.value)}
          />
        </label>
        <label className={styles.providerField}>
          <span>{t('providerOutput')}</span>
          <input
            className={styles.providerInput}
            type="number"
            min="1"
            value={model.limit?.output ?? ''}
            onChange={(event) => setLimit('output', event.target.value)}
          />
        </label>
      </div>
      <div className={styles.modelEditorGroup}>
        <span className={styles.modelEditorLabel}>{t('providerInput')}</span>
        <div className={styles.modelPills}>
          {MODALITIES.map((modality) => {
            const selected = inputModalities.includes(modality)
            return (
              <button
                key={modality}
                type="button"
                className={`${styles.modelPill} ${selected ? styles.modelPillSelected : ''}`}
                aria-pressed={selected}
                onClick={() =>
                  set({
                    modalities: {
                      input: toggle(inputModalities, modality),
                      output: outputModalities,
                    },
                  })
                }
              >
                {modality}
              </button>
            )
          })}
        </div>
      </div>
      <div className={styles.modelEditorGroup}>
        <span className={styles.modelEditorLabel}>{t('providerOutputModalities')}</span>
        <div className={styles.modelPills}>
          {MODALITIES.map((modality) => {
            const selected = outputModalities.includes(modality)
            return (
              <button
                key={modality}
                type="button"
                className={`${styles.modelPill} ${selected ? styles.modelPillSelected : ''}`}
                aria-pressed={selected}
                onClick={() =>
                  set({
                    modalities: {
                      input: inputModalities,
                      output: toggle(outputModalities, modality),
                    },
                  })
                }
              >
                {modality}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
