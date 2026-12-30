import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import {
  setActiveProvider,
  setProviderModel,
  setProviderReasoningEffort,
  setThinking,
  useSettings,
} from '../../services/settings.js'
import { setSessionModelSelection, useChatStore } from '../../services/chat/store.js'
import {
  resolveModelReasoningLevel,
  reasoningLevelEnablesThinking,
} from '../../services/providers/reasoning.js'
import { getModelReasoningLevels, isThinkingDisabledLevel } from '../../services/providers/types.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from '../base/icons.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import styles from './ChatInput.module.css'

export const ModelSelector = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const thinking = useSettings((state) => state.thinking)
  const sessionSelection = useChatStore((state) => {
    const session = sessionId ? state.sessionCache[sessionId] : undefined
    return session
      ? {
          providerId: session.providerId,
          modelId: session.modelId,
          reasoningEffort: session.reasoningEffort,
        }
      : null
  })
  const providerId = sessionSelection?.providerId ?? activeProviderId
  const provider = providers.find((item) => item.id === providerId) ?? providers[0]
  const model = provider?.models[sessionSelection?.modelId ?? provider.modelId]
  const reasoningLevels = useMemo(() => getModelReasoningLevels(model), [model])
  const selectedEffort = resolveModelReasoningLevel(
    model,
    sessionSelection?.reasoningEffort ?? provider?.reasoningEffort,
    thinking
  )
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'top',
    align: 'start',
    maxHeight: 420,
    minSpace: 160,
    measureKey: `${provider?.id ?? ''}/${model?.id ?? ''}/${reasoningLevels.join(',')}`,
  })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false), { captureEscape: true })

  if (!provider || !model) {
    return null
  }

  const effortLabel = (level: string) =>
    isThinkingDisabledLevel(level) ? t('providerReasoningNone') : level

  const selectModel = (nextProviderId: string, modelId: string) => {
    const nextProvider = providers.find((item) => item.id === nextProviderId)
    const nextModel = nextProvider?.models[modelId]
    if (!nextProvider || !nextModel) {
      return
    }
    if (nextProvider.id === provider.id && nextModel.id === model.id) {
      return
    }
    const nextEffort = resolveModelReasoningLevel(
      nextModel,
      nextProvider.reasoningEffort,
      useSettings.getState().thinking
    )
    setActiveProvider(nextProvider.id)
    setProviderModel(nextProvider.id, nextModel.id)
    setProviderReasoningEffort(nextProvider.id, nextEffort ?? null)
    setThinking(reasoningLevelEnablesThinking(nextModel, nextEffort))
    if (sessionId) {
      setSessionModelSelection(sessionId, nextProvider.id, nextModel.id, nextEffort)
    }
    if (getModelReasoningLevels(nextModel).length === 0) {
      setOpen(false)
    }
  }

  const selectEffort = (level: string) => {
    setProviderReasoningEffort(provider.id, level)
    setThinking(reasoningLevelEnablesThinking(model, level))
    if (sessionId) {
      setSessionModelSelection(sessionId, provider.id, model.id, level)
    }
    setOpen(false)
  }

  const title = `${provider.name} / ${model.name}${
    selectedEffort ? ` · ${effortLabel(selectedEffort)}` : ''
  }`

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={`${styles.modelSelectorTrigger} ${open ? styles.modelSelectorOpen : ''}`}
        aria-label={`${t('chatModelSelector')}: ${title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.modelSelectorProvider}>{provider.name}</span>
        <span className={styles.modelSelectorModel}>{model.name}</span>
        {selectedEffort ? (
          <span className={styles.modelSelectorReasoning}>{effortLabel(selectedEffort)}</span>
        ) : null}
        <IconChevronDownOutline14 />
      </button>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.modelMenu}
              style={position ?? { visibility: 'hidden' }}
              role="dialog"
              aria-label={t('chatModelSelector')}
            >
              {providers.map((item) => (
                <div key={item.id} className={styles.modelMenuGroup}>
                  <div className={styles.modelMenuGroupTitle}>{item.name}</div>
                  {Object.values(item.models).map((itemModel) => {
                    const selected = item.id === provider.id && itemModel.id === model.id
                    const levels = getModelReasoningLevels(itemModel)
                    return (
                      <div key={itemModel.id} className={styles.modelMenuEntry}>
                        <button
                          type="button"
                          className={`${styles.modelMenuModel} ${selected ? styles.modelMenuModelSelected : ''}`}
                          aria-current={selected ? 'true' : undefined}
                          onClick={() => selectModel(item.id, itemModel.id)}
                        >
                          <span>
                            {itemModel.name === itemModel.id
                              ? itemModel.id
                              : `${itemModel.name} (${itemModel.id})`}
                          </span>
                          {selected ? <IconCheckOutline16 /> : null}
                        </button>
                        {selected && levels.length > 0 ? (
                          <div
                            className={styles.modelMenuEfforts}
                            role="group"
                            aria-label={t('providerReasoningLevel')}
                          >
                            <span>{t('providerReasoningLevel')}</span>
                            {levels.map((level) => (
                              <button
                                key={level}
                                type="button"
                                className={`${styles.modelMenuEffort} ${selectedEffort === level ? styles.modelMenuEffortSelected : ''}`}
                                aria-pressed={selectedEffort === level}
                                onClick={() => selectEffort(level)}
                              >
                                {effortLabel(level)}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
