import { useEffect, useMemo, useState } from 'react'
import { Button } from '../base/Button.js'
import { IconEditOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { Select } from '../base/Select.js'
import { useTranslate } from '../../i18n/index.js'
import { ModelCapabilityEditor } from './ModelCapabilityEditor.js'
import {
  addProvider,
  removeProvider,
  setActiveProvider,
  setProviderApiKey,
  setProviderModel,
  setProviderModelMetadata,
  updateProvider,
  useSettings,
} from '../../services/settings.js'
import {
  findModelMetadata,
  loadModelsDevCatalog,
  providerFromModelsDev,
} from '../../services/providers/modelsDev.js'
import { fetchProviderModels, protocolOptions } from '../../services/providers/discovery.js'
import {
  getModelReasoningLevels,
  isThinkingDisabledLevel,
  type ModelMetadata,
  type ModelsDevCatalog,
  type ProviderConfig,
  type ProviderProtocol,
} from '../../services/providers/types.js'
import styles from './Settings.module.css'

const slug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const formatNumber = (value: number | undefined) => {
  if (!value) {
    return ''
  }
  if (value >= 1_000_000) {
    return `${Math.round(value / 1_000_000)}M`
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}K`
  }
  return String(value)
}

const mergeProviderModels = (
  remote: Record<string, ModelMetadata>,
  local: Record<string, ModelMetadata>,
  retainLocalOnly = true
) => {
  const merged = Object.fromEntries(
    Object.entries(remote).map(([id, model]) => [id, { ...model, ...local[id] }])
  ) as Record<string, ModelMetadata>
  if (retainLocalOnly) {
    for (const [id, model] of Object.entries(local)) {
      if (!merged[id]) {
        merged[id] = model
      }
    }
  }
  return merged
}

const protocolLabel = (protocol: ProviderProtocol, t: ReturnType<typeof useTranslate>) =>
  protocol === 'anthropic'
    ? t('providerProtocolAnthropic')
    : protocol === 'openai-responses'
      ? t('providerProtocolOpenAIResponses')
      : t('providerProtocolOpenAICompatible')

const ModelDetails = ({ model }: { model: ModelMetadata | undefined }) => {
  const t = useTranslate()
  if (!model) {
    return <div className={styles.providerEmpty}>{t('providerModelMissing')}</div>
  }
  const modalities = model.modalities?.input?.join(', ')
  const outputModalities = model.modalities?.output?.join(', ')
  const efforts = getModelReasoningLevels(model)
  return (
    <div className={styles.modelDetails}>
      <span className={styles.modelChip}>
        {model.reasoning ? t('providerReasoning') : t('providerNoReasoning')}
        {efforts.length > 0
          ? ` · ${efforts
              .map((level) => (isThinkingDisabledLevel(level) ? t('providerReasoningNone') : level))
              .join('/')}`
          : ''}
      </span>
      {model.limit?.context ? (
        <span className={styles.modelChip}>
          {t('providerContext')}: {formatNumber(model.limit.context)}
        </span>
      ) : null}
      {model.limit?.output ? (
        <span className={styles.modelChip}>
          {t('providerOutput')}: {formatNumber(model.limit.output)}
        </span>
      ) : null}
      {modalities ? (
        <span className={styles.modelChip}>
          {t('providerInput')}: {modalities}
        </span>
      ) : null}
      {outputModalities ? (
        <span className={styles.modelChip}>
          {t('providerOutputModalities')}: {outputModalities}
        </span>
      ) : null}
      {model.attachment ? (
        <span className={styles.modelChip}>{t('providerMultimodal')}</span>
      ) : null}
    </div>
  )
}

const ProviderCard = ({
  provider,
  active,
  onActivate,
  onRemove,
  onRefresh,
  refreshing,
}: {
  provider: ProviderConfig
  active: boolean
  onActivate: () => void
  onRemove: () => void
  onRefresh: () => void
  refreshing: boolean
}) => {
  const t = useTranslate()
  const [editingName, setEditingName] = useState(false)
  const modelOptions = Object.values(provider.models).map((model) => ({
    value: model.id,
    label: model.name === model.id ? model.id : `${model.name} (${model.id})`,
  }))
  const selectedModel = provider.models[provider.modelId]
  const finishNameEdit = (value: string) => {
    const name = value.trim()
    setEditingName(false)
    if (name && name !== provider.name) {
      updateProvider(provider.id, { name })
    }
  }
  return (
    <div className={`${styles.providerCard} ${active ? styles.providerCardActive : ''}`}>
      <div className={styles.providerCardHeader}>
        <div className={styles.providerIdentity}>
          {editingName ? (
            <input
              className={`${styles.providerInput} ${styles.providerNameInput}`}
              defaultValue={provider.name}
              aria-label={t('providerName')}
              autoFocus
              onFocus={(event) => event.target.select()}
              onBlur={(event) => finishNameEdit(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  finishNameEdit(event.currentTarget.value)
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setEditingName(false)
                }
              }}
            />
          ) : (
            <>
              <strong>{provider.name}</strong>
              <IconButton
                icon={<IconEditOutline16 />}
                tooltip={t('providerRename')}
                onClick={() => setEditingName(true)}
              />
              <span className={styles.providerBadge}>
                {provider.trusted ? t('providerTrusted') : t('providerCustom')}
              </span>
              <span className={styles.providerProtocol}>{protocolLabel(provider.protocol, t)}</span>
            </>
          )}
        </div>
        <Button variant={active ? 'primary' : 'outlined'} size="s" onClick={onActivate}>
          {active ? t('providerActive') : t('providerUse')}
        </Button>
      </div>
      {provider.trusted ? (
        <div className={styles.providerEndpoint}>{provider.api}</div>
      ) : (
        <label className={styles.providerField}>
          <span>{t('providerEndpoint')}</span>
          <input
            className={styles.providerInput}
            value={provider.api}
            onChange={(event) => updateProvider(provider.id, { api: event.target.value })}
          />
        </label>
      )}
      <div className={styles.providerFieldRow}>
        <label className={styles.providerField}>
          <span>{t('providerModel')}</span>
          {modelOptions.length > 0 ? (
            <Select
              ariaLabel={t('providerModel')}
              value={provider.modelId}
              options={modelOptions}
              onChange={(value) => setProviderModel(provider.id, value)}
            />
          ) : (
            <span className={styles.providerEmpty}>{t('providerModelMissing')}</span>
          )}
        </label>
        <label className={styles.providerField}>
          <span>{t('providerApiKey')}</span>
          <input
            className={styles.providerInput}
            type="password"
            autoComplete="off"
            value={provider.apiKey ?? ''}
            placeholder={t('providerApiKeyPlaceholder')}
            onChange={(event) => setProviderApiKey(provider.id, event.target.value.trim() || null)}
          />
        </label>
      </div>
      <ModelDetails model={selectedModel} />
      {selectedModel ? (
        <ModelCapabilityEditor
          model={selectedModel}
          onChange={(model) => setProviderModelMetadata(provider.id, model)}
        />
      ) : null}
      <div className={styles.providerCardActions}>
        <Button
          variant="outlined"
          size="s"
          disabled={!provider.apiKey || refreshing}
          onClick={onRefresh}
        >
          {refreshing ? t('providerFetchingModels') : t('providerRefreshModels')}
        </Button>
        {!provider.trusted ? (
          <Button variant="dangerOutlined" size="s" onClick={onRemove}>
            {t('providerRemove')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export const ProviderSettings = () => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const activeProviderId = useSettings((state) => state.activeProviderId)
  const [catalog, setCatalog] = useState<ModelsDevCatalog | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [trustedId, setTrustedId] = useState('')
  const [trustedKey, setTrustedKey] = useState('')
  const [fetchingTrustedModels, setFetchingTrustedModels] = useState(false)
  const [trustedFetchError, setTrustedFetchError] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customId, setCustomId] = useState('')
  const [customApi, setCustomApi] = useState('')
  const [customKey, setCustomKey] = useState('')
  const [customProtocol, setCustomProtocol] = useState<ProviderProtocol>('openai-compatible')
  const [customModelId, setCustomModelId] = useState('')
  const [customModelsDevId, setCustomModelsDevId] = useState('')
  const [customModels, setCustomModels] = useState<Record<string, ModelMetadata>>({})
  const [selectedCustomModels, setSelectedCustomModels] = useState<string[]>([])
  const [selectedCustomModelId, setSelectedCustomModelId] = useState('')
  const [fetchingCustomModels, setFetchingCustomModels] = useState(false)
  const [customFetchError, setCustomFetchError] = useState('')
  const [refreshingProviderId, setRefreshingProviderId] = useState<string | null>(null)
  const [providerFetchError, setProviderFetchError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void loadModelsDevCatalog()
      .then((value) => {
        if (!cancelled) {
          setCatalog(value)
          for (const configured of useSettings.getState().providers) {
            const catalogProvider = value[configured.id]
            const current = useSettings
              .getState()
              .providers.find((provider) => provider.id === configured.id)
            if (current?.trusted && catalogProvider) {
              const metadata = providerFromModelsDev(catalogProvider)
              updateProvider(current.id, {
                api: current.api || metadata.api,
                models: mergeProviderModels(metadata.models, current.models),
              })
            }
          }
          const firstTrusted = Object.values(value).find(
            (provider) => provider.api && Object.keys(provider.models).length > 0
          )
          setTrustedId((current) => current || firstTrusted?.id || '')
          setLoadError(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(true)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const trustedOptions = useMemo(
    () =>
      Object.values(catalog ?? {})
        .filter(
          (provider) =>
            provider.api && !provider.api.includes('${') && Object.keys(provider.models).length > 0
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((provider) => ({ value: provider.id, label: provider.name })),
    [catalog]
  )
  const selectedTrusted = catalog?.[trustedId]
  const customMetadata = customModelsDevId
    ? findModelMetadata(catalog ?? {}, customModelsDevId)
    : undefined
  const fetchTrustedModels = async () => {
    if (!selectedTrusted?.api || !trustedKey.trim() || fetchingTrustedModels) {
      return
    }
    const provider = providerFromModelsDev(selectedTrusted)
    setFetchingTrustedModels(true)
    setTrustedFetchError('')
    try {
      const models = await fetchProviderModels(provider, trustedKey.trim())
      const availableModels = Object.keys(models).length > 0 ? models : provider.models
      addProvider({
        ...provider,
        apiKey: trustedKey.trim(),
        models: availableModels,
        modelId: Object.keys(availableModels)[0] ?? provider.modelId,
      })
      setTrustedKey('')
    } catch (error) {
      setTrustedFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      setFetchingTrustedModels(false)
    }
  }

  const refreshProviderModels = async (provider: ProviderConfig) => {
    if (!provider.apiKey || refreshingProviderId) {
      return
    }
    setRefreshingProviderId(provider.id)
    setProviderFetchError('')
    try {
      const models = await fetchProviderModels(provider, provider.apiKey)
      const current = useSettings.getState().providers.find((item) => item.id === provider.id)
      if (!current) {
        return
      }
      const merged = mergeProviderModels(models, current.models, false)
      const modelId = merged[current.modelId]
        ? current.modelId
        : (Object.keys(merged)[0] ?? current.modelId)
      updateProvider(provider.id, { models: merged, modelId })
    } catch (error) {
      setProviderFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      setRefreshingProviderId(null)
    }
  }

  const fetchCustomModels = async () => {
    const api = customApi.trim()
    const apiKey = customKey.trim()
    if (!api || !apiKey || fetchingCustomModels) {
      return
    }
    setFetchingCustomModels(true)
    setCustomFetchError('')
    try {
      const models = await fetchProviderModels(
        {
          id: slug(customId || customName) || 'custom',
          api,
          protocol: customProtocol,
        },
        apiKey
      )
      const ids = Object.keys(models)
      setCustomModels(models)
      setSelectedCustomModels(ids)
      setSelectedCustomModelId(ids[0] ?? '')
      if (ids.length === 0) {
        setCustomFetchError(t('providerNoModels'))
      }
    } catch (error) {
      setCustomFetchError(error instanceof Error ? error.message : String(error))
    } finally {
      setFetchingCustomModels(false)
    }
  }

  const addCustom = () => {
    const name = customName.trim()
    const api = customApi.trim()
    const fetchedIds = selectedCustomModels.filter((id) => customModels[id])
    const modelId =
      (selectedCustomModelId && fetchedIds.includes(selectedCustomModelId)
        ? selectedCustomModelId
        : fetchedIds[0]) ||
      customModelId.trim() ||
      customModelsDevId.trim()
    if (!name || !api || !modelId) {
      return
    }
    const rawId = slug(customId || name)
    const id = rawId === 'deepseek' ? 'deepseek-custom' : rawId
    if (!id) {
      return
    }
    const metadata = customMetadata ?? {
      id: modelId,
      name: modelId,
      reasoning: false,
      attachment: false,
      source: 'custom',
    }
    addProvider(
      {
        id,
        name,
        api,
        protocol: customProtocol,
        apiKey: customKey.trim() || null,
        trusted: false,
        models:
          fetchedIds.length > 0
            ? Object.fromEntries(fetchedIds.map((id) => [id, customModels[id]]))
            : { [modelId]: { ...metadata, id: modelId, source: metadata.source ?? 'models.dev' } },
        modelId,
      },
      true
    )
    setCustomOpen(false)
    setCustomName('')
    setCustomId('')
    setCustomApi('')
    setCustomKey('')
    setCustomModelId('')
    setCustomModelsDevId('')
    setCustomModels({})
    setSelectedCustomModels([])
    setSelectedCustomModelId('')
    setCustomFetchError('')
  }

  return (
    <div className={styles.providers}>
      <div className={styles.providerIntro}>
        <div className={styles.label}>{t('providerSettingsTitle')}</div>
        <div className={styles.description}>{t('providerSettingsDescription')}</div>
      </div>
      {loadError ? <div className={styles.error}>{t('providerCatalogFailed')}</div> : null}
      {providerFetchError ? <div className={styles.error}>{providerFetchError}</div> : null}
      <div className={styles.providerAdd}>
        <div className={styles.providerAddTitle}>{t('providerTrustedAdd')}</div>
        <div className={styles.providerAddRow}>
          <Select
            ariaLabel={t('providerTrustedAdd')}
            value={trustedId}
            placeholder={loading ? t('providerCatalogLoading') : t('providerChoose')}
            options={trustedOptions}
            onChange={setTrustedId}
            disabled={loading || trustedOptions.length === 0}
          />
          <input
            className={styles.providerInput}
            type="password"
            autoComplete="off"
            value={trustedKey}
            placeholder={t('providerApiKeyPlaceholder')}
            onChange={(event) => setTrustedKey(event.target.value)}
          />
          <Button
            variant="outlined"
            size="m"
            disabled={!selectedTrusted?.api || !trustedKey.trim() || fetchingTrustedModels}
            onClick={() => void fetchTrustedModels()}
          >
            {fetchingTrustedModels ? t('providerFetchingModels') : t('providerFetchModels')}
          </Button>
        </div>
        {trustedFetchError ? <div className={styles.error}>{trustedFetchError}</div> : null}
      </div>
      <div className={styles.providerAdd}>
        <div className={styles.providerAddTitle}>{t('providerCustomAdd')}</div>
        {!customOpen ? (
          <Button variant="outlined" size="m" onClick={() => setCustomOpen(true)}>
            {t('providerCustomAddButton')}
          </Button>
        ) : (
          <div className={styles.customProviderForm}>
            <div className={styles.providerFieldRow}>
              <label className={styles.providerField}>
                <span>{t('providerName')}</span>
                <input
                  className={styles.providerInput}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
              </label>
              <label className={styles.providerField}>
                <span>{t('providerId')}</span>
                <input
                  className={styles.providerInput}
                  value={customId}
                  placeholder={t('providerIdPlaceholder')}
                  onChange={(e) => setCustomId(e.target.value)}
                />
              </label>
            </div>
            <label className={styles.providerField}>
              <span>{t('providerEndpoint')}</span>
              <input
                className={styles.providerInput}
                value={customApi}
                placeholder="https://api.example.com/v1"
                onChange={(e) => setCustomApi(e.target.value)}
              />
            </label>
            <div className={styles.providerFieldRow}>
              <label className={styles.providerField}>
                <span>{t('providerProtocol')}</span>
                <Select
                  ariaLabel={t('providerProtocol')}
                  value={customProtocol}
                  options={protocolOptions.map((option) => ({
                    value: option.value,
                    label: protocolLabel(option.value, t),
                  }))}
                  onChange={(value) => {
                    setCustomProtocol(value)
                    setCustomModels({})
                    setSelectedCustomModels([])
                    setSelectedCustomModelId('')
                  }}
                />
              </label>
              <label className={styles.providerField}>
                <span>{t('providerModelId')}</span>
                <input
                  className={styles.providerInput}
                  value={customModelId}
                  placeholder="qwen3-coder"
                  onChange={(e) => setCustomModelId(e.target.value)}
                />
              </label>
            </div>
            <label className={styles.providerField}>
              <span>{t('providerModelsDevReference')}</span>
              <input
                className={styles.providerInput}
                value={customModelsDevId}
                placeholder="openai/gpt-5"
                onChange={(e) => setCustomModelsDevId(e.target.value)}
              />
              {customMetadata ? <ModelDetails model={customMetadata} /> : null}
            </label>
            <label className={styles.providerField}>
              <span>{t('providerApiKey')}</span>
              <input
                className={styles.providerInput}
                type="password"
                autoComplete="off"
                value={customKey}
                onChange={(e) => setCustomKey(e.target.value)}
              />
            </label>
            <div className={styles.providerFetchRow}>
              <Button
                variant="outlined"
                size="m"
                disabled={!customApi.trim() || !customKey.trim() || fetchingCustomModels}
                onClick={() => void fetchCustomModels()}
              >
                {fetchingCustomModels ? t('providerFetchingModels') : t('providerFetchModels')}
              </Button>
              {customFetchError ? <span className={styles.error}>{customFetchError}</span> : null}
            </div>
            {Object.keys(customModels).length > 0 ? (
              <div className={styles.modelImport}>
                <div className={styles.providerAddTitle}>{t('providerFetchedModels')}</div>
                <div className={styles.modelImportList}>
                  {Object.values(customModels).map((model) => {
                    const checked = selectedCustomModels.includes(model.id)
                    return (
                      <label key={model.id} className={styles.modelImportRow}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedCustomModels((current) =>
                              checked
                                ? current.filter((id) => id !== model.id)
                                : [...current, model.id]
                            )
                          }
                        />
                        <span className={styles.modelImportName}>{model.name}</span>
                        <button
                          type="button"
                          className={`${styles.modelPill} ${selectedCustomModelId === model.id ? styles.modelPillSelected : ''}`}
                          onClick={(event) => {
                            event.preventDefault()
                            setSelectedCustomModelId(model.id)
                          }}
                        >
                          {model.id}
                        </button>
                      </label>
                    )
                  })}
                </div>
                {selectedCustomModelId && customModels[selectedCustomModelId] ? (
                  <ModelCapabilityEditor
                    model={customModels[selectedCustomModelId]}
                    onChange={(model) =>
                      setCustomModels((current) => ({ ...current, [model.id]: model }))
                    }
                  />
                ) : null}
              </div>
            ) : null}
            <div className={styles.providerCardActions}>
              <Button variant="outlined" size="s" onClick={() => setCustomOpen(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                size="s"
                disabled={
                  !customName.trim() ||
                  !customApi.trim() ||
                  !(
                    customModelId.trim() ||
                    customModelsDevId.trim() ||
                    selectedCustomModels.length > 0
                  )
                }
                onClick={addCustom}
              >
                {t('providerSave')}
              </Button>
            </div>
          </div>
        )}
      </div>
      {providers.map((provider) => (
        <ProviderCard
          key={provider.id}
          provider={provider}
          active={provider.id === activeProviderId}
          onActivate={() => setActiveProvider(provider.id)}
          onRemove={() => removeProvider(provider.id)}
          onRefresh={() => void refreshProviderModels(provider)}
          refreshing={refreshingProviderId === provider.id}
        />
      ))}
      {providers.length === 0 ? (
        <div className={styles.providerEmpty}>{t('providerEmpty')}</div>
      ) : null}
      <div className={styles.providerFootnote}>{t('providerModelsDevSource')}</div>
    </div>
  )
}
