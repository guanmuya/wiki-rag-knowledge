/**
 * R3 / R4 / R7-6：模型设置弹窗与知识库设置确认框的端到端用例。
 *
 *  - R3-1~3：添加/编辑模型时「供应商」下拉的选中项与选项列表显示供应商名称（不是数字 ID），
 *            提交的 provider_id 是所选供应商的数字 id；
 *  - R4-1~6：确认/保存/取消/Esc 关闭动画期间弹窗保持原标题与正文，不闪现「另一个弹窗」文案；
 *            保存失败保持原弹窗；编辑弹窗标题正常；
 *  - R7-6：供应商/模型弹窗的表单级错误与字段级 JSON 错误随输入修正立即清除（含服务端错误）。
 *
 * 真实 Chromium + 真实 Vite，只把 /api/** 换成确定性内存 mock；关闭过程的弹窗文案用
 * MutationObserver + rAF 采样器逐帧记录，确认没有任何一帧切换成错误的下一个弹窗文案。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.DIALOGS_E2E_PORT || 15178)
const BASE = `http://127.0.0.1:${PORT}`
const NOW = '2026-01-01T00:00:00Z'
const TOKEN = 'dialogs-and-forms-test-token'

const USER = {
  id: 1, username: 'admin', display_name: '系统管理员', role: 'admin',
  is_active: true, must_change_password: false, created_at: NOW,
}

function makeProvider(id, name, extra = {}) {
  return {
    id, name, base_url: `https://provider-${id}.example.test/v1`, api_key_masked: '',
    has_key: false, enabled: true, protocol: 'openai',
    protocol_label: 'OpenAI 兼容（/chat/completions + /embeddings）',
    catalog_status: 'unknown', catalog_error: '', catalog_checked_at: null,
    available_model_count: 0, availability_count: 0, status: 'unknown', source: '',
    last_probe_at: null, created_at: NOW, ...extra,
  }
}

function makeModel(id, providerId, providerName, model, extra = {}) {
  return {
    id, provider_id: providerId, provider_name: providerName, purpose: 'llm',
    purpose_label: '对话模型', model, label: '', params: {}, is_default: false,
    enabled: true, embed_dim: 0, embed_signature: '', last_test_ok: null,
    last_test_at: null, last_test_message: '', availability_status: 'unknown',
    availability_checked_at: null, availability_reason: '', missing_cycles: 0, ...extra,
  }
}

function makeKb(extra = {}) {
  return {
    id: 1, name: '制度库', description: '制度文件', mode: 'wiki', mode_label: 'Wiki 增强',
    my_level: 'manage', document_count: 1, chunk_count: 12, status: 'ready', status_label: '可用',
    status_detail: '', embed_signature: 'local-hash-embedding:256', embed_dim: 256,
    wiki_ready: true, created_at: NOW, updated_at: NOW, wiki_ready_at: NOW,
    stats: { doc_count: 1, chunk_count: 12, wiki_page_count: 3 },
    index: { pending_tasks: 0 },
    ...extra,
  }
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

function createMock(options = {}) {
  const providers = clone(options.providers ?? [])
  const models = clone(options.models ?? [])
  const kb = makeKb(options.kb ?? {})
  let nextProviderId = Math.max(0, ...providers.map((p) => p.id)) + 1
  let nextModelId = Math.max(0, ...models.map((m) => m.id)) + 1
  const state = {
    createProviderRequests: [], updateProviderRequests: [],
    createModelRequests: [], updateModelRequests: [], rebuildRequests: [],
    failCreateProvider: options.failCreateProvider ?? null,
    failCreateModel: options.failCreateModel ?? null,
  }

  const json = (route, body, status = 200) => route.fulfill({ status, json: body })

  async function handle(route) {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const method = req.method()

    if (path === '/api/meta') {
      return await json(route, {
        version: '1.0.32-dialogs', app_name: '企业知识库', initialized: true,
        needs_setup: false, offline_models: true,
      })
    }
    if (path === '/api/setup/status') {
      return await json(route, {
        initialized: true, org_name: '测试组织', app_name: '企业知识库', version: '1.0.32-dialogs',
      })
    }
    if (path === '/api/setup/org') return await json(route, { org_name: '测试组织' })
    if (path === '/api/auth/me') {
      return await json(route, { user: USER, permissions: { is_admin: true, kb_grants: [] } })
    }
    if (path === '/api/chat/models') return await json(route, { items: [], default_id: null })
    if (path === '/api/tasks') return await json(route, { items: [], total: 0 })
    if (path === '/api/conversations') return await json(route, { items: [], total: 0 })

    if (path === '/api/kbs' && method === 'GET') return await json(route, { items: [kb], total: 1 })
    if (path === '/api/kbs/1' && method === 'GET') return await json(route, kb)
    if (path === '/api/kbs/1/rebuild' && method === 'POST') {
      const body = req.postDataJSON()
      state.rebuildRequests.push(clone(body))
      return await json(route, { task_id: 99 })
    }

    if (path === '/api/settings/providers' && method === 'GET') {
      return await json(route, { items: providers, total: providers.length })
    }
    if (path === '/api/settings/providers' && method === 'POST') {
      const body = req.postDataJSON()
      state.createProviderRequests.push(clone(body))
      if (state.failCreateProvider) {
        return await json(route, { detail: state.failCreateProvider.detail }, state.failCreateProvider.status)
      }
      const created = makeProvider(nextProviderId++, body.name, {
        base_url: body.base_url, protocol: body.protocol || 'openai', enabled: body.enabled !== false,
        has_key: Boolean(body.api_key),
      })
      providers.push(created)
      return await json(route, created, 201)
    }
    const providerPatch = path.match(/^\/api\/settings\/providers\/(\d+)$/)
    if (providerPatch && method === 'PATCH') {
      const id = Number(providerPatch[1])
      const body = req.postDataJSON()
      state.updateProviderRequests.push({ id, body: clone(body) })
      const target = providers.find((p) => p.id === id)
      if (target) Object.assign(target, body.name ? { name: body.name } : {}, body.base_url ? { base_url: body.base_url } : {})
      return await json(route, target ?? makeProvider(id, body.name || '未知'))
    }

    if (path === '/api/settings/models' && method === 'GET') {
      return await json(route, { items: models, total: models.length })
    }
    if (path === '/api/settings/models' && method === 'POST') {
      const body = req.postDataJSON()
      state.createModelRequests.push(clone(body))
      if (state.failCreateModel) {
        return await json(route, { detail: state.failCreateModel.detail }, state.failCreateModel.status)
      }
      const provider = providers.find((p) => p.id === body.provider_id)
      const created = makeModel(nextModelId++, body.provider_id, provider?.name ?? '未知供应商',
        body.model, { label: body.label || '', purpose: body.purpose || 'llm', params: body.params || {} })
      models.push(created)
      return await json(route, created, 201)
    }
    const modelPatch = path.match(/^\/api\/settings\/models\/(\d+)$/)
    if (modelPatch && method === 'PATCH') {
      const id = Number(modelPatch[1])
      const body = req.postDataJSON()
      state.updateModelRequests.push({ id, body: clone(body) })
      const target = models.find((m) => m.id === id)
      if (target) Object.assign(target, body)
      return await json(route, target ?? makeModel(id, body.provider_id ?? 0, '未知', body.model || '未知'))
    }

    if (path === '/api/settings/embedding/status') {
      return await json(route, {
        active: null, kbs: [], has_index: false, consistent: true, rebuilding: false,
        current_model_config_id: null, current_model: '', current_label: '',
        current_provider: '', current_signature: '', current_embed_dim: 0,
      })
    }

    return await json(route, {})
  }

  return { handle, state, providers, models }
}

async function openWithMock(hash, options = {}) {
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
  await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded' })
  return { context, page, mock, pageErrors }
}

async function openModels(options = {}) {
  const opened = await openWithMock('#/admin/models', options)
  const { page } = opened
  try {
    await page.getByRole('heading', { name: '模型设置' }).waitFor({ timeout: 20000 })
    await waitFor(
      () => page.locator('.page-head-actions').getByRole('button', { name: '+ 供应商' }).isEnabled(),
      '模型设置页加载完成',
    )
  } catch (err) {
    await opened.context.close()
    throw err
  }
  return opened
}

async function openSettings(options = {}) {
  const opened = await openWithMock('#/kbs/1?tab=settings', options)
  const { page } = opened
  try {
    await page.getByRole('heading', { name: '制度库' }).waitFor({ timeout: 20000 })
    await waitFor(
      () => page.getByRole('button', { name: '重建 Wiki', exact: true }).isEnabled(),
      '知识库设置页就绪',
    )
  } catch (err) {
    await opened.context.close()
    throw err
  }
  return opened
}

/** 在页面里安装弹窗文案采样器：MutationObserver + rAF 逐帧记录所有 dialog 的标题与正文。 */
async function startDialogSampler(page) {
  await page.evaluate(() => {
    const samples = []
    let lastKey = null
    const pick = () => {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map((node) => {
        const titleEl = node.querySelector('.semi-modal-title') || node.querySelector('[id$="-title"]')
        const title = (titleEl?.textContent || '').trim()
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim()
        return { title, text }
      })
      const key = JSON.stringify(dialogs)
      if (key === lastKey) return
      lastKey = key
      samples.push(dialogs)
    }
    let raf = 0
    let stopped = false
    const observer = new MutationObserver(pick)
    observer.observe(document.body, {
      subtree: true, childList: true, attributes: true, characterData: true,
    })
    const loop = () => {
      if (stopped) return
      pick()
      raf = requestAnimationFrame(loop)
    }
    pick()
    loop()
    window.__dialogSampler = {
      stop() {
        stopped = true
        observer.disconnect()
        cancelAnimationFrame(raf)
        pick()
        return samples
      },
    }
  })
}

