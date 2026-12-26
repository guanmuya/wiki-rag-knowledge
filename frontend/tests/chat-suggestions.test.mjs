/**
 * R1-11 前端渲染可点击建议问题（当次 + 刷新历史）与无建议边界。
 *
 * 真实 Chromium + 真实 Vite，只把 /api/** 换成确定性内存 mock：
 *  - 历史消息（insufficient: true）里的 kind="question" 建议渲染成按钮，文案为 question，
 *    并标注来源知识库 kb_name；kind="resource" 不产生按钮；
 *  - 点击按钮只把 question 填进问答页输入框并聚焦，不自动建会话、不自动发送；
 *  - 刷新后从历史读回仍渲染；suggestions 为空、缺失、或条目缺 question 时不渲染按钮、不报错；
 *  - 流式回答结算后（done 生成的 settled 消息）同样渲染建议按钮。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.CHAT_SUGGEST_E2E_PORT || 15177)
const BASE = `http://127.0.0.1:${PORT}`
const NOW = '2026-01-01T00:00:00Z'
const TOKEN = 'chat-suggest-test-token'
const KB_NAME = '员工手册'

const REFUSAL_LEAD = '现有资料不足以回答这个问题。'
const REFUSAL_CONTENT = [
  REFUSAL_LEAD,
  '',
  '资料里没有提到股票期权行权。',
  '',
  '你可以试试这样问：',
  '1. 住宿标准是怎么规定的？',
  '2. 审批流程的流程是什么？',
].join('\n')
const Q1 = { kb_name: KB_NAME, kind: 'question', title: '住宿标准', question: '住宿标准是怎么规定的？' }
const Q2 = { kb_name: KB_NAME, kind: 'question', title: '审批流程', question: '审批流程的流程是什么？' }
const RESOURCE = { kb_name: KB_NAME, kind: 'resource', title: '住宿标准资料汇编' }

const STREAM_REFUSAL_CONTENT = `${REFUSAL_LEAD}\n\n资料里没有提到报销标准。`
const SQ = { kb_name: KB_NAME, kind: 'question', title: '报销标准', question: '报销标准是怎么规定的？' }
const SRES = { kb_name: KB_NAME, kind: 'resource', title: '报销标准资料汇编' }

const USER = {
  id: 1, username: 'admin', display_name: '系统管理员', role: 'admin',
  is_active: true, must_change_password: false, created_at: NOW,
}
const KB = {
  id: 1, name: KB_NAME, description: '', mode: 'basic', mode_label: '基础分块',
  my_level: 'manage', document_count: 1, chunk_count: 8, status: 'ready', status_label: '可用',
  status_detail: '', embed_signature: 'local-hash-embedding:256', embed_dim: 256,
  wiki_ready: false, created_at: NOW, updated_at: NOW,
  stats: { doc_count: 1, chunk_count: 8, wiki_page_count: 0 },
}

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

function createMock() {
  const state = { createRequests: [], askRequests: [], detailRequests: 0 }
  const baseMessage = (id, role, content, extra = {}) => ({
    id, role, content, status: 'ok', kb_ids: [1], created_at: NOW,
    evidence: [], route: { kb_routes: [] }, latency_ms: 0,
    usage: { calls: 0, latency_ms: 0 }, insufficient: false,
    ...extra,
  })
  const conversations = new Map([
    [1, {
      id: 1, title: '拒答会话', kb_ids: [1], pinned: false, created_at: NOW, updated_at: NOW,
      messages: [
        baseMessage(101, 'user', '公司股票期权怎么行权？'),
        baseMessage(102, 'assistant', REFUSAL_CONTENT, {
          insufficient: true,
          suggestions: [Q1, Q2, RESOURCE],
          refusal_reason: '检索没有命中任何实质相关的证据',
        }),
        baseMessage(103, 'user', '住宿标准是多少？'),
        baseMessage(104, 'assistant', '住宿标准是一线城市 600 元每晚。', { suggestions: [] }),
        baseMessage(105, 'user', '其他城市呢？'),
        // 老消息：没有 suggestions 字段
        baseMessage(106, 'assistant', '其他城市 400 元每晚。'),
        baseMessage(107, 'user', '混合建议？'),
        // 坏数据边界：question 建议缺 question 字段，resource 不是按钮
        baseMessage(108, 'assistant', '现有资料暂时只能确认住宿标准。', {
          suggestions: [
            { kb_name: KB_NAME, kind: 'question', title: '缺问题' },
            { kb_name: KB_NAME, kind: 'resource', title: '审批流程资料汇编' },
          ],
        }),
      ],
    }],
    [2, {
      id: 2, title: '流式拒答会话', kb_ids: [1], pinned: false, created_at: NOW, updated_at: NOW,
      messages: [],
    }],
  ])
  let nextMessageId = 500

  const json = (route, body, status = 200) => route.fulfill({ status, json: body })

  async function handle(route) {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()

    if (path === '/api/meta') {
      return await json(route, {
        version: '1.0.32-r1-11', app_name: '企业知识库', initialized: true,
        needs_setup: false, offline_models: true,
      })
    }
    if (path === '/api/auth/me') {
      return await json(route, { user: USER, permissions: { is_admin: true, kb_grants: [] } })
    }
    if (path === '/api/chat/models') return await json(route, { items: [], default_id: null })
    if (path === '/api/kbs' && method === 'GET') return await json(route, { items: [KB], total: 1 })
    if (path === '/api/tasks') return await json(route, { items: [], total: 0 })

    if (path === '/api/conversations' && method === 'GET') {
      const items = [...conversations.values()].map(({ messages, ...conv }) => ({
        ...conv, message_count: messages.length,
      }))
      return await json(route, { items, total: items.length })
    }
    if (path === '/api/conversations' && method === 'POST') {
      const body = req.postDataJSON()
      state.createRequests.push(clone(body))
      return await json(route, {
        id: 99, title: body.title, kb_ids: body.kb_ids ?? [], message_count: 0,
        pinned: false, created_at: NOW, updated_at: NOW,
      }, 201)
    }

    const streamMatch = path.match(/^\/api\/conversations\/(\d+)\/ask\/stream$/)
    if (streamMatch && method === 'POST') {
      const id = Number(streamMatch[1])
      const body = req.postDataJSON()
      state.askRequests.push({ id, body: clone(body) })
      const answer = baseMessage(++nextMessageId, 'assistant', STREAM_REFUSAL_CONTENT, {
        status: 'ok',
        insufficient: true,
        suggestions: [SQ, SRES],
        refusal_reason: '检索没有命中任何实质相关的证据',
      })
      const done = {
        type: 'done', message: answer, evidence: [], route: { kb_routes: [] },
        usage: { calls: 0, latency_ms: 25 }, insufficient: true,
        citations: { cited: [], invalid: [], citation_ok: true },
        suggestions: [SQ, SRES], refusal_reason: '检索没有命中任何实质相关的证据', denied: [],
      }
      const sse = [
        `data: ${JSON.stringify({ type: 'step', id: 'intent', title: '理解问题', status: 'done', detail: '规范查询' })}`, '',
        `data: ${JSON.stringify({ type: 'answer_replace', content: STREAM_REFUSAL_CONTENT })}`, '',
        `data: ${JSON.stringify(done)}`, '', '',
      ].join('\n')
      return await route.fulfill({
        status: 200, contentType: 'text/event-stream; charset=utf-8', body: sse,
      })
    }

    const detailMatch = path.match(/^\/api\/conversations\/(\d+)$/)
    if (detailMatch && method === 'GET') {
      state.detailRequests += 1
      const conv = conversations.get(Number(detailMatch[1]))
      if (!conv) return await json(route, { detail: '会话不存在' }, 404)
      return await json(route, clone({ ...conv, kb_access: [{ kb_id: 1, kb_name: KB_NAME, accessible: true, level: 'manage' }] }))
    }
    if (detailMatch && method === 'PATCH') {
      const conv = conversations.get(Number(detailMatch[1]))
      return await json(route, conv ? clone({ ...conv, messages: undefined }) : {})
    }

    return await json(route, {})
  }

  return { handle, state }
}

async function openChat(hash = '#/chat/1') {
  const mock = createMock()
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
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded' })
  return { context, page, mock, pageErrors }
}

function suggestionButton(page, question) {
  const escaped = question.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.locator('.chat-thread').getByRole('button', { name: new RegExp(escaped) })
}

/** 按钮自身或紧邻元素（来源标注）文本里应出现对应 kb_name。 */
async function buttonSourceText(button) {
  return await button.evaluate((el) => {
    const own = [el.getAttribute('title') || '', el.getAttribute('aria-label') || '', el.textContent || ''].join(' ')
    const parent = el.parentElement
    const around = [
      parent?.textContent || '',
      parent?.getAttribute('title') || '',
      parent?.getAttribute('aria-label') || '',
      parent?.previousElementSibling?.textContent || '',
      parent?.nextElementSibling?.textContent || '',
    ].join(' ')
    const grand = parent?.parentElement?.textContent || ''
    return `${own} ${around} ${grand}`
  })
}

