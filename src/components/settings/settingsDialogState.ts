import { create } from 'zustand'
import { setActiveProvider, useSettings } from '../../services/settings.js'

/** 设置弹窗的分组：通用设置 / 模型与供应商 / 数据管理 */
export type SettingsSection = 'general' | 'providers' | 'data'

/** 设置弹窗：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 没有 API Key 时打开设置并选中供应商配置，返回是否已有 Key */
export const ensureApiKey = (providerId?: string) => {
  const state = useSettings.getState()
  const provider =
    state.providers.find((item) => item.id === providerId) ??
    state.providers.find((item) => item.id === state.activeProviderId)
  if (provider?.apiKey) {
    return true
  }
  if (provider) {
    setActiveProvider(provider.id)
  }
  openSettings('providers')
  return false
}
