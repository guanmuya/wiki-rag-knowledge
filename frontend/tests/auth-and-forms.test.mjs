/**
 * R6 / R7（除 R7-6 外的表单）/ R6-5 前端请求日志的端到端用例。
 *
 *  - R6-1~4：首次登录强制改密成功后用新密码自动重新登录并进入系统；从受保护路由来的回到原目标；
 *            改密失败保留弹窗与错误；自动重登录失败给出「密码已修改，请使用新密码重新登录」提示；
 *  - R6-5：改密后前端请求日志中不再出现旧令牌，新令牌为 token-b；
 *  - R7-1~5：初始化页、新建知识库、新建用户、重置密码、登录页/强制改密弹窗的表单错误随输入立即清除。
 *
 * 真实 Chromium + 真实 Vite，只把 /api/** 换成确定性内存 mock（含令牌状态机：token-a 待改密、
 * token-b 改密后有效、改密成功即撤销 token-a）。所有请求都记入请求日志用于断言调用顺序与 Authorization 头。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.AUTH_E2E_PORT || 15179)
const BASE = `http://127.0.0.1:${PORT}`
const NOW = '2026-01-01T00:00:00Z'

const USERNAME = 'admin'
const OLD_PW = 'Init#Passw0rd1'
const NEW_PW = 'Newer#Passw0rd2'
const WEAK_PW = 'aaaaaaaaaaaa'
const PRELOAD_TOKEN = 'auth-forms-admin-token'
const TOKEN_A = 'token-a'
const TOKEN_B = 'token-b'

function makeUser(extra = {}) {
  return {
    id: 1, username: 'admin', display_name: '系统管理员', role: 'admin', role_label: '管理员',
    status: 'active', status_label: '正常', is_active: true, must_change_password: false,
    grants: [], last_login_at: null, created_at: NOW, ...extra,
  }
}

const ADMIN_PERMS = { is_admin: true, kb_grants: [] }

function makeKb(id, name, extra = {}) {
  return {
    id, name, description: '制度文件', mode: 'basic', mode_label: '基础分块', my_level: 'manage',
    document_count: 1, chunk_count: 12, status: 'ready', status_label: '可用', status_detail: '',
    embed_signature: 'local-hash-embedding:256', embed_dim: 256, wiki_ready: false,
    created_at: NOW, updated_at: NOW, wiki_ready_at: null,
    stats: { doc_count: 1, chunk_count: 12, wiki_page_count: 0 }, index: { pending_tasks: 0 },
    ...extra,
  }
}

let viteServer
let browser

const clone = (value) => JSON.parse(JSON.stringify(value))

function passwordKinds(pwd) {
  return (
    (/[a-z]/.test(pwd) ? 1 : 0) +
    (/[A-Z]/.test(pwd) ? 1 : 0) +
    (/[0-9]/.test(pwd) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(pwd) ? 1 : 0)
  )
}

async function waitFor(check, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  let lastError
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (err) {
      lastError = err
    }
    await new Promise((pause) => setTimeout(pause, 50))
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`)
}

function createMock(options = {}) {
  const kbs = clone(options.kbs ?? [])
  const users = clone(options.users ?? [makeUser()])
  const state = {
    requests: [],
    loginAttempts: [],
    changePasswordRequests: [],
    setupRequests: [],
    createKbRequests: [],
    createUserRequests: [],
    resetPasswordRequests: [],
    needsSetup: Boolean(options.needsSetup),
    // 认证状态机：password 是当前有效口令；changed 表示待改密账号已完成改密（token-a 失效、token-b 生效）。
    password: options.password ?? OLD_PW,
    changed: false,
    failReloginOnce: Boolean(options.failReloginOnce),
    reloginFailures: 0,
    nextUserId: Math.max(0, ...users.map((u) => u.id)) + 1,
    nextKbId: Math.max(0, ...kbs.map((k) => k.id)) + 1,
  }

  const json = (route, body, status = 200) => route.fulfill({ status, json: body })

  const bearer = (req) => {
    const header = req.headers().authorization || ''
    return header.startsWith('Bearer ') ? header.slice(7) : null
  }

  function meForToken(token) {
    if (options.preloadToken && token === options.preloadToken) {
      return { user: { ...makeUser(), must_change_password: false }, permissions: ADMIN_PERMS }
    }
    if (token === TOKEN_A && !state.changed) {
      return { user: { ...makeUser(), must_change_password: true }, permissions: ADMIN_PERMS }
    }
    if (token === TOKEN_B && state.changed) {
      return { user: { ...makeUser(), must_change_password: false }, permissions: ADMIN_PERMS }
    }
    return null
  }

  async function handle(route) {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()
    let body = undefined
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        body = req.postDataJSON()
      } catch {
        body = undefined
      }
    }
    state.requests.push({
      method, path, authorization: req.headers().authorization || '', body: clone(body ?? null),
    })

    if (path === '/api/meta') {
      return await json(route, {
        version: '1.0.32-auth', app_name: '企业知识库', initialized: !state.needsSetup,
        needs_setup: state.needsSetup, offline_models: false,
      })
    }
    if (path === '/api/setup/status') {
      return await json(route, {
        initialized: !state.needsSetup, org_name: state.needsSetup ? '' : '测试组织',
        app_name: '企业知识库', version: '1.0.32-auth',
      })
    }
    if (path === '/api/setup/org') return await json(route, { org_name: '测试组织' })
    if (path === '/api/setup/admin' && method === 'POST') {
      state.setupRequests.push(clone(body))
      state.needsSetup = false
      return await json(route, { ok: true, user_id: 1, username: body?.username ?? USERNAME })
    }

    if (path === '/api/auth/me') {
      const me = meForToken(bearer(req))
      if (!me) return await json(route, { detail: '登录已失效，请重新登录' }, 401)
      return await json(route, me)
    }
    if (path === '/api/auth/login' && method === 'POST') {
      state.loginAttempts.push(clone(body))
      if (state.changed && state.failReloginOnce && state.reloginFailures === 0) {
        state.reloginFailures += 1
        return await json(route, { detail: '登录服务暂时不可用' }, 500)
      }
      if (body?.username === USERNAME && body?.password === state.password) {
        if (state.changed) {
          return await json(route, { token: TOKEN_B, user: { ...makeUser(), must_change_password: false } })
        }
        return await json(route, { token: TOKEN_A, user: { ...makeUser(), must_change_password: true } })
      }
      return await json(route, { detail: '用户名或密码不正确' }, 401)
    }
    if (path === '/api/auth/change-password' && method === 'POST') {
      state.changePasswordRequests.push(clone(body))
      const token = bearer(req)
      if (!(token === TOKEN_A && !state.changed)) {
        return await json(route, { detail: '登录已失效，请重新登录' }, 401)
      }
      const oldPw = body?.old_password ?? ''
      const newPw = body?.new_password ?? ''
      if (oldPw !== state.password) return await json(route, { detail: '原密码不正确' }, 400)
      if (newPw === state.password) return await json(route, { detail: '新密码不能与原密码相同' }, 400)
      if (newPw.length < 10) return await json(route, { detail: '密码至少 10 位' }, 400)
      if (passwordKinds(newPw) < 3) {
        return await json(route, { detail: '密码需包含大写、小写、数字、符号中的至少三类' }, 400)
      }
      state.password = newPw
      state.changed = true
      return await json(route, { ok: true })
    }
    if (path === '/api/auth/logout' && method === 'POST') return await json(route, { ok: true })

    if (path === '/api/kbs' && method === 'GET') {
      return await json(route, { items: kbs, total: kbs.length })
    }
    if (path === '/api/kbs' && method === 'POST') {
      state.createKbRequests.push(clone(body))
      const created = makeKb(state.nextKbId++, body?.name ?? '未命名', {
        description: body?.description ?? '', mode: body?.mode ?? 'basic',
      })
      kbs.push(created)
      return await json(route, created, 201)
    }
    if (path === '/api/conversations' && method === 'GET') return await json(route, { items: [], total: 0 })
    if (path === '/api/tasks' && method === 'GET') return await json(route, { items: [], total: 0 })
    if (path === '/api/chat/models' && method === 'GET') return await json(route, { items: [], default_id: null })
    if (path === '/api/chat/suggestions' && method === 'GET') return await json(route, { items: [], total: 0 })

    if (path === '/api/users' && method === 'GET') {
      return await json(route, { items: users, total: users.length })
    }
    if (path === '/api/users' && method === 'POST') {
      state.createUserRequests.push(clone(body))
      const created = makeUser({
        id: state.nextUserId++, username: body?.username ?? '', display_name: body?.display_name || body?.username || '',
        role: body?.role ?? 'employee', role_label: body?.role === 'admin' ? '管理员' : '普通员工',
        must_change_password: true, grants: body?.grants ?? [],
      })
      users.push(created)
      return await json(route, created, 201)
    }
    const resetMatch = path.match(/^\/api\/users\/(\d+)\/reset-password$/)
    if (resetMatch && method === 'POST') {
      state.resetPasswordRequests.push({ id: Number(resetMatch[1]), body: clone(body) })
      return await json(route, { ok: true })
    }

    return await json(route, {})
  }

  return { handle, state }
}

async function openPage(hash, options = {}) {
  const mock = createMock(options)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const storageToken = 'storageToken' in options ? options.storageToken : (options.preloadToken ?? null)
  if (storageToken) {
    await context.addInitScript((token) => {
      localStorage.setItem('wrk_token', token)
    }, storageToken)
  }
  await context.route('**/api/**', (route) => mock.handle(route))
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded' })
  return { context, page, mock, pageErrors }
}

async function hashOf(page) {
  return await page.evaluate(() => location.hash)
}

async function storedToken(page) {
  return await page.evaluate(() => localStorage.getItem('wrk_token'))
}

function loginForm(page) {
  return {
    username: page.getByPlaceholder('请输入用户名'),
    password: page.getByPlaceholder('请输入密码'),
    submit: page.getByRole('button', { name: '登录', exact: true }),
    error: page.locator('.login-card .login-error'),
  }
}

function pwdModal(page) {
  const dialog = page.getByRole('dialog', { name: '首次登录，请修改密码' })
  const inputs = dialog.locator('input[type="password"]')
  return {
    dialog,
    oldPwd: inputs.nth(0),
    newPwd: inputs.nth(1),
    confirmPwd: inputs.nth(2),
    submit: dialog.locator('.modal-foot').getByRole('button', { name: '保存并进入系统' }),
    error: dialog.locator('.login-error'),
  }
}

async function fillForcedChange(page, { oldPwd, newPwd, confirmPwd }) {
  const modal = pwdModal(page)
  await modal.dialog.waitFor({ timeout: 20000 })
  if (oldPwd !== undefined) await modal.oldPwd.fill(oldPwd)
  if (newPwd !== undefined) await modal.newPwd.fill(newPwd)
  if (confirmPwd !== undefined) await modal.confirmPwd.fill(confirmPwd)
  return modal
}

/** 等到目标元素从 DOM 消失（表单错误随输入立即清除的时间断言，2 秒内必须消失）。 */
async function assertErrorClearsImmediately(locator, label) {
  await waitFor(async () => (await locator.count()) === 0, `${label}（错误提示应在输入后立即消失）`, 2000)
}

