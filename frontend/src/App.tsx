import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Layout from './components/Layout'
import BackendGate from './components/BackendGate'
import { UNAUTHORIZED_EVENT, useAuth } from './auth'
import { LoadingBlock } from './components/ui'
import LoginPage from './pages/LoginPage'
import SetupPage from './pages/SetupPage'
import HomePage from './pages/HomePage'
import KbListPage from './pages/KbListPage'
import KbDetailPage from './pages/KbDetailPage'
import ChatPage from './pages/ChatPage'
import AgentPage from './pages/AgentPage'
import UsersPage from './pages/UsersPage'
import ModelsPage from './pages/ModelsPage'
import UsagePage from './pages/UsagePage'
import TasksPage from './pages/TasksPage'
import SearchPage from './pages/SearchPage'
import AboutPage from './pages/AboutPage'
import ShowcasePage from './pages/ShowcasePage'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <div className="boot-screen">
        <LoadingBlock text="正在恢复登录状态…" />
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  // 强制改密：未改密前不允许进入任何业务页面
  if (user.must_change_password) {
    return <Navigate to="/login" replace state={{ from: location.pathname, forcePassword: true }} />
  }
  return <>{children}</>
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { isAdmin, loading } = useAuth()
  if (loading) return <LoadingBlock text="正在校验权限…" />
  if (!isAdmin) return <Navigate to="/" replace />
  return <>{children}</>
}

export default function App() {
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    const handler = () => navigate('/login', { replace: true })
    window.addEventListener(UNAUTHORIZED_EVENT, handler)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler)
  }, [navigate])

  // 设计展示是独立、可离线浏览的静态页面，不依赖后端探活与登录状态。
  if (location.pathname === '/showcase') {
    return <ShowcasePage />
  }

  return (
    <BackendGate>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<HomePage />} />
          <Route path="/kbs" element={<KbListPage />} />
          <Route path="/kbs/:id" element={<KbDetailPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:conversationId" element={<ChatPage />} />
          <Route
            path="/agent"
            element={
              <RequireAdmin>
                <AgentPage />
              </RequireAdmin>
            }
          />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route
            path="/admin/users"
            element={
              <RequireAdmin>
                <UsersPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/usage"
            element={
              <RequireAdmin>
                <UsagePage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/models"
            element={
              <RequireAdmin>
                <ModelsPage />
              </RequireAdmin>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BackendGate>
  )
}
