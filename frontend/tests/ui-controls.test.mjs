/**
 * 表单控件口径的回归测试（纯 Node 静态扫描，不启动浏览器）。
 *
 * 为什么值得单独测：这一批问题都是「UI 统一」自己引进来的回归，靠肉眼 review 挡不住。
 *  - `.checkbox` 的本意是 15px 的复选框本体，却被打在包住文字的 <label> 上，
 *    15px 的宽高把整行文字压成一列竖排（模型 / 供应商弹窗三处，用户截图指的就是这个）。
 *  - 全站只剩 UsersPage 两处原生 <select> 没走共享组件 Select：浏览器默认外观与
 *    其它输入框完全不是一套（用户原话「跟原始人一样」）。
 *  - 共享下拉框的箭头曾经是写死灰色的数据 URI（stroke='#878da0'），深色主题下不会跟随。
 *  - 用量页「个人 Agent 按核心」表格上方的灰字说明被用户点名删掉，但标题必须留着：
 *    它是下方表格 aria-labelledby 的目标，tests/usage-page.test.mjs 也在断言它。
 *
 * 与 tests/error-hints.test.mjs、tests/agent-no-kb.test.mjs 一样是静态扫描，不依赖浏览器。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  hasBackendSource,
  resolveBackendRoot,
  SIBLING_BACKEND_ENV,
} from '../scripts/contract-backend-root.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const SRC = join(ROOT, 'src')
const UI = join(SRC, 'components', 'ui.tsx')
const CONTROLS_CSS = join(SRC, 'styles', '03-controls.css')
const SETTINGS_CSS = join(SRC, 'styles', '08-settings-responsive.css')
const BREAKDOWN = join(SRC, 'pages', 'usage', 'UsageBreakdown.tsx')
const AVAILABILITY = join(SRC, 'pages', 'models', 'availability.ts')
const CONTRACT_ROOT = join(ROOT, 'scripts', 'contract-backend-root.mjs')
const MODELS_PAGE = join(SRC, 'pages', 'ModelsPage.tsx')
const MODEL_GROUPS = join(SRC, 'pages', 'models', 'ModelGroups.tsx')
const PROVIDER_TABLE = join(SRC, 'pages', 'models', 'ProviderTable.tsx')

const source = (file) => readFileSync(file, 'utf8')
const label = (file) => relative(ROOT, file).replace(/\\/g, '/')

/** src 下全部前端源码（.ts / .tsx），递归。 */
function srcFiles(dir = SRC) {
  const files = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) files.push(...srcFiles(full))
    else if (name.endsWith('.ts') || name.endsWith('.tsx')) files.push(full)
  }
  return files
}

/** 一行里 `className="..."` 是否带某个类名（按类名词边界，不会把 check-row 当成 checkbox）。 */
function hasClass(classNameValue, name) {
  return classNameValue.split(/\s+/).filter(Boolean).includes(name)
}

