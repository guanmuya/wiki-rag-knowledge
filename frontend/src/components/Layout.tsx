import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import { useAuth } from '../auth'
import { isDesktop, metaApi, setupApi } from '../api'
import type { MetaInfo } from '../types'
import { offlineCapabilityDetail } from '../offline'
import LockBanner from './LockBanner'
import ErrorBoundary from './ErrorBoundary'
import ThemeSwitch from './ThemeSwitch'
import {
  IconAgent,
  IconBook,
  IconChart,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconClose,
  IconGear,
  IconHome,
  IconInfo,
  IconLogout,
  IconMenu,
  IconSearch,
  IconUsers,
} from './icons'

type NavIcon = (props: { size?: number }) => ReactElement

interface NavItem {
  to: string
  label: string
  icon: NavIcon
  adminOnly?: boolean
  match: (path: string) => boolean
}

/**
 * 方向 C · 对话优先的外壳：
 * - 取消常驻侧栏，顶部只留 60px 轻导航：品牌 + 首页 / 知识库 / 个人 Agent / 任务中心；
 * - 管理员入口（模型 / 用量 / 用户 / 检索调试 / 关于）全部收进头像菜单，不占主路径；
 * - 离线演示模式从整条横幅降为顶栏的琥珀色胶囊，点开才知道细节；
 * - 窄屏仍保留抽屉导航，所有原有路由不变。
 */
const TOP_TABS: NavItem[] = [
  { to: '/', label: '首页', icon: IconHome, match: (p) => p === '/' || p.startsWith('/chat') },
  { to: '/kbs', label: '知识库', icon: IconBook, match: (p) => p.startsWith('/kbs') },
  {
    to: '/agent',
    label: '个人 Agent',
    icon: IconAgent,
    adminOnly: true,
    match: (p) => p.startsWith('/agent'),
  },
  { to: '/tasks', label: '任务中心', icon: IconClock, match: (p) => p.startsWith('/tasks') },
]

const DRAWER_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '工作台',
    items: [
      { to: '/', label: '首页', icon: IconHome, match: (p) => p === '/' || p.startsWith('/chat') },
      { to: '/kbs', label: '知识库', icon: IconBook, match: (p) => p.startsWith('/kbs') },
      {
        to: '/agent',
        label: '个人 Agent',
        icon: IconAgent,
        adminOnly: true,
        match: (p) => p.startsWith('/agent'),
      },
      { to: '/tasks', label: '任务中心', icon: IconClock, match: (p) => p.startsWith('/tasks') },
      { to: '/search', label: '检索调试', icon: IconSearch, match: (p) => p.startsWith('/search') },
    ],
  },
  {
    label: '管理',
    items: [
      {
        to: '/admin/models',
        label: '模型设置',
        icon: IconGear,
        adminOnly: true,
        match: (p) => p.startsWith('/admin/models'),
      },
      {
        to: '/admin/usage',
        label: '用量概览',
        icon: IconChart,
        adminOnly: true,
        match: (p) => p.startsWith('/admin/usage'),
      },
      {
        to: '/admin/users',
        label: '用户管理',
        icon: IconUsers,
        adminOnly: true,
        match: (p) => p.startsWith('/admin/users'),
      },
    ],
  },
  {
    label: '系统',
    items: [{ to: '/about', label: '关于', icon: IconInfo, match: (p) => p.startsWith('/about') }],
  },
]

/** 头像菜单里的二级入口：管理员项按权限过滤，检索调试与关于所有人可见。 */
const ACCOUNT_MENU: Array<{
  to: string
  label: string
  icon: NavIcon
  adminOnly?: boolean
  match: (p: string) => boolean
}> = [
  { to: '/search', label: '检索调试', icon: IconSearch, match: (p) => p.startsWith('/search') },
  {
    to: '/admin/models',
    label: '模型设置',
    icon: IconGear,
    adminOnly: true,
    match: (p) => p.startsWith('/admin/models'),
  },
  {
    to: '/admin/usage',
    label: '用量概览',
    icon: IconChart,
    adminOnly: true,
    match: (p) => p.startsWith('/admin/usage'),
  },
  {
    to: '/admin/users',
    label: '用户管理',
    icon: IconUsers,
    adminOnly: true,
    match: (p) => p.startsWith('/admin/users'),
  },
  { to: '/about', label: '关于', icon: IconInfo, match: (p) => p.startsWith('/about') },
]