async function stopDialogSampler(page) {
  return await page.evaluate(() => (window.__dialogSampler ? window.__dialogSampler.stop() : []))
}

function dialogSamples(samples) {
  return samples.filter((snapshot) => snapshot.length > 0)
}

async function waitDialogsGone(page, timeout = 15000) {
  await waitFor(async () => (await page.locator('[role="dialog"]').count()) === 0, '弹窗从 DOM 消失', timeout)
}

function providerField(dialog) {
  return dialog.locator('.wrk-field', { hasText: '供应商' })
}

async function selectedProviderText(dialog) {
  const combo = providerField(dialog).getByRole('combobox')
  const text = combo.locator('.semi-select-selection-text')
  if (await text.count()) return ((await text.first().textContent()) ?? '').trim()
  return ((await combo.textContent()) ?? '').trim()
}

async function fillProviderForm(dialog, { name, baseUrl }) {
  if (name !== undefined) await dialog.getByPlaceholder('例如：OpenAI').fill(name)
  if (baseUrl !== undefined) {
    await dialog.getByPlaceholder('接口根地址，例如 https://api.openai.com/v1').fill(baseUrl)
  }
}

function modelNameInput(dialog) {
  return dialog.locator('input[placeholder*="真实模型标识"]')
}

function saveButton(dialog) {
  return dialog.locator('.modal-foot').getByRole('button', { name: '保存' })
}