describe('首次登录强制改密与表单错误清除（R6 / R7）', () => {
  before(async () => {
    viteServer = await createServer({
      root: ROOT,
      configFile: resolve(ROOT, 'vite.config.ts'),
      base: '/',
      logLevel: 'error',
      cacheDir: resolve(ROOT, 'node_modules/.vite-auth-forms'),
      server: { host: '127.0.0.1', port: PORT, strictPort: true },
    })
    await viteServer.listen()
    browser = await chromium.launch({ headless: true })
  })

  after(async () => {
    await browser?.close()
    await viteServer?.close()
  })

  // ------------------------------------------------ R6：强制改密后自动重新登录
  test('R6-1 强制改密成功后自动重新登录并进入系统（不再要求二次登录）', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/login', { storageToken: null })
    try {
      const form = loginForm(page)
      await form.username.waitFor({ timeout: 20000 })
      await form.username.fill(USERNAME)
      await form.password.fill(OLD_PW)
      await form.submit.click()

      const modal = await fillForcedChange(page, { oldPwd: OLD_PW, newPwd: NEW_PW, confirmPwd: NEW_PW })
      assert.equal(mock.state.loginAttempts.length, 1, '初始登录 1 次')
      assert.equal(await storedToken(page), TOKEN_A, '登录后本地令牌为 token-a')
      await modal.submit.click()

      // 改密成功 → 自动用新密码重新登录 → 进入首页
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      assert.equal(await hashOf(page), '#/', '改密后应进入首页 #/')
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '改密弹窗关闭')
      assert.equal(await page.getByRole('heading', { name: '登录', exact: true }).count(), 0, '不应再出现要求二次登录的登录表单')

      // 调用顺序：先 change-password（1 次），再用新密码 login
      assert.equal(mock.state.changePasswordRequests.length, 1, 'change-password 只应调用 1 次')
      assert.deepEqual(mock.state.changePasswordRequests[0], { old_password: OLD_PW, new_password: NEW_PW })
      assert.equal(mock.state.loginAttempts.length, 2, '应有且仅有 1 次自动重新登录')
      assert.deepEqual(mock.state.loginAttempts[1], { username: USERNAME, password: NEW_PW }, '自动登录应使用原用户名与新密码')

      const results = await page.evaluate(() => localStorage.getItem('wrk_token'))
      assert.equal(results, TOKEN_B, 'localStorage 令牌应更新为 token-b')

      // 请求日志：change-password 之后不再出现 token-a，后续请求使用 token-b
      const changeIdx = mock.state.requests.findIndex((r) => r.path === '/api/auth/change-password')
      assert.ok(changeIdx >= 0, '请求日志中应有 change-password')
      const afterChange = mock.state.requests.slice(changeIdx + 1)
      const withTokenA = afterChange.filter((r) => r.authorization === `Bearer ${TOKEN_A}`)
      assert.equal(withTokenA.length, 0, `改密之后不应再用旧令牌发请求：${JSON.stringify(withTokenA.map((r) => r.path))}`)
      const withTokenB = afterChange.filter((r) => r.authorization === `Bearer ${TOKEN_B}`)
      assert.ok(withTokenB.length >= 1, '改密之后的请求应带 Bearer token-b')
      const loginIdx = afterChange.findIndex((r) => r.path === '/api/auth/login')
      assert.ok(loginIdx >= 0, 'change-password 之后应调用 login')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R6-2 从受保护路由来的，改密后回到原目标路由', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/kbs', {
      storageToken: null,
      kbs: [makeKb(1, '员工手册')],
    })
    try {
      // 未登录访问 #/kbs → 被守卫送到 #/login
      await waitFor(async () => (await hashOf(page)) === '#/login', '未登录访问 #/kbs 被送到 #/login')
      const form = loginForm(page)
      await form.username.waitFor({ timeout: 20000 })
      await form.username.fill(USERNAME)
      await form.password.fill(OLD_PW)
      await form.submit.click()

      const modal = await fillForcedChange(page, { oldPwd: OLD_PW, newPwd: NEW_PW, confirmPwd: NEW_PW })
      await modal.submit.click()

      // 改密后回到原目标 #/kbs 并渲染知识库列表
      await waitFor(async () => (await hashOf(page)) === '#/kbs', '改密后回到原目标路由 #/kbs', 20000)
      await page.getByRole('heading', { name: '知识库', exact: true }).waitFor({ timeout: 20000 })
      await page.getByRole('heading', { name: '员工手册' }).or(page.getByText('员工手册').first()).first().waitFor({ timeout: 20000 })
      await waitFor(
        () => page.getByRole('button', { name: '+ 新建知识库' }).isVisible(),
        '知识库列表页渲染完成（可见 + 新建知识库）',
      )
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '改密弹窗关闭')
      assert.equal(mock.state.loginAttempts.length, 2, '只应有初始登录 + 自动重新登录，无二次手动登录')
      const kbRequests = mock.state.requests.filter((r) => r.path === '/api/kbs')
      assert.ok(kbRequests.length >= 1, '知识库列表页应请求 /api/kbs')
      assert.ok(
        kbRequests.every((r) => r.authorization === `Bearer ${TOKEN_B}`),
        '登陆目标页后的 /api/kbs 请求应使用新令牌 token-b',
      )
      const changeIdx = mock.state.requests.findIndex((r) => r.path === '/api/auth/change-password')
      const tokenAAfter = mock.state.requests.slice(changeIdx + 1).filter((r) => r.authorization === `Bearer ${TOKEN_A}`)
      assert.equal(tokenAAfter.length, 0, '改密之后不应再出现 token-a')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R6-3 改密失败保留弹窗并显示错误，可修正后成功', { timeout: 120000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/login', { storageToken: null })
    try {
      const form = loginForm(page)
      await form.username.waitFor({ timeout: 20000 })
      await form.username.fill(USERNAME)
      await form.password.fill(OLD_PW)
      await form.submit.click()
      const modal = await fillForcedChange(page, { oldPwd: OLD_PW })

      // ① 新密码 < 10 位（客户端校验，不发请求）
      await modal.newPwd.fill('short')
      await modal.confirmPwd.fill('short')
      await modal.submit.click()
      await modal.error.filter({ hasText: '新密码至少 10 位' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.changePasswordRequests.length, 0, '① 客户端校验不应发出 change-password')
      assert.equal(mock.state.loginAttempts.length, 1, '① 不应调用 login')

      // ② 两次新密码不一致
      await modal.newPwd.fill(NEW_PW)
      await modal.confirmPwd.fill('Other#Passw0rd9')
      await modal.submit.click()
      await modal.error.filter({ hasText: '两次输入的新密码不一致' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.changePasswordRequests.length, 0, '② 客户端校验不应发出 change-password')
      assert.equal(mock.state.loginAttempts.length, 1, '② 不应调用 login')

      // ③ 新密码与原密码相同
      await modal.newPwd.fill(OLD_PW)
      await modal.confirmPwd.fill(OLD_PW)
      await modal.submit.click()
      await modal.error.filter({ hasText: '新密码不能与原密码相同' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.changePasswordRequests.length, 0, '③ 客户端校验不应发出 change-password')
      assert.equal(mock.state.loginAttempts.length, 1, '③ 不应调用 login')

      // ④ 原密码错误（后端 400）
      await modal.oldPwd.fill('Wrong#Passw0rd1')
      await modal.newPwd.fill(NEW_PW)
      await modal.confirmPwd.fill(NEW_PW)
      await modal.submit.click()
      await modal.error.filter({ hasText: '原密码不正确' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.changePasswordRequests.length, 1, '④ 应发出 1 次 change-password')
      assert.equal(await page.locator('[role="dialog"]').count(), 1, '④ 弹窗应保持打开')
      assert.equal(mock.state.loginAttempts.length, 1, '④ 失败后不应自动调用 login')
      assert.equal(await storedToken(page), TOKEN_A)

      // ⑤ 新密码缺少字符类别（后端 400 强度提示）
      await modal.oldPwd.fill(OLD_PW)
      await modal.newPwd.fill(WEAK_PW)
      await modal.confirmPwd.fill(WEAK_PW)
      await modal.submit.click()
      await modal.error.filter({ hasText: '密码需包含大写、小写、数字、符号中的至少三类' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.changePasswordRequests.length, 2, '⑤ 应再发出 1 次 change-password')
      assert.equal(await page.locator('[role="dialog"]').count(), 1, '⑤ 弹窗应保持打开')
      assert.equal(mock.state.loginAttempts.length, 1, '⑤ 失败后不应自动调用 login')
      assert.equal(await storedToken(page), TOKEN_A, '⑤ 失败后本地仍是原令牌')

      // 最后改为合法原密码与合规新密码 → 成功并进入系统
      await modal.oldPwd.fill(OLD_PW)
      await modal.newPwd.fill(NEW_PW)
      await modal.confirmPwd.fill(NEW_PW)
      await modal.submit.click()
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      assert.equal(await hashOf(page), '#/')
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '成功改密后弹窗关闭')
      assert.equal(mock.state.changePasswordRequests.length, 3, '最终成功改密共发出 3 次请求')
      assert.equal(mock.state.loginAttempts.length, 2, '成功后自动用新密码登录 1 次')
      assert.equal(await storedToken(page), TOKEN_B)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R6-4 改密成功但自动重登录失败：给出重登提示', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/login', {
      storageToken: null, failReloginOnce: true,
    })
    try {
      const form = loginForm(page)
      await form.username.waitFor({ timeout: 20000 })
      await form.username.fill(USERNAME)
      await form.password.fill(OLD_PW)
      await form.submit.click()

      const modal = await fillForcedChange(page, { oldPwd: OLD_PW, newPwd: NEW_PW, confirmPwd: NEW_PW })
      await modal.submit.click()

      // change-password 成功 → 自动 login 返回 500 → 关闭弹窗、停在登录页并给出明确提示
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '改密弹窗关闭', 15000)
      await form.error.filter({ hasText: '密码已修改，请使用新密码重新登录' }).waitFor({ timeout: 15000 })
      assert.equal(await hashOf(page), '#/login', '应停留在登录页')
      assert.equal(mock.state.changePasswordRequests.length, 1, 'change-password 已成功发出 1 次')
      assert.equal(mock.state.loginAttempts.length, 2, '应尝试过 1 次自动重新登录（失败）')
      assert.equal(mock.state.loginAttempts[1].password, NEW_PW, '自动重登录使用新密码')
      assert.equal(mock.state.changed, true)

      // 保留用户名输入，密码输入框清空，旧令牌不再保留
      assert.equal(await form.username.inputValue(), USERNAME, '用户名输入框应保留原用户名')
      assert.equal(await form.password.inputValue(), '', '密码输入框应清空')
      assert.equal(await storedToken(page), null, '旧令牌不应再保留在 localStorage')

      // 用户手动输入新密码可成功登录并进入系统
      await form.password.fill(NEW_PW)
      await form.submit.click()
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      assert.equal(await hashOf(page), '#/')
      assert.equal(await storedToken(page), TOKEN_B)
      assert.equal(mock.state.loginAttempts.length, 3, '手动重登后共 3 次 login 尝试')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  // ------------------------------------------------ R7：表单错误随输入立即清除
  test('R7-1 初始化页错误提示随输入清除', { timeout: 90000 }, async () => {
    const validPw = 'Setup#Pass123'
    const { context, page, mock, pageErrors } = await openPage('#/setup', {
      needsSetup: true, storageToken: null,
    })
    try {
      await page.getByRole('heading', { name: '初始化系统' }).waitFor({ timeout: 20000 })
      const pwd = page.getByPlaceholder('请设置密码')
      const confirm = page.getByPlaceholder('再次输入密码')
      const submit = page.getByRole('button', { name: '创建管理员并进入系统' })
      const error = page.locator('.login-card .login-error')
      await pwd.waitFor({ timeout: 20000 })

      await pwd.fill('Abc123')
      await confirm.fill('Abc123')
      await submit.click()
      await error.filter({ hasText: '密码至少 10 位' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.setupRequests.length, 0, '校验失败不应发出初始化请求')

      // 把密码改成 12 位且含三类字符：错误提示立即消失（无需再次提交）
      await pwd.fill(validPw)
      await assertErrorClearsImmediately(error, '修改密码输入后')
      assert.equal(mock.state.setupRequests.length, 0, '仅输入变化不应自动提交')

      // 保持确认密码一致后再次提交 → 发出初始化请求并跳转登录页
      await confirm.fill(validPw)
      await submit.click()
      await waitFor(() => mock.state.setupRequests.length === 1, '发出初始化请求')
      assert.equal(mock.state.setupRequests[0].username, 'admin')
      assert.equal(mock.state.setupRequests[0].password, validPw)
      await waitFor(async () => (await hashOf(page)) === '#/login', '初始化成功后跳转登录页')
      await page.getByRole('heading', { name: '登录', exact: true }).waitFor({ timeout: 20000 })
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R7-2 新建知识库弹窗错误提示随输入清除', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/kbs', {
      preloadToken: PRELOAD_TOKEN,
    })
    try {
      await page.getByRole('heading', { name: '知识库', exact: true }).waitFor({ timeout: 20000 })
      await page.getByRole('button', { name: '+ 新建知识库' }).click()
      const dialog = page.getByRole('dialog', { name: '新建知识库' })
      await dialog.waitFor({ timeout: 20000 })
      const error = dialog.locator('.login-error')
      const createBtn = dialog.locator('.modal-foot').getByRole('button', { name: '创建', exact: true })

      await createBtn.click()
      await error.filter({ hasText: '请填写知识库名称' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.createKbRequests.length, 0, '校验失败不应发出创建请求')

      await dialog.getByPlaceholder('例如：员工手册').fill('员工手册')
      await assertErrorClearsImmediately(error, '输入名称后')
      assert.equal(mock.state.createKbRequests.length, 0, '仅输入变化不应自动提交')

      await createBtn.click()
      await waitFor(() => mock.state.createKbRequests.length === 1, '发出 POST /api/kbs')
      assert.equal(mock.state.createKbRequests[0].name, '员工手册')
      await page.getByText('知识库「员工手册」已创建').waitFor({ timeout: 15000 })
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '创建成功后弹窗关闭')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R7-3 用户管理「新建用户」错误提示随输入清除', { timeout: 90000 }, async () => {
    const validPw = 'Reset#Pass123'
    const { context, page, mock, pageErrors } = await openPage('#/admin/users', {
      preloadToken: PRELOAD_TOKEN,
    })
    try {
      await page.getByRole('heading', { name: '用户管理' }).waitFor({ timeout: 20000 })
      await page.getByRole('button', { name: '+ 新建用户' }).click()
      const dialog = page.getByRole('dialog', { name: '新建用户' })
      await dialog.waitFor({ timeout: 20000 })
      const error = dialog.locator('.login-error')
      const createBtn = dialog.locator('.modal-foot').getByRole('button', { name: '创建用户' })
      const pwd = dialog.locator('input[type="password"]')

      await dialog.getByPlaceholder('例如：zhangsan').fill('zhangsan')
      await pwd.fill('Short1')
      await createBtn.click()
      await error.filter({ hasText: '初始密码至少 10 位' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.createUserRequests.length, 0, '校验失败不应发出创建用户请求')

      await pwd.fill(validPw)
      await assertErrorClearsImmediately(error, '修改初始密码后')
      assert.equal(mock.state.createUserRequests.length, 0, '仅输入变化不应自动提交')

      await createBtn.click()
      await waitFor(() => mock.state.createUserRequests.length === 1, '发出 POST /api/users')
      assert.equal(mock.state.createUserRequests[0].username, 'zhangsan')
      assert.equal(mock.state.createUserRequests[0].password, validPw)
      await page.getByText('用户已创建，首次登录需修改密码').waitFor({ timeout: 15000 })
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '创建成功后弹窗关闭')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R7-4 用户管理「重置密码」错误提示随输入清除', { timeout: 90000 }, async () => {
    const validPw = 'Reset#Pass123'
    const { context, page, mock, pageErrors } = await openPage('#/admin/users', {
      preloadToken: PRELOAD_TOKEN,
      users: [
        makeUser(),
        makeUser({
          id: 2, username: 'zhangsan', display_name: '张三', role: 'employee', role_label: '普通员工',
          must_change_password: true,
        }),
      ],
    })
    try {
      await page.getByRole('heading', { name: '用户管理' }).waitFor({ timeout: 20000 })
      const row = page.locator('tr', { hasText: 'zhangsan' })
      await row.waitFor({ timeout: 20000 })
      await row.getByRole('button', { name: '重置密码' }).click()
      const dialog = page.getByRole('dialog', { name: '重置密码 · zhangsan' })
      await dialog.waitFor({ timeout: 20000 })
      const error = dialog.locator('.login-error')
      const pwd = dialog.locator('input[type="password"]')
      const resetBtn = dialog.locator('.modal-foot').getByRole('button', { name: '重置', exact: true })

      await pwd.fill('Short')
      await resetBtn.click()
      await error.filter({ hasText: '新密码至少 10 位' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.resetPasswordRequests.length, 0, '校验失败不应发出重置密码请求')

      await pwd.fill(validPw)
      await assertErrorClearsImmediately(error, '修改新密码后')
      assert.equal(mock.state.resetPasswordRequests.length, 0, '仅输入变化不应自动提交')

      await resetBtn.click()
      await waitFor(() => mock.state.resetPasswordRequests.length === 1, '发出重置密码请求')
      assert.equal(mock.state.resetPasswordRequests[0].id, 2)
      assert.equal(mock.state.resetPasswordRequests[0].body.new_password, validPw)
      await page.getByText('密码已重置，该用户下次登录需修改密码').waitFor({ timeout: 15000 })
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '重置成功后弹窗关闭')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R7-5 登录页与强制改密弹窗错误提示随输入清除', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openPage('#/login', { storageToken: null })
    try {
      const form = loginForm(page)
      await form.username.waitFor({ timeout: 20000 })

      // ① 空提交 → 输入用户名后错误提示立即消失
      await form.submit.click()
      await form.error.filter({ hasText: '请输入用户名和密码' }).waitFor({ timeout: 10000 })
      await form.username.fill(USERNAME)
      await assertErrorClearsImmediately(form.error, '修改用户名后')
      assert.equal(mock.state.loginAttempts.length, 0, '仅输入变化不应自动提交')

      // ① 凭据错误（后端 401）→ 修改密码输入后错误提示立即消失
      await form.password.fill('Wrong#Passw0rd1')
      await form.submit.click()
      await form.error.filter({ hasText: '用户名或密码不正确' }).waitFor({ timeout: 10000 })
      assert.equal(mock.state.loginAttempts.length, 1)
      await form.password.fill(OLD_PW)
      await assertErrorClearsImmediately(form.error, '修改密码后')
      assert.equal(mock.state.loginAttempts.length, 1, '仅输入变化不应再次提交')

      // ② 以待改密账号登录 → 强制改密弹窗
      await form.submit.click()
      const modal = await fillForcedChange(page, { oldPwd: OLD_PW, newPwd: 'short', confirmPwd: 'short' })
      await modal.submit.click()
      await modal.error.filter({ hasText: '新密码至少 10 位' }).waitFor({ timeout: 10000 })

      // 修改新密码输入 → 错误提示立即消失
      await modal.newPwd.fill(NEW_PW)
      await assertErrorClearsImmediately(modal.error, '修改强制改密弹窗的新密码后')

      // 修正后提交成功并按 R6 进入系统
      await modal.confirmPwd.fill(NEW_PW)
      await modal.submit.click()
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      assert.equal(await hashOf(page), '#/')
      await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '改密弹窗关闭')
      assert.equal(await storedToken(page), TOKEN_B)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