describe('表单控件口径', () => {
  test('全站不再出现原生 <select>，下拉框统一走 Semi Select', () => {
    const offenders = []
    for (const file of srcFiles()) {
      if (/<select\b/.test(source(file))) offenders.push(label(file))
    }
    assert.deepEqual(offenders, [], '全站下拉框必须走共享组件 Select（底层是 Semi Select），不再使用浏览器默认外观')
    assert.match(
      source(UI),
      /SemiSelect/,
      '共享组件 Select 应渲染 @douyinfe/semi-ui 的 Select，而不是原生 <select>',
    )
  })

  test('.checkbox 只打在 <input> 上，样式规则也带元素名兜底', () => {
    const offenders = []
    for (const file of srcFiles()) {
      // 逐个标签找：标签名 + 属性串，只有属性里出现 className 才检查类名。
      for (const tag of source(file).matchAll(/<([a-zA-Z][\w.]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
        const [, name, attrs] = tag
        const className = attrs.match(/className=(?:"([^"]*)"|\{`([^`]*)`\})/)
        const value = className ? (className[1] ?? className[2] ?? '') : ''
        if (hasClass(value, 'checkbox') && name !== 'input') {
          offenders.push(`${label(file)} 把 .checkbox 打在 <${name}> 上`)
        }
      }
    }
    assert.deepEqual(offenders, [], `${offenders.join('\n')}\n.checkbox 只给 <input> 用；包住文字的一行用 .check-row`)

    // 规则本身也要带元素名：否则哪天又有人把 .checkbox 打在 label 上，15px 宽高会再次把文字压成一列。
    const css = source(CONTROLS_CSS)
    assert.match(css, /input\.checkbox\s*\{/, '.checkbox 的样式规则必须写成 input.checkbox')
    assert.match(css, /\.check-row\s*\{/, '复选框 + 文字的一行要有共享的 .check-row')
  })

  test('下拉框箭头走已有颜色令牌，不再写死灰色', () => {
    const css = source(CONTROLS_CSS)
    assert.ok(!css.includes('%23878da0'), '下拉框箭头不能再把 #878da0 写进数据 URI')
    assert.match(
      css,
      /\.select-wrap::after\s*\{[^}]*background-color:\s*var\(--c-text-muted\)/s,
      '箭头颜色要取 --c-text-muted，深色主题换令牌才会自动跟随',
    )
  })

  test('用量页核心表：标题还在，那句灰字说明已删掉', () => {
    const text = source(BREAKDOWN)
    assert.match(text, /id="usage-cores-title"/, '标题是下方表格的 aria-labelledby 目标，不能删')
    assert.ok(text.includes('个人 Agent 按核心'), '核心表标题要保留')
    assert.ok(
      !text.includes('同一个核心的多次执行合成一行'),
      '用户点名删掉的那句灰字说明不该再出现',
    )
  })

  test('模型设置页主计数显示当前可用，且保留本地配置数', () => {
    const page = source(MODELS_PAGE)
    const groups = source(MODEL_GROUPS)
    const providers = source(PROVIDER_TABLE)
    const css = source(SETTINGS_CSS)

    assert.match(page, /parseModelsAvailability\(m\)/, '页面应读取 settingsApi.models 的可选 summary/count')
    assert.ok(!/<h3>模型<\/h3>\s*<span[^>]*>\{models\.length\}/s.test(groups), '主计数不能再是本地历史配置数')
    assert.match(groups, /当前可用 \$\{currentAvailableTotal\} 个/, '主计数应明确显示当前可用')
    assert.match(groups, /本地配置 \{models\.length\} 个/, '本地配置数仍需保留，避免误解为配置丢失')
    assert.match(groups, /当前可用未知/, '分组计数缺失时必须显示未知')
    assert.match(groups, /疑似下线/, '模型表应能区分疑似下线状态')
    assert.match(providers, /当前可用/, '供应商行应显示当前可用数')
    assert.match(providers, /探测模型/, '探测模型入口必须保留')
    assert.match(css, /\.model-table col\.model-col-availability\s*\{/, '可用状态列应纳入固定布局')
  })

  test('模型可用性解析以后端实际字段为准，缺失一律未知', () => {
    const availabilitySource = source(AVAILABILITY)

    assert.match(availabilitySource, /source\.available_model_count/, '主计数应读后端 available_model_count')
    assert.match(availabilitySource, /source\[`\$\{purpose\}_available`\]/, '分组应读后端 ll m/embedding/vision_available')
    assert.match(availabilitySource, /provider\.available_model_count/, '供应商应读后端 available_model_count')
    assert.match(availabilitySource, /provider\.catalog_status/, '供应商状态应读后端 catalog_status')
    assert.match(availabilitySource, /provider\.catalog_checked_at/, '供应商同步时间应读后端 catalog_checked_at')
    assert.match(availabilitySource, /status === 'missing'/, '模型下线状态应识别后端 missing')
    assert.ok(!availabilitySource.includes('models.filter((model) => model.enabled).length'))
    assert.ok(!availabilitySource.includes('fallbackItems.filter((model) => model.enabled).length'))
  })

  test('契约后端源默认优先当前仓库，sibling 回退需显式允许', () => {
    const localRoot = resolve(ROOT, '..', 'local-repo')
    const siblingRoot = resolve(ROOT, '..', 'model-sync-backend')
    const localBackend = new Set([
      join(localRoot, 'backend', 'app'),
      join(localRoot, 'backend', 'app', 'serializers.py'),
    ])
    const siblingBackend = new Set([
      join(siblingRoot, 'backend', 'app'),
      join(siblingRoot, 'backend', 'app', 'serializers.py'),
    ])
    const exists = (path) => localBackend.has(path) || siblingBackend.has(path)

    assert.equal(hasBackendSource(localRoot, exists), true)
    assert.equal(resolveBackendRoot({ root: localRoot, env: {}, exists }), localRoot)
    assert.equal(
      resolveBackendRoot({ root: localRoot, env: { [SIBLING_BACKEND_ENV]: '1' }, exists }),
      localRoot,
      '当前仓库有后端源时，环境变量也不能覆盖本地源',
    )

    const emptyRoot = resolve(ROOT, '..', 'empty-repo')
    assert.equal(resolveBackendRoot({ root: emptyRoot, env: {}, exists }), emptyRoot)
    assert.equal(
      resolveBackendRoot({ root: emptyRoot, env: { [SIBLING_BACKEND_ENV]: '1' }, exists }),
      siblingRoot,
    )
    assert.equal(
      resolveBackendRoot({ root: emptyRoot, env: { [SIBLING_BACKEND_ENV]: 'true' }, exists }),
      emptyRoot,
      '只有精确值 1 才允许回退',
    )

    const script = source(CONTRACT_ROOT)
    assert.match(script, /hasBackendSource\(root, exists\)/)
    assert.match(script, /WRK_CONTRACT_ALLOW_SIBLING_BACKEND/)
  })
})