function cancelButton(dialog) {
  return dialog.locator('.modal-foot').getByRole('button', { name: '取消' })
}

describe('模型设置与知识库设置弹窗（R3 / R4 / R7-6）', () => {
  before(async () => {
    viteServer = await createServer({
      root: ROOT,
      configFile: resolve(ROOT, 'vite.config.ts'),
      base: '/',
      logLevel: 'error',
      cacheDir: resolve(ROOT, 'node_modules/.vite-dialogs'),
      server: { host: '127.0.0.1', port: PORT, strictPort: true },
    })
    await viteServer.listen()
    browser = await chromium.launch({ headless: true })
  })

  after(async () => {
    await browser?.close()
    await viteServer?.close()
  })

  // ------------------------------------------------ R3：供应商下拉显示名称
  test('R3-1 添加模型弹窗的供应商下拉默认显示供应商名称', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openModels({
      providers: [makeProvider(1, '本地假供应商')],
    })
    try {
      const addModel = page.locator('.page-head-actions').getByRole('button', { name: '+ 模型' })
      await waitFor(() => addModel.isEnabled(), '+ 模型按钮可用')
      await addModel.click()
      const dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })

      const selected = await selectedProviderText(dialog)
      assert.equal(selected, '本地假供应商', `供应商下拉选中文本应为供应商名称，实际「${selected}」`)
      assert.notEqual(selected, '1', '不能显示数字 ID')

      // 展开选项列表也显示供应商名称
      await providerField(dialog).getByRole('combobox').click()
      const listbox = page.getByRole('listbox')
      await listbox.waitFor({ timeout: 10000 })
      const options = (await listbox.getByRole('option').allTextContents()).map((t) => t.trim())
      assert.ok(options.includes('本地假供应商'), `供应商选项应显示名称：${options.join(', ')}`)
      assert.ok(!options.includes('1'), '选项列表不能显示数字 ID')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R3-2 切换供应商后选中文本更新，提交数字 provider_id', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({
      providers: [makeProvider(1, '甲'), makeProvider(2, '乙')],
    })
    try {
      const addModel = page.locator('.page-head-actions').getByRole('button', { name: '+ 模型' })
      await waitFor(() => addModel.isEnabled(), '+ 模型按钮可用')
      await addModel.click()
      const dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })

      await providerField(dialog).getByRole('combobox').click()
      // 选中项前的勾选图标带 aria-label="tick"，无障碍名是「tick 乙」，用结尾匹配
      const option = page.getByRole('listbox').getByRole('option', { name: /乙$/ })
      await option.waitFor({ timeout: 10000 })
      await option.click()
      // 等待下拉收起、选中文本更新（Semi 选项点击后的状态提交有短暂延迟）
      await waitFor(async () => (await page.getByRole('listbox').count()) === 0, '供应商选项列表收起', 5000)
      await waitFor(async () => (await selectedProviderText(dialog)) !== '甲', '选中文本离开「甲」', 3000)
      const selected = await selectedProviderText(dialog)
      assert.equal(selected, '乙', `切换到乙后选中文本应为「乙」，实际「${selected}」`)

      await modelNameInput(dialog).fill('fake-model-b')
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createModelRequests.length === 1, '创建模型请求已发出')
      assert.equal(mock.state.createModelRequests.length, 1, '只应发出 1 次创建请求')
      const body = mock.state.createModelRequests[0]
      assert.equal(body.provider_id, 2, '提交的 provider_id 应为所选供应商 id')
      assert.equal(typeof body.provider_id, 'number', 'provider_id 必须是数字而不是字符串')
      assert.equal(mock.state.updateModelRequests.length, 0, '新建不应发出更新请求')
      await waitDialogsGone(page)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R3-3 编辑模型时禁用的供应商下拉仍显示名称，保存保留原 provider_id', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({
      providers: [makeProvider(1, '甲'), makeProvider(2, '乙')],
      models: [makeModel(7, 2, '乙', 'fake-model-b', { label: '假模型B' })],
    })
    try {
      const group = page.locator('.model-group', { hasText: '对话模型' })
      const row = group.locator('tr', { hasText: '假模型B' })
      await row.waitFor({ timeout: 20000 })
      await row.getByRole('button', { name: '编辑' }).click()
      const dialog = page.getByRole('dialog', { name: '编辑模型' })
      await dialog.waitFor({ timeout: 20000 })

      const combo = providerField(dialog).getByRole('combobox')
      assert.equal(await combo.getAttribute('aria-disabled'), 'true', '编辑模型的供应商下拉应为禁用状态')
      const selected = await selectedProviderText(dialog)
      assert.equal(selected, '乙', `编辑时供应商下拉应显示「乙」，实际「${selected}」`)
      assert.notEqual(selected, '2', '编辑时不能显示数字 ID')

      await saveButton(dialog).click()
      await waitFor(() => mock.state.updateModelRequests.length === 1, '更新模型请求已发出')
      assert.equal(mock.state.updateModelRequests[0].id, 7)
      assert.equal(mock.state.updateModelRequests[0].body.provider_id, 2, '保存请求应保留原 provider_id')
      assert.equal(typeof mock.state.updateModelRequests[0].body.provider_id, 'number')
      assert.equal(mock.state.createModelRequests.length, 0, '编辑不应发出创建请求')
      await waitDialogsGone(page)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  // ------------------------------------------------ R4：关闭动画不闪「错误的下一个对话框」
  test('R4-1 重建 Wiki 确认成功后关闭过程不闪「重建分块索引」', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openSettings()
    try {
      await page.getByRole('button', { name: '重建 Wiki', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '重建 Wiki' })
      await dialog.waitFor({ timeout: 20000 })
      const before = (await dialog.textContent()) ?? ''
      assert.ok(before.includes('已人工锁定的页面不会被覆盖'), `确认框应说明锁定页不被覆盖：${before}`)

      await startDialogSampler(page)
      await dialog.getByRole('button', { name: '开始重建' }).click()
      await page.getByText('Wiki 重建任务已提交').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      await page.waitForTimeout(120)
      const samples = await stopDialogSampler(page)

      const dialogs = dialogSamples(samples)
      assert.ok(dialogs.length >= 1, '应采样到关闭过程中的弹窗')
      for (const snapshot of dialogs) {
        for (const item of snapshot) {
          assert.equal(item.title, '重建 Wiki', `关闭期间标题必须保持「重建 Wiki」，实际「${item.title}」`)
          assert.ok(item.text.includes('已人工锁定的页面不会被覆盖'), '说明文案不得切换为分块重建文案')
          assert.ok(!item.text.includes('重建分块索引'), `关闭期间闪现了「重建分块索引」：${item.text.slice(0, 160)}`)
          assert.ok(!item.text.includes('将清空现有分块并重新解析全部文档'), '关闭期间闪现了分块重建正文')
        }
      }
      assert.equal(await page.locator('[role="dialog"]').count(), 0, '关闭后 dialog 数量为 0')
      assert.equal(mock.state.rebuildRequests.length, 1, '只应发出 1 次 rebuild 请求')
      assert.equal(mock.state.rebuildRequests[0].kind, 'wiki')
      assert.ok(!mock.state.rebuildRequests.some((r) => r.kind === 'chunk'), '不应发出分块重建请求')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R4-2 重建 Wiki 取消 / Esc 关闭不闪「重建分块索引」', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openSettings()
    try {
      // 取消
      await page.getByRole('button', { name: '重建 Wiki', exact: true }).click()
      let dialog = page.getByRole('dialog', { name: '重建 Wiki' })
      await dialog.waitFor({ timeout: 20000 })
      await startDialogSampler(page)
      await cancelButton(dialog).click()
      await waitDialogsGone(page)
      await page.waitForTimeout(120)
      let samples = dialogSamples(await stopDialogSampler(page))
      assert.ok(samples.length >= 1, '应采样到取消关闭过程中的弹窗')
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '重建 Wiki', `取消关闭期间标题必须保持「重建 Wiki」，实际「${item.title}」`)
          assert.ok(item.text.includes('已人工锁定的页面不会被覆盖'), '取消关闭期间说明文案不得切换')
          assert.ok(!item.text.includes('重建分块索引'), '取消时闪现了「重建分块索引」')
          assert.ok(!item.text.includes('将清空现有分块并重新解析全部文档'), '取消时闪现了分块重建正文')
        }
      }

      // Esc
      await page.getByRole('button', { name: '重建 Wiki', exact: true }).click()
      dialog = page.getByRole('dialog', { name: '重建 Wiki' })
      await dialog.waitFor({ timeout: 20000 })
      await startDialogSampler(page)
      await page.keyboard.press('Escape')
      await waitDialogsGone(page)
      await page.waitForTimeout(120)
      samples = dialogSamples(await stopDialogSampler(page))
      assert.ok(samples.length >= 1, '应采样到 Esc 关闭过程中的弹窗')
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '重建 Wiki', `Esc 关闭期间标题必须保持「重建 Wiki」，实际「${item.title}」`)
          assert.ok(item.text.includes('已人工锁定的页面不会被覆盖'), 'Esc 关闭期间说明文案不得切换')
          assert.ok(!item.text.includes('重建分块索引'), 'Esc 关闭时闪现了「重建分块索引」')
        }
      }
      assert.equal(mock.state.rebuildRequests.length, 0, '取消 / Esc 不应发出 rebuild 请求')
      assert.equal(await page.locator('[role="dialog"]').count(), 0)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R4-3 新建供应商保存后关闭过程不闪「编辑供应商」', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({ providers: [] })
    try {
      await page.locator('.page-head-actions').getByRole('button', { name: '+ 供应商' }).click()
      const dialog = page.getByRole('dialog', { name: '添加供应商' })
      await dialog.waitFor({ timeout: 20000 })
      await fillProviderForm(dialog, { name: '新建供应商', baseUrl: 'https://new.example.test/v1' })

      await startDialogSampler(page)
      await saveButton(dialog).click()
      await page.getByText('供应商已创建').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      await page.waitForTimeout(120)
      const samples = dialogSamples(await stopDialogSampler(page))

      assert.ok(samples.length >= 1, '应采样到关闭过程中的弹窗')
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '添加供应商', `关闭期间标题必须保持「添加供应商」，实际「${item.title}」`)
          assert.ok(!item.text.includes('编辑供应商'), `关闭期间闪现了「编辑供应商」：${item.text.slice(0, 160)}`)
        }
      }
      assert.equal(mock.state.createProviderRequests.length, 1, '只应发出 1 次创建供应商请求')
      assert.equal(mock.state.updateProviderRequests.length, 0, '不应发出更新供应商请求')
      assert.equal(mock.state.createProviderRequests[0].name, '新建供应商')
      assert.equal(await page.locator('[role="dialog"]').count(), 0)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R4-4 新建模型保存后关闭过程不闪「编辑模型」', { timeout: 90000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({
      providers: [makeProvider(1, '本地假供应商')],
    })
    try {
      const addModel = page.locator('.page-head-actions').getByRole('button', { name: '+ 模型' })
      await waitFor(() => addModel.isEnabled(), '+ 模型按钮可用')
      await addModel.click()
      const dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })
      await modelNameInput(dialog).fill('gpt-4o-mini')

      await startDialogSampler(page)
      await saveButton(dialog).click()
      await page.getByText('模型已添加').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      await page.waitForTimeout(120)
      const samples = dialogSamples(await stopDialogSampler(page))

      assert.ok(samples.length >= 1, '应采样到关闭过程中的弹窗')
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '添加模型', `关闭期间标题必须保持「添加模型」，实际「${item.title}」`)
          assert.ok(!item.text.includes('编辑模型'), `关闭期间闪现了「编辑模型」：${item.text.slice(0, 160)}`)
        }
      }
      assert.equal(mock.state.createModelRequests.length, 1, '只应发出 1 次创建模型请求')
      assert.equal(mock.state.updateModelRequests.length, 0, '不应发出更新模型请求')
      assert.equal(mock.state.createModelRequests[0].model, 'gpt-4o-mini')
      assert.equal(await page.locator('[role="dialog"]').count(), 0)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R4-5 新建弹窗取消与保存失败保持原弹窗', { timeout: 120000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({
      providers: [makeProvider(1, '本地假供应商')],
    })
    try {
      const addProviderBtn = page.locator('.page-head-actions').getByRole('button', { name: '+ 供应商' })
      const addModelBtn = page.locator('.page-head-actions').getByRole('button', { name: '+ 模型' })
      await waitFor(() => addModelBtn.isEnabled(), '+ 模型按钮可用')

      // ① 添加供应商 → 取消
      await addProviderBtn.click()
      let dialog = page.getByRole('dialog', { name: '添加供应商' })
      await dialog.waitFor({ timeout: 20000 })
      await startDialogSampler(page)
      await cancelButton(dialog).click()
      await waitDialogsGone(page)
      await page.waitForTimeout(100)
      let samples = dialogSamples(await stopDialogSampler(page))
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '添加供应商', `取消添加供应商时标题应保持「添加供应商」，实际「${item.title}」`)
          assert.ok(!item.text.includes('编辑供应商'), '取消添加供应商时闪现了「编辑供应商」')
        }
      }

      // ② 添加模型 → 取消
      await addModelBtn.click()
      dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })
      await startDialogSampler(page)
      await cancelButton(dialog).click()
      await waitDialogsGone(page)
      await page.waitForTimeout(100)
      samples = dialogSamples(await stopDialogSampler(page))
      for (const snapshot of samples) {
        for (const item of snapshot) {
          assert.equal(item.title, '添加模型', `取消添加模型时标题应保持「添加模型」，实际「${item.title}」`)
          assert.ok(!item.text.includes('编辑模型'), '取消添加模型时闪现了「编辑模型」')
        }
      }
      assert.equal(mock.state.createProviderRequests.length, 0, '取消不应发出保存请求')
      assert.equal(mock.state.createModelRequests.length, 0, '取消不应发出保存请求')

      // ③ 添加供应商 → 保存失败（400）：弹窗保持打开、原样显示错误、可修改后重试
      mock.state.failCreateProvider = { status: 400, detail: '供应商名称已存在' }
      await addProviderBtn.click()
      dialog = page.getByRole('dialog', { name: '添加供应商' })
      await dialog.waitFor({ timeout: 20000 })
      await fillProviderForm(dialog, { name: '重复供应商', baseUrl: 'https://dup.example.test/v1' })
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createProviderRequests.length === 1, '创建供应商请求已发出')
      await dialog.locator('.login-error').filter({ hasText: '供应商名称已存在' }).waitFor({ timeout: 10000 })
      assert.equal(await page.getByRole('dialog', { name: '添加供应商' }).count(), 1, '保存失败应保持「添加供应商」弹窗打开')
      assert.equal(await page.getByRole('dialog', { name: '编辑供应商' }).count(), 0, '保存失败不得变成编辑弹窗')
      const providerErrorText = (await dialog.textContent()) ?? ''
      assert.ok(providerErrorText.includes('供应商名称已存在'), '应显示服务端错误信息')

      mock.state.failCreateProvider = null
      await fillProviderForm(dialog, { name: '可用供应商' })
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createProviderRequests.length === 2, '修改后重试请求已发出')
      await page.getByText('供应商已创建').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      assert.equal(mock.state.createProviderRequests[1].name, '可用供应商')
      assert.equal(mock.state.updateProviderRequests.length, 0)

      // ④ 添加模型 → 保存失败（500）：弹窗保持打开、显示错误、可修改后重试
      mock.state.failCreateModel = { status: 500, detail: '模型保存失败（测试）' }
      await addModelBtn.click()
      dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })
      await modelNameInput(dialog).fill('broken-model')
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createModelRequests.length === 1, '创建模型请求已发出')
      await dialog.locator('.login-error').filter({ hasText: '模型保存失败（测试）' }).waitFor({ timeout: 10000 })
      assert.equal(await page.getByRole('dialog', { name: '添加模型' }).count(), 1, '保存失败应保持「添加模型」弹窗打开')
      assert.equal(await page.getByRole('dialog', { name: '编辑模型' }).count(), 0, '保存失败不得变成编辑弹窗')

      mock.state.failCreateModel = null
      await modelNameInput(dialog).fill('fixed-model')
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createModelRequests.length === 2, '修改后重试请求已发出')
      await page.getByText('模型已添加').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      assert.equal(mock.state.createModelRequests[1].model, 'fixed-model')
      assert.equal(mock.state.updateModelRequests.length, 0)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  test('R4-6 编辑弹窗正常标题，关闭后无残留 dialog', { timeout: 90000 }, async () => {
    const { context, page, pageErrors } = await openModels({
      providers: [makeProvider(1, '本地供应商甲')],
      models: [makeModel(7, 1, '本地供应商甲', 'fake-model-a', { label: '假模型A' })],
    })
    try {
      const providerCard = page.locator('.card').filter({ has: page.locator('h3', { hasText: '供应商' }) })
      const providerRow = providerCard.locator('tr', { hasText: '本地供应商甲' })
      await providerRow.waitFor({ timeout: 20000 })
      await providerRow.getByRole('button', { name: '编辑' }).click()
      let dialog = page.getByRole('dialog', { name: '编辑供应商' })
      await dialog.waitFor({ timeout: 20000 })
      assert.equal(await page.locator('[role="dialog"]').count(), 1, '同一时刻只应有一个 dialog')
      assert.equal(await page.getByRole('dialog', { name: '添加供应商' }).count(), 0)
      await cancelButton(dialog).click()
      await waitDialogsGone(page)

      const group = page.locator('.model-group', { hasText: '对话模型' })
      const modelRow = group.locator('tr', { hasText: '假模型A' })
      await modelRow.waitFor({ timeout: 20000 })
      await modelRow.getByRole('button', { name: '编辑' }).click()
      dialog = page.getByRole('dialog', { name: '编辑模型' })
      await dialog.waitFor({ timeout: 20000 })
      assert.equal(await page.locator('[role="dialog"]').count(), 1, '同一时刻只应有一个 dialog')
      assert.equal(await page.getByRole('dialog', { name: '添加模型' }).count(), 0)
      await cancelButton(dialog).click()
      await waitDialogsGone(page)
      assert.equal(await page.locator('[role="dialog"]').count(), 0, '关闭后无残留 dialog')
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })

  // ------------------------------------------------ R7-6：表单错误随输入清除
  test('R7-6 供应商/模型弹窗错误提示随输入立即清除（含服务端错误）', { timeout: 120000 }, async () => {
    const { context, page, mock, pageErrors } = await openModels({
      providers: [makeProvider(1, '本地假供应商')],
    })
    try {
      const addProviderBtn = page.locator('.page-head-actions').getByRole('button', { name: '+ 供应商' })
      const addModelBtn = page.locator('.page-head-actions').getByRole('button', { name: '+ 模型' })
      await waitFor(() => addModelBtn.isEnabled(), '+ 模型按钮可用')

      // ① 添加供应商：必填校验错误在输入名称后立即消失
      await addProviderBtn.click()
      let dialog = page.getByRole('dialog', { name: '添加供应商' })
      await dialog.waitFor({ timeout: 20000 })
      await saveButton(dialog).click()
      await dialog.locator('.login-error').filter({ hasText: '名称与 Base URL 均为必填' }).waitFor({ timeout: 10000 })
      await fillProviderForm(dialog, { name: '新供应商' })
      await waitFor(async () => (await dialog.locator('.login-error').count()) === 0, '输入名称后必填错误立即消失', 2000)

      // ② 服务端 400 重名错误在修改名称后立即消失
      await fillProviderForm(dialog, { baseUrl: 'https://dup.example.test/v1' })
      mock.state.failCreateProvider = { status: 400, detail: '供应商名称已存在' }
      await saveButton(dialog).click()
      await dialog.locator('.login-error').filter({ hasText: '供应商名称已存在' }).waitFor({ timeout: 10000 })
      await fillProviderForm(dialog, { name: '新供应商2' })
      await waitFor(async () => (await dialog.locator('.login-error').count()) === 0, '修改名称后服务端错误立即消失', 2000)
      mock.state.failCreateProvider = null
      await saveButton(dialog).click()
      await page.getByText('供应商已创建').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)

      // ③ 添加模型：模型名必填错误在输入模型名后立即消失
      await addModelBtn.click()
      dialog = page.getByRole('dialog', { name: '添加模型' })
      await dialog.waitFor({ timeout: 20000 })
      await saveButton(dialog).click()
      await dialog.locator('.login-error').filter({ hasText: '模型名不能为空' }).waitFor({ timeout: 10000 })
      await modelNameInput(dialog).fill('gpt-4o-mini')
      await waitFor(async () => (await dialog.locator('.login-error').count()) === 0, '输入模型名后必填错误立即消失', 2000)

      // ④ 高级参数 JSON 字段错误仍在编辑 textarea 时清除
      await dialog.locator('.params-toggle').click()
      const params = dialog.getByLabel('模型参数 JSON')
      await params.waitFor({ timeout: 10000 })
      await params.fill('{bad json')
      await saveButton(dialog).click()
      await dialog.locator('.field-error').filter({ hasText: 'JSON 解析失败' }).waitFor({ timeout: 10000 })
      await params.fill('{"temperature": 0.2}')
      await waitFor(async () => (await dialog.locator('.field-error').count()) === 0, '编辑 JSON 后字段错误立即消失', 2000)

      // 修正后提交成功
      await saveButton(dialog).click()
      await waitFor(() => mock.state.createModelRequests.length === 1, '修正后创建模型请求已发出')
      assert.deepEqual(mock.state.createModelRequests[0].params, { temperature: 0.2 })
      await page.getByText('模型已添加').waitFor({ timeout: 15000 })
      await waitDialogsGone(page)
      assert.deepEqual(pageErrors, [], `页面不应有未捕获异常：${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
  })
})
