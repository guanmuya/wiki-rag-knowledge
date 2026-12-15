import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { Avatar, Button as SemiButton, Tag } from '@douyinfe/semi-ui'
import { IconClose, IconExit, IconMenu } from '@douyinfe/semi-icons'
import { useAuth } from '../auth'
import { isDesktop, metaApi, setupApi } from '../api'
import OfflineBanner from './OfflineBanner'
import LockBanner from './LockBanner'
import ErrorBoundary from './ErrorBoundary'
import ThemeSwitch from './ThemeSwitch'

interface NavItem {
  to: string
  label: string
  icon: NavIconName
  adminOnly?: boolean
  match?: (path: string) => boolean
}

type NavIconName = 'book' | 'chat' | 'agent' | 'search' | 'clock' | 'users' | 'settings' | 'info' | 'usage'

/**
 * 导航图标用内联 SVG，而不是 ▤ ✦ ⌕ 这类字符。
 * 字符图标的字重/基线随字体变化，七行排在一起粗细不一，是最显「廉价」的细节之一。
 */
const NAV_ICONS: Record<NavIconName, ReactElement> = {
  book: (
    <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3H8a2 2 0 0 1 2 2v11a1.6 1.6 0 0 0-1.6-1.6H4.5A1.5 1.5 0 0 1 3 13V4.5Zm10 0A1.5 1.5 0 0 1 14.5 3H18a1.5 1.5 0 0 1 1.5 1.5V13A1.5 1.5 0 0 1 18 14.5h-3.4A1.6 1.6 0 0 0 13 16V5Z" />
  ),
  chat: (
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4.2 3.2A.7.7 0 0 1 3.7 17V5.5Z" />
  ),
  agent: (
    <>
      <rect x="4" y="6" width="12" height="9" rx="2.5" />
      <path d="M10 3v3M7.2 10v1.2M12.8 10v1.2M7.5 15v2M12.5 15v2" />
    </>
  ),
  search: (
    <>
      <circle cx="9.5" cy="9.5" r="5.5" />
      <path d="m13.8 13.8 4.2 4.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6.5V10l2.4 1.6" />
    </>
  ),
  users: (
    <>
      <circle cx="8" cy="7.5" r="2.8" />
      <path d="M3.5 16.5c.6-2.6 2.4-4 4.5-4s3.9 1.4 4.5 4" />
      <path d="M13.4 5.2a2.6 2.6 0 0 1 0 4.9M14.4 12.9c1.4.4 2.4 1.6 2.8 3.6" />
    </>
  ),
  usage: (
    <>
      <path d="M3.5 16.5h13" />
      <path d="M5.5 14V9.5M10 14V5M14.5 14v-3" />
    </>
  ),
  settings: (
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 3.2v1.6M10 15.2v1.6M3.2 10h1.6M15.2 10h1.6M5.2 5.2l1.1 1.1M13.7 13.7l1.1 1.1M14.8 5.2l-1.1 1.1M6.3 13.7l-1.1 1.1" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4.2M10 6.6v.2" />
    </>
  ),
}

function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {NAV_ICONS[name]}
    </svg>
  )
}

/**
 * 导航按「工作台 / 管理 / 系统」分组。
 * 平铺七个入口时，管理员项和日常项混在一起，用户找不到重点；
 * 分组后日常高频入口在上，管理项在下，符合使用频率。
 */
const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '工作台',
    items: [
      { to: '/kbs', label: '知识库', icon: 'book', match: (p) => p.startsWith('/kbs') },
      { to: '/chat', label: '智能问答', icon: 'chat', match: (p) => p.startsWith('/chat') },
      { to: '/agent', label: '个人 Agent', icon: 'agent', adminOnly: true, match: (p) => p.startsWith('/agent') },
      { to: '/search', label: '检索调试', icon: 'search', match: (p) => p.startsWith('/search') },
      { to: '/tasks', label: '任务中心', icon: 'clock', match: (p) => p.startsWith('/tasks') },
    ],
  },
  {
    label: '管理',
    items: [
      { to: '/admin/users', label: '用户管理', icon: 'users', adminOnly: true, match: (p) => p.startsWith('/admin/users') },
      { to: '/admin/models', label: '模型设置', icon: 'settings', adminOnly: true, match: (p) => p.startsWith('/admin/models') },
      { to: '/admin/usage', label: '用量概览', icon: 'usage', adminOnly: true, match: (p) => p.startsWith('/admin/usage') },
    ],
  },
  {
    label: '系统',
    items: [{ to: '/about', label: '关于', icon: 'info', match: (p) => p.startsWith('/about') }],
  },
]

