import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconHeart,
  IconMoreHorizontal,
  IconMove,
  IconTrash,
} from './ShowcaseIcons'

type MenuItem = {
  id: string
  label: string
  icon: ReactNode
  danger?: boolean
  disabled?: boolean
}

type MenuEntry = { type: 'item'; item: MenuItem } | { type: 'separator'; id: string }

const MENU_ENTRIES: MenuEntry[] = [
  {
    type: 'item',
    item: { id: 'copy', label: '复制链接', icon: <IconCopy size={17} /> },
  },
  {
    type: 'item',
    item: { id: 'favorite', label: '添加到收藏', icon: <IconHeart size={17} /> },
  },
  {
    type: 'item',
    item: { id: 'export', label: '下载副本', icon: <IconDownload size={17} />, disabled: true },
  },
  { type: 'separator', id: 'group-1' },
  {
    type: 'item',
    item: { id: 'move', label: '移动到…', icon: <IconMove size={17} /> },
  },
  { type: 'separator', id: 'group-2' },
  {
    type: 'item',
    item: { id: 'delete', label: '删除工作空间', icon: <IconTrash size={17} />, danger: true },
  },
]

export default function ShowcaseMenu({
  onAction,
}: {
  onAction: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const closeMenu = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      itemRefs.current.find((item) => item && !item.disabled)?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) closeMenu()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  const getEnabledItems = () =>
    itemRefs.current.filter((item): item is HTMLButtonElement => Boolean(item && !item.disabled))

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
    }
  }

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu(true)
      return
    }
    if (event.key === 'Tab') {
      closeMenu()
      return
    }

    const items = getEnabledItems()
    if (!items.length) return
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement)
    let nextIndex = currentIndex

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1
    } else if (event.key === 'Home') {
      event.preventDefault()
      nextIndex = 0
    } else if (event.key === 'End') {
      event.preventDefault()
      nextIndex = items.length - 1
    } else {
      return
    }

    items[nextIndex]?.focus()
  }

  const handleSelect = (item: MenuItem) => {
    closeMenu(true)
    onAction(item.danger ? `${item.label}：演示环境不会删除真实数据` : `${item.label}：操作已确认`)
  }

  let itemIndex = -1

  return (
    <div className="sc-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="sc-btn sc-btn--secondary sc-menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleTriggerKeyDown}
      >
        <IconMoreHorizontal size={18} />
        工作空间操作
        <IconChevronDown size={15} className={`sc-menu__caret ${open ? 'is-open' : ''}`} />
      </button>

      {open ? (
        <div
          ref={menuRef}
          className="sc-menu__panel"
          role="menu"
          aria-label="知识空间操作"
          onKeyDown={handleMenuKeyDown}
        >
          <div className="sc-menu__caption">设计知识库</div>
          {MENU_ENTRIES.map((entry) => {
            if (entry.type === 'separator') {
              return <div key={entry.id} className="sc-menu__separator" role="separator" />
            }
            itemIndex += 1
            const currentIndex = itemIndex
            const { item } = entry
            return (
              <button
                key={item.id}
                ref={(node) => {
                  itemRefs.current[currentIndex] = node
                }}
                type="button"
                role="menuitem"
                className={`sc-menu__item ${item.danger ? 'is-danger' : ''}`}
                disabled={item.disabled}
                onClick={() => handleSelect(item)}
              >
                <span className="sc-menu__icon">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
