/**
 * 方向 C · 对话优先首页（/）的端到端回归测试。
 *
 * 与 tests/e2e.test.mjs 分开：那个文件的 5 条用例是发布口径里的「E2E 5/5」，
 * 这里专门守新首页的三件事：
 *  1. 一步式提问：首页填问题 → POST 建会话 → 跳 /chat/:id → 自动流式提问并渲染回答；
 *  2. 空状态与禁用态：没有知识库时，发送键、建议问题、检索范围都给出一致的提示；
 *  3. 错误状态可恢复：知识库列表失败时首屏提问框仍在，点「重试」恢复知识库卡片与检索范围。
 *
 * 真实 Chromium + 真实 Vite + 内存 mock 后端，离线、确定性、无外部依赖。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// 与 e2e（15173）、usage（15174）、theme（15175）分开：node --test 并行跑各测试文件。
const PORT = Number(process.env.HOME_E2E_PORT || 15176)
const BASE = `http://127.0.0.1:${PORT}`
const NOW = '2026-01-01T00:00:00Z'
// 只进 mock 后端的假令牌，没有任何真实凭据。
const TOKEN = '{{SECRET_h0m3t0k3n}}'
const ANSWER = '每晚住宿标准 600 元。'
const QUESTION = '住宿标准是多少？'

let viteServer
let browser

const clone = (value) => JSON.parse(JSON.stringify(value))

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

const USER = {
  id: 1, username: 'admin', display_name: '系统管理员', role: 'admin',
  is_active: true, must_change_password: false, created_at: NOW,
}

function createMock(options = {}) {
  const kbs = options.empty
    ? []
    : [{
        id: 1, name: '员工手册', description: '公司制度与假期规定', mode: 'basic', mode_label: '基础分块',
        my_level: 'manage', document_count: 1, chunk_count: 8, status: 'ready', status_label: '可用',
        status_detail: '', embed_signature: 'local-hash-embedding:256', embed_dim: 256,
        wiki_ready: false, created_at: NOW, updated_at: NOW,
        stats: { doc_count: 1, chunk_count: 8, wiki_page_count: 0 },
      }]
  const conversations = new Map()
  const state = { createRequests: [], askRequests: [], failKbs: Boolean(options.failKbs) }
  let nextConversationId = 10
  let nextMessageId = 100

  const message = (id, role, content) => ({
    id, role, content, status: 'ok', kb_ids: [1], created_at: NOW,
    evidence: [], route: { kb_routes: [] }, latency_ms: 0,
    usage: { calls: 0, latency_ms: 0 }, insufficient: false,
  })
  const json = (route, body, status = 200) => route.fulfill({ status, json: body })

  async function handle(route) {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()

    if (path === '/api/meta') {
      return await json(route, {
        version: '1.0.31-e2e', app_name: '企业知识库', initialized: true,
        needs_setup: false, offline_models: true,
        capabilities: { llm_configured: false, embedding_configured: false, worker_enabled: true, agent_enabled: true },
      })
    }
    if (path === '/api/setup/org') return await json(route, { org_name: '测试组织' })
    if (path === '/api/auth/me') {
      return await json(route, { user: USER, permissions: { is_admin: true, kb_grants: [] } })
    }
    if (path === '/api/chat/models') return await json(route, { items: [], default_id: null })
    if (path === '/api/tasks') return await json(route, { items: [], total: 0 })

    if (path === '/api/kbs' && method === 'GET') {
      if (state.failKbs) return await json(route, { detail: '数据库暂时不可用' }, 500)
      return await json(route, { items: kbs, total: kbs.length })
    }
    if (path === '/api/kbs/1') return await json(route, kbs[0] ?? {})

    if (path === '/api/conversations' && method === 'GET') {
      return await json(route, {
        items: [...conversations.values()].map(({ messages, ...conv }) => ({
          ...conv, message_count: messages.length,
        })),
        total: conversations.size,
      })
    }
    if (path === '/api/conversations' && method === 'POST') {
      const body = req.postDataJSON()
      state.createRequests.push(clone(body))
      const id = nextConversationId++
      const created = {
        id, title: body.title, kb_ids: body.kb_ids ?? [], messages: [],
        message_count: 0, pinned: false, created_at: NOW, updated_at: NOW,
      }
      conversations.set(id, created)
      return await json(route, created, 201)
    }

    const streamMatch = path.match(/^\/api\/conversations\/(\d+)\/ask\/stream$/)
    if (streamMatch && method === 'POST') {
      const id = Number(streamMatch[1])
      const body = req.postDataJSON()
      state.askRequests.push({ id, body: clone(body), authorization: req.headers().authorization ?? '' })
      const question = message(++nextMessageId, 'user', body.question)
      const answer = message(++nextMessageId, 'assistant', ANSWER)
      const conv = conversations.get(id)
      if (conv) {
        conv.messages.push(question, answer)
        conv.message_count = conv.messages.length
      }
      const done = {
        type: 'done', message: answer, evidence: [], route: { kb_routes: [] },
        usage: { calls: 0, latency_ms: 42 }, insufficient: false,
        suggestions: [], refusal_reason: '', denied: [],
      }
      const sse = [
        `data: ${JSON.stringify({ type: 'answer', delta: ANSWER })}`, '',
        `data: ${JSON.stringify(done)}`, '', '',
      ].join('\n')
      return await route.fulfill({
        status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse,
      })
    }

    const detailMatch = path.match(/^\/api\/conversations\/(\d+)$/)
    if (detailMatch) {
      const conv = conversations.get(Number(detailMatch[1]))
      if (!conv) return await json(route, { detail: '会话不存在' }, 404)
      return await json(route, clone(conv))
    }

    return await json(route, {})
  }

  return { handle, state }
}

async function openHome(options = {}) {
  const mock = createMock(options)
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: 'zh-CN',
  })
  await context.addInitScript((token) => {
    localStorage.setItem('wrk_token', token)
  }, TOKEN)
  await context.route('**/api/**', (route) => mock.handle(route))
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' })
  return { context, page, mock, pageErrors }
}

describe('对话优先首页（方向 C）', () => {
  before(async () => {
    viteServer = await createServer({
      root: ROOT,
      configFile: resolve(ROOT, 'vite.config.ts'),
      base: '/',
      logLevel: 'error',
      cacheDir: resolve(ROOT, 'node_modules/.vite-home'),
      server: { host: '127.0.0.1', port: PORT, strictPort: true },
    })
    await viteServer.listen()
    browser = await chromium.launch({ headless: true })
  })

  after(async () => {
    await browser?.close()
    await viteServer?.close()
  })

  test('一步式提问：首页建会话并自动发送，回答渲染在问答页', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openHome()
    try {
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      const composer = page.getByRole('textbox', { name: '提问输入框' })
      await waitFor(() => composer.isEnabled(), '首页提问框可用', 20000)

      // 知识库小卡、检索范围、建议问题都在首屏
      await page.locator('.kb-tile', { hasText: '员工手册' }).waitFor({ timeout: 20000 })
      const scope = page.locator('.c-scope', { hasText: '员工手册' })
      assert.equal(await scope.getAttribute('aria-pressed'), 'true', '检索范围默认包含全部知识库')
      assert.ok((await page.locator('.c-suggest-chip').count()) >= 3, '首屏应给出建议问题')

      await composer.fill(QUESTION)
      const send = page.getByRole('button', { name: '发送提问' })
      await waitFor(() => send.isEnabled(), '填了问题之后发送键可用')
      await composer.press('Enter')

      await waitFor(
        async () => new URL(page.url()).hash === '#/chat/10',
        '首页建会话后跳到 /chat/:id',
      )
      await waitFor(() => mock.state.createRequests.length === 1, '建会话请求已发出')
      assert.equal(mock.state.createRequests[0].title, QUESTION)
      assert.deepEqual(mock.state.createRequests[0].kb_ids, [1])

      await waitFor(() => mock.state.askRequests.length === 1, '自动流式提问已发出')
      const ask = mock.state.askRequests[0]
      assert.equal(ask.id, 10)
      assert.equal(ask.body.question, QUESTION)
      assert.deepEqual(ask.body.kb_ids, [1])
      assert.equal(ask.authorization, `Bearer ${TOKEN}`)

      await waitFor(
        () => page.locator('.chat-thread').getByText(ANSWER, { exact: true }).count().then((n) => n > 0),
        '回答渲染在问答页会话区',
      )
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('空状态与禁用态：没有知识库时发送键、建议问题与检索范围保持一致', { timeout: 60000 }, async () => {
    const { context, page, pageErrors } = await openHome({ empty: true })
    try {
      await page.getByText('还没有可用的知识库').first().waitFor({ timeout: 20000 })
      const composer = page.getByRole('textbox', { name: '提问输入框' })
      await composer.fill('还有一个问题')
      assert.equal(await page.getByRole('button', { name: '发送提问' }).isDisabled(), true, '无知识库时发送键禁用')
      assert.equal(await page.locator('.c-suggest-chip').first().isDisabled(), true, '无知识库时建议问题禁用')
      assert.equal(await page.locator('.c-scope').count(), 0, '没有知识库时检索范围不渲染药丸')
      assert.ok(await page.getByText('暂无知识库').count() > 0)
      assert.ok(await page.getByText('还没有对话，在上方提出第一个问题吧。').count() > 0)

      // 头像菜单收纳管理入口：管理员五项都在菜单里
      await page.getByRole('button', { name: /账户菜单/ }).click()
      const menu = page.getByRole('menu', { name: '账户与系统' })
      await menu.waitFor({ timeout: 5000 })
      for (const label of ['检索调试', '模型设置', '用量概览', '用户管理', '关于', '退出登录']) {
        assert.ok(await menu.getByText(label, { exact: true }).count() > 0, `头像菜单缺「${label}」`)
      }
      await page.keyboard.press('Escape')
      assert.equal(await menu.count(), 0, 'Esc 收起头像菜单')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('错误状态：知识库列表失败时首页仍可用，点重试恢复', { timeout: 60000 }, async () => {
    const { context, page, mock, pageErrors } = await openHome({ failKbs: true })
    try {
      await page.getByText('知识库列表加载失败').first().waitFor({ timeout: 20000 })
      assert.ok(await page.getByRole('textbox', { name: '提问输入框' }).isVisible(), '知识库失败不应挡住提问框')
      assert.ok(await page.getByText('重新加载').count() > 0, '检索范围里应有重新加载入口')

      // 数据源恢复后点重试：卡片与检索范围都回来
      mock.state.failKbs = false
      await page.locator('.c-inline-state').getByRole('button', { name: '重试' }).click()
      await page.locator('.kb-tile', { hasText: '员工手册' }).waitFor({ timeout: 20000 })
      await page.locator('.c-scope', { hasText: '员工手册' }).waitFor({ timeout: 20000 })
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
