import { useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import { FallbackImage } from './FallbackImage.js'
import { IconLinkOutline14 } from '../base/icons.js'
import type { Source } from '../../services/chat/view.js'
import styles from './SiteLogo.module.css'

/** 服务端未返回站点图标时，按优先级尝试站点自身 favicon 与公共图标服务 */
const getLogoCandidates = (url: string | null, pageUrl?: string) => {
  const candidates = url?.trim() ? [url.trim()] : []
  if (pageUrl) {
    try {
      const parsed = new URL(pageUrl)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const hostname = encodeURIComponent(parsed.hostname)
        candidates.push(
          `${parsed.origin}/favicon.ico`,
          `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`,
          `https://icons.duckduckgo.com/ip3/${hostname}.ico`
        )
      }
    } catch {
      // 非法 URL 直接使用服务端返回的图标地址
    }
  }
  return [...new Set(candidates)]
}

/** 站点图标：依次尝试候选地址，全部失败时显示链接图标 */
export const SiteLogo = ({
  url,
  pageUrl,
  className,
  style,
}: {
  url: string | null
  pageUrl?: string
  className?: string
  style?: CSSProperties
}) => (
  <SiteLogoAttempts
    key={`${url ?? ''}|${pageUrl ?? ''}`}
    candidates={getLogoCandidates(url, pageUrl)}
    className={className}
    style={style}
  />
)

const SiteLogoAttempts = ({
  candidates,
  className,
  style,
}: {
  candidates: string[]
  className?: string
  style?: CSSProperties
}) => {
  const [index, setIndex] = useState(0)
  const src = candidates[index] ?? ''
  return (
    <FallbackImage
      key={src}
      src={src}
      onError={() => {
        if (index + 1 < candidates.length) {
          setIndex(index + 1)
        }
      }}
      fallback={<IconLinkOutline14 />}
      className={clsx(styles.logo, className)}
      imgClassName={styles.img}
      skeletonClassName={styles.placeholder}
      fallbackClassName={clsx(styles.placeholder, styles.fallback)}
      style={style}
    />
  )
}

/** 搜索结果前 4 个站点的重叠缩略图 */
export const SiteThumbnails = ({ sources }: { sources: Source[] }) => (
  <span className={styles.group}>
    {sources.slice(0, 4).map((source) => (
      <SiteLogo
        key={source.url}
        url={source.siteIcon}
        pageUrl={source.url}
        className={styles.thumbnail}
      />
    ))}
  </span>
)
