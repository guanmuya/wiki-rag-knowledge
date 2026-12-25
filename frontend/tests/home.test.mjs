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
  const state = {
    createRequests: [], askRequests: [], createKbRequests: [],
    failKbs: Boolean(options.failKbs), failDetail: Boolean(options.failDetail),
    detailRequests: 0, detailResponses: 0, detailDelayMs: 0,
    listDelayMs: 0, meDelayMs: 0,
  }
  let nextConversationId = 10
  let nextMessageId = 100
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
      if (state.meDelayMs > 0) await sleep(state.meDelayMs)
      return await json(route, { user: USER, permissions: { is_admin: true, kb_grants: [] } })
    }
    if (path === '/api/chat/models') return await json(route, { items: [], default_id: null })
    if (path === '/api/tasks') return await json(route, { items: [], total: 0 })

    if (path === '/api/kbs' && method === 'GET') {
      if (state.listDelayMs > 0) await sleep(state.listDelayMs)
      if (state.failKbs) return await json(route, { detail: '数据库暂时不可用' }, 500)
      return await json(route, { items: kbs, total: kbs.length })
    }
    if (path === '/api/kbs' && method === 'POST') {
      const body = req.postDataJSON()
      state.createKbRequests.push(clone(body))
      const created = {
        ...(kbs[0] ?? {}),
        id: 77, name: body.name, description: body.description || '',
        mode: body.mode || 'basic', mode_label: body.mode === 'wiki' ? 'Wiki 增强' : '基础分块',
        status: 'ready', status_label: '可用', stats: { doc_count: 0, chunk_count: 0, wiki_page_count: 0 },
      }
      kbs.push(created)
      return await json(route, created, 201)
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
      state.detailRequests += 1
      if (state.detailDelayMs > 0) await sleep(state.detailDelayMs)
      state.detailResponses += 1
      if (state.failDetail) return await json(route, { detail: '会话读取失败（测试）' }, 500)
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
      // 小卡是语义链接：读屏能读出名称、状态与规模；不再用 role=button 把整卡包起来
      assert.equal(await page.locator('.kb-tile[role="button"]').count(), 0, '小卡不应再声明 role=button')
      assert.equal(
        await page.locator('.kb-tile').getByRole('link', { name: /员工手册.*可用.*1 文档.*8 分块/ }).count(),
        1,
        '小卡主入口应是带完整描述名的链接',
      )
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

      // 头像菜单收纳管理入口：管理员五项都在菜单里，且遵循 ARIA 菜单键盘模型
      const menuButton = page.getByRole('button', { name: /账户菜单/ })
      await menuButton.click()
      const menu = page.getByRole('menu', { name: '账户与系统' })
      await menu.waitFor({ timeout: 5000 })
      for (const label of ['检索调试', '模型设置', '用量概览', '用户管理', '关于', '退出登录']) {
        assert.ok(await menu.getByText(label, { exact: true }).count() > 0, `头像菜单缺「${label}」`)
      }
      const activeItem = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
      assert.equal(await activeItem(), '检索调试', '打开菜单后焦点落在第一项')
      await page.keyboard.press('ArrowDown')
      assert.equal(await activeItem(), '模型设置', '↓ 移到下一项')
      await page.keyboard.press('End')
      assert.equal(await activeItem(), '退出登录', 'End 移到末项')
      await page.keyboard.press('ArrowDown')
      assert.equal(await activeItem(), '检索调试', '↓ 在末项时循环回第一项')
      await page.keyboard.press('ArrowUp')
      assert.equal(await activeItem(), '退出登录', '↑ 在第一项时循环到末项')
      await page.keyboard.press('Home')
      assert.equal(await activeItem(), '检索调试', 'Home 回到第一项')
      await page.keyboard.press('Escape')
      assert.equal(await menu.count(), 0, 'Esc 收起头像菜单')
      assert.match(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''),
        /账户菜单/,
        'Esc 后焦点回到触发按钮',
      )

      // ↑ 在触发按钮上直接打开菜单并聚焦末项；Tab 收起菜单并把焦点交给主内容
      await page.keyboard.press('ArrowUp')
      await menu.waitFor({ timeout: 5000 })
      assert.equal(await activeItem(), '退出登录', '↑ 打开菜单时焦点落在末项')
      await page.keyboard.press('Tab')
      assert.equal(await menu.count(), 0, 'Tab 收起头像菜单')
      const afterTab = await page.evaluate(() => ({
        tag: document.activeElement?.tagName ?? '',
        inPopover: Boolean(document.activeElement?.closest('.c-user-pop')),
        isTrigger: document.activeElement?.getAttribute('aria-label') === '账户菜单：系统管理员',
      }))
      assert.equal(afterTab.inPopover, false, 'Tab 后焦点已离开菜单')
      assert.notEqual(afterTab.tag, 'BODY', 'Tab 后焦点落在页面主内容上，而不是丢回 body')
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

  test('一步式提问交接单只在本次导航内有效：详情失败或中途离开都不会补发旧问题', { timeout: 90000 }, async () => {
    // A. 会话详情加载失败：重试成功后不应补发
    {
      const { context, page, mock, pageErrors } = await openHome({ failDetail: true })
      try {
        const composer = page.getByRole('textbox', { name: '提问输入框' })
        await waitFor(() => composer.isEnabled(), '首页提问框可用', 20000)
        await composer.fill(QUESTION)
        await composer.press('Enter')
        await waitFor(() => new URL(page.url()).hash === '#/chat/10', '跳到新会话')
        await waitFor(() => mock.state.detailRequests >= 1, '会话详情已请求')
        await page.getByText('会话读取失败（测试）').first().waitFor({ timeout: 20000 })
        assert.equal(mock.state.askRequests.length, 0, '详情失败时不应发出提问')

        mock.state.failDetail = false
        await page.getByRole('button', { name: '重试' }).first().click()
        const chatComposer = page.getByRole('textbox', { name: '提问输入框' })
        await waitFor(() => chatComposer.isEnabled(), '重试后会话详情就绪', 20000)
        await page.waitForTimeout(700)
        assert.equal(mock.state.askRequests.length, 0, '重试成功后不应补发旧问题')
        assert.equal(await chatComposer.inputValue(), '', '输入框里不应自动填入旧问题')
        assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
      } finally {
        await context.close()
      }
    }

    // B. 详情还没回来就离开问答页，稍后重新打开同一会话：不应补发
    {
      const { context, page, mock, pageErrors } = await openHome()
      try {
        mock.state.detailDelayMs = 1200
        const composer = page.getByRole('textbox', { name: '提问输入框' })
        await waitFor(() => composer.isEnabled(), '首页提问框可用', 20000)
        await composer.fill(QUESTION)
        await composer.press('Enter')
        await waitFor(() => new URL(page.url()).hash === '#/chat/10', '跳到新会话')
        await waitFor(() => mock.state.detailRequests >= 1, '会话详情请求已发出')

        await page.locator('.c-tabs').getByRole('link', { name: '知识库' }).click()
        await waitFor(() => new URL(page.url()).hash === '#/kbs', '中途离开到知识库页')
        await waitFor(() => mock.state.detailResponses >= 1, '被放弃的详情响应已返回')

        await page.goto(`${BASE}/#/chat/10`, { waitUntil: 'domcontentloaded' })
        const chatComposer = page.getByRole('textbox', { name: '提问输入框' })
        await waitFor(() => chatComposer.isEnabled(), '重新进入后会话详情就绪', 20000)
        await page.waitForTimeout(800)
        assert.equal(mock.state.askRequests.length, 0, '离开后再进入同一会话不应补发旧问题')
        assert.equal(await chatComposer.inputValue(), '', '输入框里不应自动填入旧问题')
        assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
      } finally {
        await context.close()
      }
    }
  })

  test('交接单绑定用户与登录会话、会过期，且同一时刻只保留一张', { timeout: 60000 }, async () => {
    const { context, page, pageErrors } = await openHome()
    try {
      await page.getByRole('heading', { name: '今天想从知识库里查点什么？' }).waitFor({ timeout: 20000 })
      const result = await page.evaluate(async () => {
        const mod = await import('/src/pages/home/pendingAsk.ts')
        const ask = { text: 'Q', kbIds: [1], modelId: null }
        const owner = { userId: 1, session: 'tok-a' }
        const out = {}
        mod.setPendingAsk(5, ask, owner, 1000)
        out.otherUser = mod.takePendingAsk(5, { userId: 2, session: 'tok-a' }, 1500)
        out.afterMismatch = mod.takePendingAsk(5, owner, 1500)
        mod.setPendingAsk(5, ask, owner, 1000)
        out.otherSession = mod.takePendingAsk(5, { userId: 1, session: 'tok-b' }, 1500)
        mod.setPendingAsk(5, ask, owner, 1000)
        out.expired = mod.peekPendingAsk(5, owner, 1000 + 30001)
        out.afterExpired = mod.takePendingAsk(5, owner, 1000 + 30001)
        mod.setPendingAsk(5, ask, owner, 1000)
        mod.setPendingAsk(6, ask, owner, 1000)
        out.onlyLatest = {
          five: mod.peekPendingAsk(5, owner, 1500),
          six: mod.peekPendingAsk(6, owner, 1500),
        }
        mod.setPendingAsk(7, ask, owner, 1000)
        mod.clearPendingAsk(7, { userId: 2, session: 'tok-a' })
        out.keptForOwner = mod.takePendingAsk(7, owner, 1500)
        mod.setPendingAsk(8, ask, { userId: null, session: 'tok-a' }, 1000)
        out.noOwner = mod.peekPendingAsk(8, { userId: null, session: 'tok-a' }, 1500)
        return out
      })
      assert.equal(result.otherUser, null, '其他用户不能认领交接单')
      assert.equal(result.afterMismatch, null, '不匹配的认领会直接清掉交接单，不留给后来的人')
      assert.equal(result.otherSession, null, '重新登录（令牌变化）后不能认领')
      assert.equal(result.expired, null, '超过 TTL 的交接单应过期')
      assert.equal(result.afterExpired, null)
      assert.equal(result.onlyLatest.five, null, '新的提问应取代旧交接单')
      assert.equal(result.onlyLatest.six?.text, 'Q')
      assert.equal(result.keptForOwner?.text, 'Q', '其他用户不能清掉当前用户的交接单')
      assert.equal(result.noOwner, null, '缺少用户身份时不登记交接单')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('新建知识库：创建成功立即关闭弹窗，列表与权限在后台刷新', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openHome()
    try {
      await page.goto(`${BASE}/#/kbs`, { waitUntil: 'domcontentloaded' })
      const createButton = page.getByRole('button', { name: '+ 新建知识库' })
      await createButton.waitFor({ timeout: 20000 })
      // 让创建后的刷新（列表 + 权限）变慢，验证弹窗不再等它们
      mock.state.listDelayMs = 3000
      mock.state.meDelayMs = 3000
      await createButton.click()
      await page.getByPlaceholder('例如：员工手册').fill('慢刷新知识库')
      const started = Date.now()
      await page.getByRole('button', { name: '创建', exact: true }).click()
      await waitFor(
        async () => (await page.getByPlaceholder('例如：员工手册').count()) === 0,
        '创建成功后弹窗立即关闭',
        2500,
      )
      const closeMs = Date.now() - started
      assert.ok(closeMs < 2000, `创建成功应立即关弹窗（实际 ${closeMs}ms，列表/权限刷新仍在后台）`)
      assert.deepEqual(mock.state.createKbRequests.map((r) => r.name), ['慢刷新知识库'])

      // 后台刷新完成后新知识库出现在列表里；小卡主入口是语义链接，删除按钮与链接是兄弟节点
      const tile = page.locator('.kb-tile', { hasText: '慢刷新知识库' })
      await tile.waitFor({ timeout: 15000 })
      assert.equal(await tile.getByRole('link', { name: /慢刷新知识库.*可用/ }).count(), 1, '小卡主入口是带描述名的链接')
      assert.equal(await tile.locator('a[href] button, a[href] [role="button"]').count(), 0, '删除按钮不应嵌在链接里')
      assert.equal(await tile.getByRole('button', { name: '删除' }).count(), 1, '删除按钮是链接的兄弟节点')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