export default function Layout() {
  const { user, isAdmin, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const menuCloseRef = useRef<HTMLButtonElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const [appInfo, setAppInfo] = useState<{ version: string; dataDir: string } | null>(null)
  // 企业名在首次初始化时写入 app_settings，作为侧边栏标题展示；
  // 没设置就退回产品名，不让标题空着。
  const [orgName, setOrgName] = useState('')
  // 个人 Agent 可以被 WRK_AGENT_ENABLED=0 整体关掉；关掉时连导航一起隐藏，
  // 避免点进去只看到 404。
  const [agentEnabled, setAgentEnabled] = useState(true)

  const closeMobileMenu = useCallback(() => {
    setMobileOpen(false)
    menuToggleRef.current?.focus()
  }, [])

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1024px)')
    const onResize = () => {
      if (!narrow.matches) setMobileOpen(false)
    }
    narrow.addEventListener('change', onResize)
    return () => narrow.removeEventListener('change', onResize)
  }, [])

  useEffect(() => {
    if (!mobileOpen) return
    menuCloseRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMobileMenu()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled])',
      ) ?? []).filter((item) => item.getClientRects().length > 0)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && (document.activeElement === first || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (document.activeElement === last || !sidebarRef.current?.contains(document.activeElement))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen, closeMobileMenu])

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
      .then((meta) => {
        if (alive && meta.capabilities?.agent_enabled === false) setAgentEnabled(false)
      })
      .catch(() => {
        /* 读不到 meta 就按默认开启处理，不挡导航 */
      })
    return () => {
      alive = false
    }
  }, [])

  const groups = NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.filter(
      (it) => (!it.adminOnly || isAdmin) && (it.to !== '/agent' || agentEnabled),
    ),
  })).filter((g) => g.items.length > 0)
  const isFlush = location.pathname.startsWith('/chat') || location.pathname.startsWith('/agent')

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-shell">
      {mobileOpen ? (
        <button
          type="button"
          className="sidebar-backdrop mobile-only"
          aria-label="关闭导航菜单"
          tabIndex={-1}
          onClick={closeMobileMenu}
        />
      ) : null}
      <aside
        id="primary-navigation"
        ref={sidebarRef}
        className={`sidebar ${mobileOpen ? 'open' : ''}`}
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
        aria-label="主导航"
      >
        <div className="brand">
          <div className="brand-mark">知</div>
          <div className="brand-text">
            <strong>{orgName || '企业知识库'}</strong>
          </div>
          <button
            type="button"
            ref={menuCloseRef}
            className="icon-btn sidebar-close mobile-only"
            aria-label="关闭导航菜单"
            onClick={closeMobileMenu}
          >
            <IconClose size="small" />
          </button>
        </div>

        <nav className="nav">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((it) => (
                <NavLink
                  key={it.to}
                  to={it.to}
                  onClick={() => { if (mobileOpen) closeMobileMenu() }}
                  className={({ isActive }) =>
                    `nav-item ${isActive || it.match?.(location.pathname) ? 'active' : ''}`
                  }
                >
                  <span className="nav-icon"><NavIcon name={it.icon} /></span>
                  <span>{it.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          {/* 外观档位放在这里：与「我是谁 / 数据在哪 / 退出」同属底部个人区，
              桌面端常驻可见，移动端随抽屉一起出现。 */}
          <ThemeSwitch />
          {/* 当前用户是一张小白卡，退出放在卡片右侧：和「我是谁」放在一起，
              不再单独占一整行按钮。 */}
          <div className="user-chip">
            <Avatar size="small" className="wrk-avatar">
              {initials(user?.display_name || user?.username || '?')}
            </Avatar>
            <div className="user-meta">
              <strong>{user?.display_name || user?.username}</strong>
              <span>{isAdmin ? '管理员' : '普通员工'}</span>
            </div>
            <SemiButton
              className="user-logout"
              theme="borderless"
              type="tertiary"
              size="small"
              icon={<IconExit />}
              aria-label="退出登录"
              title="退出登录"
              onClick={handleLogout}
            />
          </div>
          {appInfo && (
            <button
              type="button"
              className="desktop-data-link"
              title={appInfo.dataDir}
              onClick={() => void window.wrkDesktop?.openPath('data')}
            >
              数据目录 · v{appInfo.version}
            </button>
          )}
        </div>
      </aside>

      <div className={`main ${isFlush ? 'main-flush' : ''}`}>
        <header className="topbar">
          <button
            type="button"
            className="icon-btn mobile-only"
            ref={menuToggleRef}
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="切换菜单"
            aria-controls="primary-navigation"
            aria-expanded={mobileOpen}
          >
            <IconMenu size="default" />
          </button>
          <div className="breadcrumb">
            <span>{orgName || '企业知识库'}</span>
            <span className="sep">/</span>
            <strong>{currentTitle(location.pathname)}</strong>
          </div>
          <div className="topbar-right">
            <span className="topbar-user">{user?.display_name || user?.username}</span>
            <Tag size="small" color="grey">{isAdmin ? '管理员' : '员工'}</Tag>
          </div>
        </header>
        <main className={isFlush ? 'content content-flush' : 'content'}>
          {/* 后端被写锁挡住时全局提示一次，各页面只需保留自己的数据 */}
          <LockBanner />
          {location.pathname.startsWith('/kbs') && !location.pathname.startsWith('/kbs/') ? (
            <OfflineBanner />
          ) : null}
          {/* 页面渲染抛错时只兜住内容区：侧边栏与顶栏还在，用户能换页面自救援。
              key 用 pathname：换路由即重新挂载，上一次的错误状态自动清掉。 */}
          <ErrorBoundary key={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}

function currentTitle(path: string): string {
  if (path.startsWith('/admin/users')) return '用户管理'
  if (path.startsWith('/admin/models')) return '模型设置'
  if (path.startsWith('/admin/usage')) return '用量概览'
  if (path.startsWith('/kbs/')) return '知识库详情'
  if (path.startsWith('/kbs')) return '知识库'
  if (path.startsWith('/chat')) return '智能问答'
  if (path.startsWith('/agent')) return '个人 Agent'
  if (path.startsWith('/search')) return '检索调试'
  if (path.startsWith('/tasks')) return '任务中心'
  if (path.startsWith('/about')) return '关于'
  return '企业知识库'
}

function initials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 1).toUpperCase()
}