export default function Layout() {
  const { user, isAdmin, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [offlineOpen, setOfflineOpen] = useState(false)
  const [meta, setMeta] = useState<MetaInfo | null>(null)
  const [appInfo, setAppInfo] = useState<{ version: string; dataDir: string } | null>(null)
  // 企业名在首次初始化时写入 app_settings，作为顶栏品牌标题展示；没设置就退回产品名。
  const [orgName, setOrgName] = useState('')

  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const menuCloseRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const userPopRef = useRef<HTMLDivElement>(null)
  const userBtnRef = useRef<HTMLButtonElement>(null)
  // 打开菜单时焦点先落到第一项还是最后一项（↑ 打开时落到最后一项）
  const menuFocusEdge = useRef<'first' | 'last'>('first')
  const offlineRef = useRef<HTMLDivElement>(null)
  const offlineBtnRef = useRef<HTMLButtonElement>(null)

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false)
    menuToggleRef.current?.focus()
  }, [])

  const closeMenu = useCallback((restoreFocus = false) => {
    setMenuOpen(false)
    if (restoreFocus) userBtnRef.current?.focus()
  }, [])

  const closeOffline = useCallback((restoreFocus = false) => {
    setOfflineOpen(false)
    if (restoreFocus) offlineBtnRef.current?.focus()
  }, [])

  const getAccountMenuItems = useCallback((): HTMLElement[] => {
    const pop = userPopRef.current
    if (!pop) return []
    return Array.from(
      pop.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
    )
  }, [])

  // 路由变化后收起所有浮层
  useEffect(() => {
    setDrawerOpen(false)
    setMenuOpen(false)
    setOfflineOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1024px)')
    const onResize = () => {
      if (!narrow.matches) setDrawerOpen(false)
    }
    narrow.addEventListener('change', onResize)
    return () => narrow.removeEventListener('change', onResize)
  }, [])

  // 头像菜单 / 离线说明：点外部或按 Esc 收起
  useEffect(() => {
    if (!menuOpen && !offlineOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuOpen && !userMenuRef.current?.contains(target)) setMenuOpen(false)
      if (offlineOpen && !offlineRef.current?.contains(target)) setOfflineOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (menuOpen) closeMenu(true)
      if (offlineOpen) closeOffline(true)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen, offlineOpen, closeMenu, closeOffline])

  // 头像菜单（WAI-ARIA menu button）：打开后焦点进入菜单项；↑/↓ 循环移动、Home/End 到首尾
  // （见 handleAccountMenuKeyDown），Esc 收起并把焦点还给触发按钮（见上一个 effect）。
  useEffect(() => {
    if (!menuOpen) return
    const items = getAccountMenuItems()
    const target = menuFocusEdge.current === 'last' ? items[items.length - 1] : items[0]
    target?.focus()
  }, [menuOpen, getAccountMenuItems])

  const handleAccountMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = getAccountMenuItems()
    if (items.length === 0) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    const focusAt = (index: number) => {
      event.preventDefault()
      items[(index + items.length) % items.length]?.focus()
    }
    if (event.key === 'ArrowDown') {
      focusAt(current < 0 ? 0 : current + 1)
    } else if (event.key === 'ArrowUp') {
      focusAt(current < 0 ? items.length - 1 : current - 1)
    } else if (event.key === 'Home') {
      focusAt(0)
    } else if (event.key === 'End') {
      focusAt(items.length - 1)
    } else if (event.key === ' ') {
      // 链接型 menuitem 原生只认 Enter；菜单里空格也应激活当前项
      const active = document.activeElement as HTMLElement | null
      if (active?.getAttribute('role') === 'menuitem') {
        event.preventDefault()
        active.click()
      }
    } else if (event.key === 'Tab') {
      // 菜单项不参与 Tab 顺序：Tab 收起菜单，焦点交给触发按钮之后（Shift+Tab 时为触发按钮）的下一个可聚焦元素
      event.preventDefault()
      const selector =
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      const focusables = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.getClientRects().length > 0 && !userPopRef.current?.contains(el),
      )
      const triggerIndex = userBtnRef.current ? focusables.indexOf(userBtnRef.current) : -1
      const next =
        triggerIndex >= 0 ? focusables[triggerIndex + (event.shiftKey ? 0 : 1)] : null
      setMenuOpen(false)
      ;(next ?? userBtnRef.current)?.focus()
    }
  }

  // 窄屏抽屉：打开时焦点进抽屉、Esc 关闭、Tab 困在抽屉里
  useEffect(() => {
    if (!drawerOpen) return
    menuCloseRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDrawer()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [],
      ).filter((item) => item.getClientRects().length > 0)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (
        event.shiftKey &&
        (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault()
        last.focus()
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !drawerRef.current?.contains(document.activeElement))
      ) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, closeDrawer])

  useEffect(() => {
    if (!isDesktop()) return
    void window.wrkDesktop?.getInfo().then((info) => {
      setAppInfo({ version: info.version, dataDir: info.dataDir })
    })
  }, [])

  useEffect(() => {
    let alive = true
    void setupApi
      .getOrg()
      .then((r) => {
        if (alive) setOrgName((r.org_name || '').trim())
      })
      .catch(() => {
        /* 读不到企业名不影响使用，保持产品名兜底 */
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void metaApi
      .get()
      .then((data) => {
        if (alive) setMeta(data)
      })
      .catch(() => {
        /* meta 读不到时不显示离线胶囊，也不挡导航 */
      })
    return () => {
      alive = false
    }
  }, [])

  const agentEnabled = meta?.capabilities?.agent_enabled !== false
  const tabs = TOP_TABS.filter((tab) => (!tab.adminOnly || isAdmin) && (tab.to !== '/agent' || agentEnabled))
  const drawerGroups = DRAWER_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.filter(
      (item) => (!item.adminOnly || isAdmin) && (item.to !== '/agent' || agentEnabled),
    ),
  })).filter((group) => group.items.length > 0)
  const accountItems = ACCOUNT_MENU.filter((item) => !item.adminOnly || isAdmin)
  const displayName = user?.display_name || user?.username || '未登录'
  const roleLabel = isAdmin ? '系统管理员' : '普通员工'
  const offline = Boolean(meta?.offline_models)
  const offlineDetail = offlineCapabilityDetail(meta)

  const isFlush = location.pathname.startsWith('/chat') || location.pathname.startsWith('/agent')
  const isHome = location.pathname === '/'
  const contentClass = isFlush ? 'content content-flush' : isHome ? 'content content-home' : 'content'

  const handleLogout = async () => {
    closeMenu()
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-shell c-shell">
      <header className="c-topnav">
        <button
          type="button"
          className="c-icon-btn mobile-only"
          ref={menuToggleRef}
          onClick={() => setDrawerOpen((open) => !open)}
          aria-label="切换菜单"
          aria-controls="mobile-drawer"
          aria-expanded={drawerOpen}
        >
          <IconMenu size={18} />
        </button>

        <Link to="/" className="c-brand" aria-label={`${orgName || '企业知识库'} · 首页`}>
          <span className="brand-mark c-brand-mark" aria-hidden="true">
            知
          </span>
          <strong>{orgName || '企业知识库'}</strong>
        </Link>

        <nav className="c-tabs" id="primary-navigation" aria-label="主导航">
          {tabs.map((tab) => {
            const active = tab.match(location.pathname)
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.to === '/'}
                className={`c-tab ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  if (drawerOpen) closeDrawer()
                }}
              >
                {tab.label}
              </NavLink>
            )
          })}
        </nav>

        <div className="c-topnav-spacer" />

        <div className="c-topnav-actions">
          {offline ? (
            <div className="c-pop-wrap" ref={offlineRef}>
              <button
                type="button"
                ref={offlineBtnRef}
                className="c-offline-chip"
                aria-haspopup="dialog"
                aria-expanded={offlineOpen}
                onClick={() => {
                  setOfflineOpen((open) => !open)
                  setMenuOpen(false)
                }}
              >
                <i className="c-dot warn" aria-hidden="true" />
                离线演示模式
              </button>
              {offlineOpen ? (
                <div className="c-pop c-offline-pop" role="dialog" aria-label="离线演示模式说明">
                  <strong>当前未配置模型，运行在离线演示模式</strong>
                  <p>
                    问答会退化为「检索片段抽取」而非模型生成
                    {offlineDetail}。配置后即可获得正常生成效果。
                  </p>
                  {isAdmin ? (
                    <Link
                      className="btn btn-sm btn-primary"
                      to="/admin/models"
                      onClick={() => closeOffline()}
                    >
                      去配置模型
                    </Link>
                  ) : (
                    <span className="tiny muted">请联系管理员配置</span>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="c-topnav-theme">
            <ThemeSwitch compact />
          </div>

          <div className="c-pop-wrap" ref={userMenuRef}>
            <button
              type="button"
              ref={userBtnRef}
              className="c-user-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? 'account-menu' : undefined}
              aria-label={`账户菜单：${displayName}`}
              onClick={() => {
                menuFocusEdge.current = 'first'
                setMenuOpen((open) => !open)
                setOfflineOpen(false)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                event.preventDefault()
                setOfflineOpen(false)
                const edge = event.key === 'ArrowUp' ? 'last' : 'first'
                if (!menuOpen) {
                  menuFocusEdge.current = edge
                  setMenuOpen(true)
                  return
                }
                const items = getAccountMenuItems()
                const target = edge === 'last' ? items[items.length - 1] : items[0]
                target?.focus()
              }}
            >
              <span className="c-avatar" aria-hidden="true">
                {initials(displayName)}
              </span>
              <span className="c-user-name">{displayName}</span>
              <IconChevronDown size={13} />
            </button>
            {menuOpen ? (
              <div
                id="account-menu"
                ref={userPopRef}
                className="c-pop c-user-pop"
                role="menu"
                aria-label="账户与系统"
                onKeyDown={handleAccountMenuKeyDown}
              >
                <div className="c-user-head">
                  <span className="c-avatar lg" aria-hidden="true">
                    {initials(displayName)}
                  </span>
                  <div className="c-user-head-text">
                    <strong>{displayName}</strong>
                    <span>{roleLabel}</span>
                  </div>
                </div>
                <div className="c-menu-sep" role="separator" />
                {accountItems.map((item) => {
                  const Icon = item.icon
                  const active = item.match(location.pathname)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      role="menuitem"
                      tabIndex={-1}
                      className={`c-menu-item ${active ? 'active' : ''}`}
                      onClick={() => closeMenu()}
                    >
                      <Icon size={15} />
                      <span>{item.label}</span>
                      {active ? <IconCheck size={14} className="c-menu-check" /> : null}
                    </Link>
                  )
                })}
                {appInfo ? (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="c-menu-item"
                    title={appInfo.dataDir}
                    onClick={() => {
                      closeMenu()
                      void window.wrkDesktop?.openPath('data')
                    }}
                  >
                    <IconInfo size={15} />
                    <span>数据目录 · v{appInfo.version}</span>
                  </button>
                ) : null}
                <div className="c-menu-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="c-menu-item danger"
                  onClick={() => void handleLogout()}
                >
                  <IconLogout size={15} />
                  <span>退出登录</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {drawerOpen ? (
        <>
          <button
            type="button"
            className="c-drawer-backdrop"
            aria-label="关闭导航菜单"
            tabIndex={-1}
            onClick={closeDrawer}
          />
          <aside
            id="mobile-drawer"
            ref={drawerRef}
            className="c-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="主导航"
          >
            <div className="c-drawer-head">
              <div className="c-brand">
                <span className="brand-mark c-brand-mark" aria-hidden="true">
                  知
                </span>
                <strong>{orgName || '企业知识库'}</strong>
              </div>
              <button
                type="button"
                ref={menuCloseRef}
                className="c-icon-btn"
                aria-label="关闭导航菜单"
                onClick={closeDrawer}
              >
                <IconClose size={17} />
              </button>
            </div>

            <nav className="c-drawer-nav" aria-label="主导航">
              {drawerGroups.map((group) => (
                <div className="c-drawer-group" key={group.label}>
                  <div className="c-drawer-group-label">{group.label}</div>
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const active = item.match(location.pathname)
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/'}
                        className={`c-drawer-item ${active ? 'active' : ''}`}
                        onClick={() => setDrawerOpen(false)}
                      >
                        <Icon size={16} />
                        <span>{item.label}</span>
                      </NavLink>
                    )
                  })}
                </div>
              ))}
            </nav>

            <div className="c-drawer-foot">
              <ThemeSwitch />
              <div className="c-drawer-user">
                <span className="c-avatar" aria-hidden="true">
                  {initials(displayName)}
                </span>
                <div className="c-drawer-user-text">
                  <strong>{displayName}</strong>
                  <span>{roleLabel}</span>
                </div>
                <button
                  type="button"
                  className="c-icon-btn danger"
                  aria-label="退出登录"
                  title="退出登录"
                  onClick={() => void handleLogout()}
                >
                  <IconLogout size={16} />
                </button>
              </div>
            </div>
          </aside>
        </>
      ) : null}

      <div className={`main ${isFlush ? 'main-flush' : ''}`}>
        <main className={contentClass}>
          {/* 后端被写锁挡住时全局提示一次，各页面只需保留自己的数据 */}
          <LockBanner />
          {/* 页面渲染抛错时只兜住内容区：顶栏还在，用户能换页面自救援。
              key 用 pathname：换路由即重新挂载，上一次的错误状态自动清掉。 */}
          <ErrorBoundary key={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}

function initials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}