describe('R1-11 助手消息的可点击建议问题', () => {
  before(async () => {
    viteServer = await createServer({
      root: ROOT,
      configFile: resolve(ROOT, 'vite.config.ts'),
      base: '/',
      logLevel: 'error',
      cacheDir: resolve(ROOT, 'node_modules/.vite-chat-suggestions'),
      server: { host: '127.0.0.1', port: PORT, strictPort: true },
    })
    await viteServer.listen()
    browser = await chromium.launch({ headless: true })
  })

  after(async () => {
    await browser?.close()
    await viteServer?.close()
  })

  test('历史消息渲染可点击建议按钮，点击只填入输入框不自动发送；刷新后仍可用', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openChat('#/chat/1')
    try {
      const thread = page.locator('.chat-thread')
      // 现有行为先渲染出来：会话历史正文与「证据不足」横幅（确保失败只来自缺少建议按钮）
      await thread.getByText('资料里没有提到股票期权行权。').first().waitFor({ timeout: 20000 })
      assert.ok(await page.locator('.insufficient-banner').count() >= 1, '证据不足横幅照常显示')
      // 新行为：建议按钮
      await thread.getByRole('button', { name: /住宿标准是怎么规定的？/ }).waitFor({ timeout: 20000 })
      await thread.getByRole('button', { name: /审批流程的流程是什么？/ }).waitFor({ timeout: 20000 })

      // 两条 question 各渲染 1 个按钮，文案为 question
      const btn1 = suggestionButton(page, Q1.question)
      const btn2 = suggestionButton(page, Q2.question)
      assert.equal(await btn1.count(), 1, '应渲染「住宿标准是怎么规定的？」建议按钮')
      assert.equal(await btn2.count(), 1, '应渲染「审批流程的流程是什么？」建议按钮')
      const label1 = (await btn1.textContent()) ?? ''
      const label2 = (await btn2.textContent()) ?? ''
      assert.ok(label1.includes(Q1.question), `按钮文字应为 question：${label1}`)
      assert.ok(label2.includes(Q2.question), `按钮文字应为 question：${label2}`)

      // 每个按钮的来源标注含对应 kb_name
      assert.ok((await buttonSourceText(btn1)).includes(KB_NAME), '第一条建议应标注来源知识库')
      assert.ok((await buttonSourceText(btn2)).includes(KB_NAME), '第二条建议应标注来源知识库')

      // resource 条目不产生按钮
      assert.equal(
        await page.locator('.chat-thread').getByRole('button', { name: /住宿标准资料汇编/ }).count(),
        0,
        'resource 条目不应渲染为按钮',
      )
      // 缺 question 的条目也不产生按钮
      assert.equal(
        await page.locator('.chat-thread').getByRole('button', { name: /缺问题/ }).count(),
        0,
        '缺 question 的建议条目不渲染按钮',
      )
      // 「证据不足」横幅照常显示
      const banner = page.locator('.insufficient-banner')
      assert.ok(await banner.count() >= 1, '证据不足横幅应显示')
      assert.ok(((await banner.first().textContent()) ?? '').includes('证据不足'), '横幅文案含「证据不足」')

      // 点击第一条按钮：填入输入框 + 聚焦，不自动发送
      await btn1.click()
      const composer = page.getByRole('textbox', { name: '提问输入框' })
      assert.equal(await composer.inputValue(), Q1.question, '点击后输入框值变为该 question')
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''),
        '提问输入框',
        '点击后焦点移到输入框',
      )
      await page.waitForTimeout(600)
      assert.equal(mock.state.createRequests.length, 0, '点击建议不应发出创建会话请求')
      assert.equal(mock.state.askRequests.length, 0, '点击建议不应发出 /ask/stream 请求')

      // 已有输入会被替换
      await composer.fill('用户自己写的草稿')
      await btn2.click()
      assert.equal(await composer.inputValue(), Q2.question, '点击另一条建议应替换已有输入')
      await page.waitForTimeout(400)
      assert.equal(mock.state.createRequests.length, 0, '替换输入同样不自动发送')
      assert.equal(mock.state.askRequests.length, 0, '替换输入同样不自动发送')

      // 刷新页面（历史消息再次从接口读回）：按钮仍在且可点击
      await page.reload({ waitUntil: 'domcontentloaded' })
      await thread.getByRole('button', { name: /住宿标准是怎么规定的？/ }).waitFor({ timeout: 20000 })
      const btnAfterReload = suggestionButton(page, Q1.question)
      assert.equal(await btnAfterReload.count(), 1, '刷新后历史建议按钮仍存在')
      await btnAfterReload.click()
      const composerAfter = page.getByRole('textbox', { name: '提问输入框' })
      assert.equal(await composerAfter.inputValue(), Q1.question, '刷新后点击按钮仍能填入输入框')
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''),
        '提问输入框',
        '刷新后点击按钮仍会聚焦输入框',
      )
      await page.waitForTimeout(500)
      assert.equal(mock.state.createRequests.length, 0, '刷新后点击仍不自动发送')
      assert.equal(mock.state.askRequests.length, 0, '刷新后点击仍不自动发送')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('流式回答结算后（done 生成的消息）同样渲染可点击建议按钮', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openChat('#/chat/2')
    try {
      const composer = page.getByRole('textbox', { name: '提问输入框' })
      await waitFor(() => composer.isEnabled(), '问答页输入框可用', 20000)
      await composer.fill('公司股票期权怎么行权？')
      await composer.press('Enter')
      await waitFor(() => mock.state.askRequests.length === 1, '/ask/stream 请求已发出')
      assert.equal(mock.state.askRequests[0].id, 2)
      assert.equal(mock.state.askRequests[0].body.question, '公司股票期权怎么行权？')
      assert.equal(mock.state.createRequests.length, 0, '在已有会话中提问不应创建新会话')

      const thread = page.locator('.chat-thread')
      // 现有行为先渲染出来：流式结算后的拒答正文（确保失败只来自缺少建议按钮）
      await thread.getByText('资料里没有提到报销标准。').first().waitFor({ timeout: 20000 })
      // 新行为：建议按钮
      await thread.getByRole('button', { name: /报销标准是怎么规定的？/ }).waitFor({ timeout: 20000 })
      const streamBtn = suggestionButton(page, SQ.question)
      assert.equal(await streamBtn.count(), 1, '流式拒答结算后应渲染建议按钮')
      assert.ok((await buttonSourceText(streamBtn)).includes(KB_NAME), '流式建议按钮应标注来源知识库')
      assert.equal(
        await page.locator('.chat-thread').getByRole('button', { name: /报销标准资料汇编/ }).count(),
        0,
        '流式拒答的 resource 条目不产生按钮',
      )
      assert.ok(await page.locator('.insufficient-banner').count() >= 1, '流式拒答后证据不足横幅应显示')

      await streamBtn.click()
      const composerAfter = page.getByRole('textbox', { name: '提问输入框' })
      assert.equal(await composerAfter.inputValue(), SQ.question, '点击流式回答的建议按钮填入输入框')
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''),
        '提问输入框',
        '点击流式建议按钮聚焦输入框',
      )
      await page.waitForTimeout(500)
      assert.equal(mock.state.askRequests.length, 1, '点击建议按钮不应自动发起新的流式提问')
      assert.equal(mock.state.createRequests.length, 0, '点击建议按钮不应创建新会话')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
