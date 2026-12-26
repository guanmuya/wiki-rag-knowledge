/**
 * R8-4：极短文档失败原因的前端展示（只出现友好文案，不出现 RuntimeError: / 解析后没有可索引的文本）。
 *
 * mock 返回 R8-1 形态的知识库（status_detail 含「部分文档处理失败…最近错误：文档内容过短，无法生成有效分块」）、
 * 文档列表（失败版本 status_detail 为友好文案）与任务列表（失败任务 error 与「上次失败」last_error 为友好文案），
 * 分别在真实 Chromium 中打开首页、知识库设置页签、文档页签、任务中心，断言所有展示位只出现友好文案，
 * 且页面 DOM 中不出现 `RuntimeError` 与 `解析后没有可索引的文本`。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.FRIENDLY_E2E_PORT || 15180)
const BASE = `http://127.0.0.1:${PORT}`
const NOW = '2026-01-01T00:00:00Z'
const TOKEN = 'friendly-errors-test-token'

const FRIENDLY = '文档内容过短，无法生成有效分块'
const LEGACY_PREFIX = 'RuntimeError:'
const LEGACY_TEXT = '解析后没有可索引的文本'
const KB_PARTIAL_DETAIL = `部分文档处理失败，仍有 12 个索引单元可用；最近错误：${FRIENDLY}`

const USER = {
  id: 1, username: 'admin', display_name: '系统管理员', role: 'admin', role_label: '管理员',
  status: 'active', status_label: '正常', is_active: true, must_change_password: false,
  grants: [], last_login_at: null, created_at: NOW,
}

const KB = {
  id: 1, name: '制度库', description: '制度文件', mode: 'basic', mode_label: '基础分块',
  my_level: 'manage', document_count: 2, chunk_count: 12, status: 'partial', status_label: '部分可用',
  status_detail: KB_PARTIAL_DETAIL, embed_signature: 'local-hash-embedding:256', embed_dim: 256,
  wiki_ready: false, created_at: NOW, updated_at: NOW, wiki_ready_at: null,
  stats: { doc_count: 2, chunk_count: 12, wiki_page_count: 0 }, index: { pending_tasks: 0 },
}

function makeVersion(id, versionNo, status, statusDetail) {
  return {
    id, version_no: versionNo, status,
    status_label: status === 'success' ? '成功' : '失败',
    status_detail: statusDetail, chunk_count: status === 'success' ? 12 : 0, text_chars: 320,
    created_at: NOW,
  }
}

const DOC_OK = {
  id: 1, kb_id: 1, filename: '报销制度.md', suffix: '.md', size_bytes: 1024, mime: 'text/markdown',
  status: 'success', status_label: '成功', status_detail: '', created_at: NOW,
  current_version: makeVersion(11, 1, 'success', ''), latest_version: makeVersion(11, 1, 'success', ''),
}

const DOC_FAILED = {
  id: 2, kb_id: 1, filename: 'upper.MD', suffix: '.MD', size_bytes: 14, mime: 'text/markdown',
  status: 'failed', status_label: '失败', status_detail: FRIENDLY, created_at: NOW,
  current_version: null, latest_version: makeVersion(12, 1, 'failed', FRIENDLY),
}

const FAILED_TASK = {
  id: 501, kind: 'ingest_document', kind_label: '文档入库', status: 'failed', status_label: '失败',
  stage: '失败', progress: 0, kb_id: 1, kb_name: '制度库', doc_id: 2, doc_name: 'upper.MD',
  error: FRIENDLY, attempts: 1, run_token: '', retry_count: 0, last_error: FRIENDLY,
  result: {}, created_at: NOW, started_at: NOW, finished_at: NOW,
}

const QUEUED_TASK = {
  id: 502, kind: 'ingest_document', kind_label: '文档入库', status: 'queued', status_label: '排队中',
  stage: '', progress: 0, kb_id: 1, kb_name: '制度库', doc_id: 3, doc_name: '补充制度.md',
  error: '', attempts: 1, run_token: '', retry_count: 1, last_error: FRIENDLY,
  result: {}, created_at: NOW, started_at: null, finished_at: null,
}

let viteServer
let browser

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
  const json = (route, body, status = 200) => route.fulfill({ status, json: body })
  async function handle(route) {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()

    if (path === '/api/meta') {
      return await json(route, {
        version: '1.0.32-friendly', app_name: '企业知识库', initialized: true,
        needs_setup: false, offline_models: options.offlineModels ?? false,
      })
    }
    if (path === '/api/setup/status') {
      return await json(route, {
        initialized: true, org_name: '测试组织', app_name: '企业知识库', version: '1.0.32-friendly',
      })
    }
    if (path === '/api/setup/org') return await json(route, { org_name: '测试组织' })
    if (path === '/api/auth/me') {
      return await json(route, { user: USER, permissions: { is_admin: true, kb_grants: [] } })
    }
    if (path === '/api/chat/models') return await json(route, { items: [], default_id: null })
    if (path === '/api/chat/suggestions') return await json(route, { items: [], total: 0 })
    if (path === '/api/conversations') return await json(route, { items: [], total: 0 })
    if (path === '/api/kbs' && method === 'GET') return await json(route, { items: [KB], total: 1 })
    if (path === '/api/kbs/1' && method === 'GET') return await json(route, KB)
    if (path === '/api/kbs/1/documents' && method === 'GET') {
      return await json(route, { items: [DOC_OK, DOC_FAILED], total: 2 })
    }
    if (path === '/api/tasks' && method === 'GET') {
      return await json(route, { items: [FAILED_TASK, QUEUED_TASK], total: 2 })
    }
    return await json(route, {})
  }
  return { handle }
}

async function openPage(hash, options = {}) {
  const mock = createMock(options)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  await context.addInitScript((token) => {
    localStorage.setItem('wrk_token', token)
  }, TOKEN)
  await context.route('**/api/**', (route) => mock.handle(route))
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded' })
  return { context, page, pageErrors }
}

async function assertNoLegacyStrings(page, where) {
  const dom = await page.evaluate(() => ({
    text: document.body.innerText,
    html: document.documentElement.outerHTML,
  }))
  assert.ok(!dom.text.includes(LEGACY_PREFIX), `${where}可见文本不应出现 ${LEGACY_PREFIX}`)
  assert.ok(!dom.text.includes(LEGACY_TEXT), `${where}可见文本不应出现「${LEGACY_TEXT}」`)
  assert.ok(!dom.html.includes(LEGACY_PREFIX), `${where} DOM 不应出现 ${LEGACY_PREFIX}`)
  assert.ok(!dom.html.includes(LEGACY_TEXT), `${where} DOM 不应出现「${LEGACY_TEXT}」`)
}

describe('极短文档失败原因的前端展示（R8-4）', () => {
  before(async () => {
    viteServer = await createServer({
      root: ROOT,
      configFile: resolve(ROOT, 'vite.config.ts'),
      base: '/',
      logLevel: 'error',
      cacheDir: resolve(ROOT, 'node_modules/.vite-friendly-errors'),
      server: { host: '127.0.0.1', port: PORT, strictPort: true },
    })
    await viteServer.listen()
    browser = await chromium.launch({ headless: true })
  })

  after(async () => {
    await browser?.close()
    await viteServer?.close()
  })

  test('R8-4 首页小卡 title 显示友好文案，不出现 RuntimeError', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openPage('#/')
    try {
      const tile = page.locator('.kb-card.kb-tile').first()
      await tile.waitFor({ timeout: 20000 })
      await waitFor(async () => (await tile.getAttribute('title')) !== null, '知识库小卡渲染完成')
      const title = await tile.getAttribute('title')
      assert.ok(title.includes(FRIENDLY), `首页小卡 title 应含友好文案，实际「${title}」`)
      assert.ok(title.includes('部分文档处理失败'), `首页小卡 title 应保留部分失败说明，实际「${title}」`)
      const tileText = (await tile.textContent()) ?? ''
      assert.ok(tileText.includes('部分可用'), `小卡应显示「部分可用」状态：${tileText}`)
      assert.ok(!tileText.includes(LEGACY_PREFIX) && !tileText.includes(LEGACY_TEXT), '小卡文本不应出现遗留错误串')
      await assertNoLegacyStrings(page, '首页')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R8-4 知识库设置页签库状态说明显示友好文案', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openPage('#/kbs/1?tab=settings')
    try {
      await page.getByRole('heading', { name: '制度库' }).waitFor({ timeout: 20000 })
      const detail = page.locator('dd').filter({ hasText: FRIENDLY }).first()
      await detail.waitFor({ timeout: 20000 })
      const text = (await detail.textContent()) ?? ''
      assert.ok(text.includes('部分可用'), `库状态 dd 应包含状态徽标：${text}`)
      assert.ok(text.includes('部分文档处理失败'), `库状态说明应保留部分失败说明：${text}`)
      assert.ok(text.includes(`最近错误：${FRIENDLY}`), `库状态说明应含友好原因：${text}`)
      await assertNoLegacyStrings(page, '知识库设置页签')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R8-4 文档页签的状态详情与任务列表显示友好文案', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openPage('#/kbs/1')
    try {
      await page.getByRole('heading', { name: '制度库' }).waitFor({ timeout: 20000 })
      const docRow = page.locator('tr', { hasText: 'upper.MD' })
      await docRow.waitFor({ timeout: 20000 })
      const rowText = (await docRow.textContent()) ?? ''
      assert.ok(rowText.includes(FRIENDLY), `失败文档行应显示友好原因，实际「${rowText}」`)
      const detailEl = docRow.locator('.tiny.muted.truncate').first()
      assert.equal((await detailEl.getAttribute('title')) || '', FRIENDLY, '文档状态详情 title 应为友好文案')
      assert.equal(((await detailEl.textContent()) ?? '').trim(), FRIENDLY, '文档状态详情文本应为友好文案')

      // 任务列表：失败任务 error 与排队任务的「上次失败」都显示友好文案
      const taskError = page.locator('.task-error').filter({ hasText: FRIENDLY }).first()
      await taskError.waitFor({ timeout: 20000 })
      assert.equal(((await taskError.textContent()) ?? '').trim(), FRIENDLY, '任务错误文本应为友好文案')
      await waitFor(async () => {
        const text = await page.locator('.task-list').textContent()
        return (text ?? '').includes(`上次失败：${FRIENDLY}`)
      }, '任务列表的「上次失败」显示友好文案')

      // 正常文档仍正常显示
      const okRow = page.locator('tr', { hasText: '报销制度.md' })
      await okRow.waitFor({ timeout: 10000 })
      assert.ok(!((await okRow.textContent()) ?? '').includes(FRIENDLY), '正常文档行不应显示失败原因')

      await assertNoLegacyStrings(page, '文档页签')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R8-4 任务中心失败任务显示友好文案', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openPage('#/tasks')
    try {
      await page.getByRole('heading', { name: '任务中心' }).waitFor({ timeout: 20000 })
      const taskError = page.locator('.task-error').filter({ hasText: FRIENDLY }).first()
      await taskError.waitFor({ timeout: 20000 })
      assert.equal(((await taskError.textContent()) ?? '').trim(), FRIENDLY, '任务中心错误文本应为友好文案')
      const listText = (await page.locator('.task-list').textContent()) ?? ''
      assert.ok(listText.includes('文档入库'), '应显示任务类型')
      assert.ok(listText.includes('upper.MD'), '应显示关联文档')
      assert.ok(listText.includes(`上次失败：${FRIENDLY}`), '排队任务应显示友好文案的上次失败')
      await assertNoLegacyStrings(page, '任务中心')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
