import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { Toast } from '@douyinfe/semi-ui'
import { ApiError, authApi, configureApiHandlers, getToken, setToken } from './api'
import type { GrantLevel, MeResponse, Permissions, User } from './types'
import { clearPendingAsk } from './pages/home/pendingAsk'

export interface ToastItem {
  id: number
  kind: 'info' | 'success' | 'error'
  text: string
}

interface AuthState {
  user: User | null
  permissions: Permissions | null
  loading: boolean
  isAdmin: boolean
  levelOf: (kbId: number) => GrantLevel | null
  canManage: (kbId: number) => boolean
  login: (username: string, password: string) => Promise<User>
  /** 清掉本地登录态与令牌（不发登出请求，用于改密后旧令牌已失效等场景）。 */
  clearSession: () => void
  logout: () => Promise<void>
  refreshMe: () => Promise<MeResponse | null>
  mustChangePassword: boolean
  clearMustChange: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}

interface ToastState {
  push: (text: string, kind?: ToastItem['kind']) => void
  dismiss: (id?: number) => void
}

const ToastContext = createContext<ToastState | null>(null)

export function useToast(): ToastState {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast 必须在 ToastProvider 内使用')
  return ctx
}

/**
 * 全局提示走 Semi Toast。
 *
 * 页面只关心「一句话 + 语气」，不自己维护队列、去重和定时器：
 * 重复文案由 Semi 的栈式 Toast 自然叠在一起，不会出现两条一模一样的提示。
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const push = useCallback((text: string, kind: ToastItem['kind'] = 'info') => {
    const options = { content: text, duration: kind === 'error' ? 6 : 3 }
    if (kind === 'success') Toast.success(options)
    else if (kind === 'error') Toast.error(options)
    else Toast.info(options)
  }, [])

  const dismiss = useCallback(() => {
    Toast.destroyAll()
  }, [])

  const value = useMemo<ToastState>(() => ({ push, dismiss }), [push, dismiss])

  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
}

/** 读取 401 后要跳转的登录地址，交给 AuthProvider 处理。 */
const UNAUTHORIZED_EVENT = 'wrk:unauthorized'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [permissions, setPermissions] = useState<Permissions | null>(null)
  const [loading, setLoading] = useState(true)
  const { push } = useToast()

  const refreshMe = useCallback(async (): Promise<MeResponse | null> => {
    if (!getToken()) {
      setUser(null)
      setPermissions(null)
      return null
    }
    try {
      const data = await authApi.me()
      setUser(data.user)
      setPermissions(data.permissions)
      return data
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setToken(null)
      }
      setUser(null)
      setPermissions(null)
      return null
    }
  }, [])

  useEffect(() => {
    configureApiHandlers({
      onUnauthorized: () => {
        clearPendingAsk()
        setToken(null)
        setUser(null)
        setPermissions(null)
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
      },
      onForbidden: (detail: string) => {
        push(detail || '没有操作权限', 'error')
      },
    })
  }, [push])

  useEffect(() => {
    let alive = true
    ;(async () => {
      await refreshMe()
      if (alive) setLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [refreshMe])

  const login = useCallback(async (username: string, password: string): Promise<User> => {
    // 换人登录：上一轮留在内存里的「一步式提问」交接单一律作废
    clearPendingAsk()
    const res = await authApi.login(username, password)
    setToken(res.token)
    setUser(res.user)
    try {
      const me = await authApi.me()
      setUser(me.user)
      setPermissions(me.permissions)
    } catch {
      setPermissions({ is_admin: res.user.role === 'admin', kb_grants: [] })
    }
    return res.user
  }, [])

  const clearSession = useCallback(() => {
    clearPendingAsk()
    setToken(null)
    setUser(null)
    setPermissions(null)
  }, [])

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } catch {
      /* 无状态令牌，失败也继续本地登出 */
    }
    clearPendingAsk()
    setToken(null)
    setUser(null)
    setPermissions(null)
  }, [])

  const levelOf = useCallback(
    (kbId: number): GrantLevel | null => {
      if (permissions?.is_admin) return 'manage'
      const g = permissions?.kb_grants.find((x) => x.kb_id === kbId)
      return g ? g.level : null
    },
    [permissions],
  )

  const canManage = useCallback((kbId: number) => levelOf(kbId) === 'manage', [levelOf])

  const clearMustChange = useCallback(() => {
    setUser((prev) => (prev ? { ...prev, must_change_password: false } : prev))
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      user,
      permissions,
      loading,
      isAdmin: Boolean(permissions?.is_admin),
      levelOf,
      canManage,
      login,
      clearSession,
      logout,
      refreshMe,
      mustChangePassword: Boolean(user?.must_change_password),
      clearMustChange,
    }),
    [user, permissions, loading, levelOf, canManage, login, clearSession, logout, refreshMe, clearMustChange],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export { UNAUTHORIZED_EVENT }
