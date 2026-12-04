import type { ReactNode } from 'react'

type IconProps = {
  size?: number
  className?: string
}

function IconBase({
  size = 20,
  className,
  children,
}: IconProps & {
  children: ReactNode
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function ApertureMark({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 3.75 16.35 8.1M20.25 12h-6.1M17.25 17.75l-3.15-5.45M12 20.25 7.65 15.9M3.75 12h6.1M6.75 6.25l3.15 5.45" />
    </svg>
  )
}

export function IconSun(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5" />
    </IconBase>
  )
}

export function IconMoon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20.4 14.9A8.5 8.5 0 0 1 9.1 3.6 8.6 8.6 0 1 0 20.4 14.9Z" />
    </IconBase>
  )
}

export function IconMenu(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h16M4 12h16M4 17h10" />
    </IconBase>
  )
}

export function IconClose(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </IconBase>
  )
}

export function IconChevronDown(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 9 6 6 6-6" />
    </IconBase>
  )
}

export function IconChevronRight(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m9 6 6 6-6 6" />
    </IconBase>
  )
}

export function IconArrowRight(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 12h16M14 6l6 6-6 6" />
    </IconBase>
  )
}

export function IconArrowUpRight(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 17 17 7M8 7h9v9" />
    </IconBase>
  )
}

export function IconSearch(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="m15.4 15.4 4.1 4.1" />
    </IconBase>
  )
}

export function IconCheck(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m5 12.5 4.2 4.2L19 6.8" />
    </IconBase>
  )
}

export function IconCopy(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="8" y="8" width="11" height="11" rx="2.4" />
      <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
    </IconBase>
  )
}

export function IconBell(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M18 9a6 6 0 0 0-12 0c0 7-2.2 7-2.2 8.2h16.4C20.2 16 18 16 18 9Z" />
      <path d="M9.7 20a2.5 2.5 0 0 0 4.6 0" />
    </IconBase>
  )
}

export function IconSliders(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h5M15 7h5M4 17h9M19 17h1M4 12h1M11 12h9" />
      <circle cx="12" cy="7" r="3" />
      <circle cx="16" cy="17" r="3" />
      <circle cx="9" cy="12" r="3" />
    </IconBase>
  )
}

export function IconSparkles(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4L12 3ZM18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2ZM5.2 14.8l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6.6-1.7Z" />
    </IconBase>
  )
}

export function IconLayers(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m12 3 8.5 4.6L12 12.2 3.5 7.6 12 3Z" />
      <path d="m4.3 11.4 7.7 4.2 7.7-4.2M4.3 15.2l7.7 4.2 7.7-4.2" />
    </IconBase>
  )
}

export function IconLink(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m9.8 14.2 4.4-4.4" />
      <path d="M7.1 16.9 5.8 18.2a3.7 3.7 0 0 1-5.2-5.2L4 9.6a3.7 3.7 0 0 1 5.2 0M16.9 7.1l1.3-1.3a3.7 3.7 0 0 1 5.2 5.2L20 14.4a3.7 3.7 0 0 1-5.2 0" transform="translate(-1)" />
    </IconBase>
  )
}

export function IconBook(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5.2A2.2 2.2 0 0 1 6.2 3H10a2 2 0 0 1 2 2v14a2.2 2.2 0 0 0-2-1.8H4V5.2Z" />
      <path d="M20 5.2A2.2 2.2 0 0 0 17.8 3H14a2 2 0 0 0-2 2v14a2.2 2.2 0 0 1 2-1.8h6V5.2Z" />
    </IconBase>
  )
}

export function IconFocus(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M8 4H6a2 2 0 0 0-2 2v2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <circle cx="12" cy="12" r="3.2" />
    </IconBase>
  )
}

export function IconInbox(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 18.5v-13Z" />
      <path d="M4 14h5l1.3 2h3.4L15 14h5" />
    </IconBase>
  )
}

export function IconGrid(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4" y="4" width="6" height="6" rx="1.4" />
      <rect x="14" y="4" width="6" height="6" rx="1.4" />
      <rect x="4" y="14" width="6" height="6" rx="1.4" />
      <rect x="14" y="14" width="6" height="6" rx="1.4" />
    </IconBase>
  )
}

export function IconKeyboard(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M7 13.5h.01M10.3 13.5h.01M13.7 13.5h.01M17 13.5h.01M8 16h8" />
    </IconBase>
  )
}

export function IconZap(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M13.2 2 4.8 13h6.1L9.9 22l9-12h-6.2L13.2 2Z" />
    </IconBase>
  )
}

export function IconInfo(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 10.6V17M12 7.3h.01" />
    </IconBase>
  )
}

export function IconPlus(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M5 12h14" />
    </IconBase>
  )
}

export function IconMinus(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 12h14" />
    </IconBase>
  )
}

export function IconHeart(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20.8 5.8a5 5 0 0 0-7.1 0L12 7.5l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.1a5 5 0 0 0 0-7.1Z" />
    </IconBase>
  )
}

export function IconShare(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 15V3M8 7l4-4 4 4" />
      <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
    </IconBase>
  )
}

export function IconDownload(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3v12M7 10l5 5 5-5" />
      <path d="M5 19h14" />
    </IconBase>
  )
}

export function IconMove(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4" />
    </IconBase>
  )
}

export function IconTrash(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h16M9 7V4h6v3M6.5 7l.8 13h9.4l.8-13M10 11v5M14 11v5" />
    </IconBase>
  )
}

export function IconCommand(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 8H7.5a3.5 3.5 0 1 1 3.5-3.5V16a3.5 3.5 0 1 0 3.5-3.5H8a3.5 3.5 0 1 0 3.5 3.5V4.5A3.5 3.5 0 1 1 15 8h1.5a3.5 3.5 0 1 0-3.5 3.5" />
    </IconBase>
  )
}

export function IconFileText(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 3h8l4 4v14H6V3Z" />
      <path d="M14 3v5h5M9 12h6M9 16h6" />
    </IconBase>
  )
}

export function IconQuote(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9.5 7.5H6.8A2.8 2.8 0 0 0 4 10.3v2.2a2.5 2.5 0 0 0 2.5 2.5H9v1.5A2.5 2.5 0 0 1 6.5 19M20 7.5h-2.7a2.8 2.8 0 0 0-2.8 2.8v2.2a2.5 2.5 0 0 0 2.5 2.5H19v1.5a2.5 2.5 0 0 1-2.5 2.5" />
    </IconBase>
  )
}

export function IconRefresh(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 11a8 8 0 1 0-2.3 6.2M20 4v7h-7" />
    </IconBase>
  )
}

export function IconLock(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="5" y="10" width="14" height="11" rx="2.5" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </IconBase>
  )
}

export function IconMoreHorizontal(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </IconBase>
  )
}

export function IconExternalLink(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M13 5h6v6M19 5l-8 8" />
      <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
    </IconBase>
  )
}
