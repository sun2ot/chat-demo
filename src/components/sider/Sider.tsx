import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { BackupError, exportHistory } from '../../services/chat/backup.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { newChat, removeSessions, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { downloadBlob } from '../../utils/download.js'
import {
  IconCloseOutline16,
  IconDownloadOutline16,
  IconPanelLeftOutline16,
  IconSelectOutline16,
  IconSettingsOutline16,
  IconTrashOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/** 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const groups = useMemo(() => groupSessions(sessions, now, t), [sessions, now, t])
  const [deleting, setDeleting] = useState<SessionSummary[] | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [exporting, setExporting] = useState(false)
  const selectAllRef = useRef<HTMLInputElement>(null)
  const selectedSessions = useMemo(
    () => sessions.filter((session) => selectedIds.has(session.id)),
    [sessions, selectedIds]
  )
  const selectedCount = selectedSessions.length
  const allSelected = sessions.length > 0 && selectedCount === sessions.length
  const partiallySelected = selectedCount > 0 && !allSelected

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = partiallySelected
    }
  }, [partiallySelected, selecting])

  useEffect(() => {
    if (selecting && sessions.length === 0) {
      setSelecting(false)
      setSelectedIds(new Set())
    }
  }, [selecting, sessions.length])

  const exitSelection = () => {
    setSelecting(false)
    setSelectedIds(new Set())
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(sessions.map((session) => session.id)))
  }

  const onExportSelected = async () => {
    if (selectedCount === 0 || exporting) {
      return
    }
    setExporting(true)
    try {
      const { name, blob } = await exportHistory(selectedSessions.map((session) => session.id))
      downloadBlob(blob, name)
    } catch (error) {
      const message =
        error instanceof BackupError
          ? t(error.key)
          : error instanceof Error
            ? error.message
            : String(error)
      showToast({ key: 'historyExportFailed', params: { message }, type: 'error' })
    } finally {
      setExporting(false)
    }
  }

  const busy = deletePending || exporting

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={styles.appName}>{t('appName')}</div>
        <div className={styles.topActions}>
          {sessions.length > 0 ? (
            <IconButton
              size="xs"
              icon={selecting ? <IconCloseOutline16 /> : <IconSelectOutline16 />}
              tooltip={selecting ? t('cancelSelection') : t('selectSessions')}
              tooltipPlacement="bottom"
              aria-pressed={selecting}
              onClick={() => (selecting ? exitSelection() : setSelecting(true))}
            />
          ) : null}
          <IconButton
            size="m"
            icon={<IconPanelLeftOutline16 />}
            tooltip={t('collapseSiderbarButton')}
            tooltipPlacement="bottom"
            onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
          />
        </div>
      </div>
      <button
        type="button"
        className={styles.newChat}
        onClick={() => {
          newChat()
          closeMobileSider()
        }}
      >
        <span className={styles.newChatIcon}>
          <NewChatIcon />
        </span>
        {t('newChat')}
      </button>
      <div className={styles.listWrap}>
        <div className={styles.list}>
          {groups.map((group) => (
            <div key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>{group.label}</div>
              {group.sessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  active={!selecting && session.id === activeId}
                  selecting={selecting}
                  selected={selectedIds.has(session.id)}
                  onToggleSelect={() => toggleSelect(session.id)}
                  onDelete={() => setDeleting([session])}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className={clsx(styles.bottom, selecting && styles.selectionBottom)}>
        {selecting ? (
          <div className={styles.selectionPanel}>
            <div className={styles.selectionSummary}>
              <label className={styles.selectAll}>
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                />
                {t('selectAllSessions')}
              </label>
              <span className={styles.selectedCount}>
                {t('selectedSessionsCount', { count: selectedCount })}
              </span>
            </div>
            <div className={styles.selectionActions}>
              <Button
                variant="outlined"
                size="s"
                className={styles.selectionButton}
                disabled={selectedCount === 0 || busy}
                aria-busy={exporting}
                onClick={() => void onExportSelected()}
              >
                <IconDownloadOutline16 />
                {t('exportSelectedSessions', { count: selectedCount })}
              </Button>
              <Button
                variant="dangerOutlined"
                size="s"
                className={styles.selectionButton}
                disabled={selectedCount === 0 || busy}
                onClick={() => setDeleting(selectedSessions)}
              >
                <IconTrashOutline16 />
                {t('deleteSelectedSessions', { count: selectedCount })}
              </Button>
            </div>
          </div>
        ) : (
          <button type="button" className={styles.settings} onClick={() => openSettings('general')}>
            <span className={styles.settingsIcon}>
              <IconSettingsOutline16 />
            </span>
            <span className={styles.settingsLabel}>{t('settings')}</span>
          </button>
        )}
      </div>
      {deleting ? (
        <Modal
          title={
            deleting.length === 1
              ? t('deleteSessionModalContentTitle')
              : t('deleteSessionsModalTitle')
          }
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  const removed = deleting.map((session) => session.id)
                  try {
                    if (await removeSessions(removed)) {
                      setDeleting(null)
                      exitSelection()
                      if (removed.length > 1) {
                        showToast({ key: 'historyDeleted' })
                      }
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {deleting.length === 1
            ? t('deleteSessionWithFilesDescription')
            : t('deleteSessionsModalDescription')}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
