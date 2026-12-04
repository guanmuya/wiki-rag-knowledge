import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { useTheme } from '../theme'
import ShowcaseDialog from './showcase/ShowcaseDialog'
import ShowcaseMenu from './showcase/ShowcaseMenu'
import {
  ApertureMark,
  IconArrowRight,
  IconArrowUpRight,
  IconBell,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconCommand,
  IconCopy,
  IconExternalLink,
  IconFileText,
  IconFocus,
  IconHeart,
  IconInbox,
  IconInfo,
  IconKeyboard,
  IconLayers,
  IconLink,
  IconLock,
  IconMenu,
  IconMinus,
  IconMoon,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconShare,
  IconSparkles,
  IconSun,
  IconZap,
} from './showcase/ShowcaseIcons'
import './showcase/showcase.css'

const NAV_SECTIONS = [
  { id: 'overview', label: '概览' },
  { id: 'foundations', label: '基础' },
  { id: 'components', label: '组件' },
  { id: 'interaction', label: '交互' },
  { id: 'compare', label: '对比' },
] as const

type SectionId = (typeof NAV_SECTIONS)[number]['id']
type CompareMode = 'before' | 'after'
type TypeScale = 'standard' | 'large' | 'xlarge'
type HeroStage = 'collect' | 'connect' | 'answer'
type FeatureStage = 'capture' | 'connect' | 'answer'

const HERO_STAGES: ReadonlyArray<{ id: HeroStage; label: string }> = [
  { id: 'collect', label: '采集' },
  { id: 'connect', label: '连接' },
  { id: 'answer', label: '回答' },
]

const FEATURE_STAGES: Array<{
  id: FeatureStage
  label: string
  index: string
  title: string
  copy: string
  bullets: string[]
  action: string
}> = [
  {
    id: 'capture',
    label: '采集',
    index: '01',
    title: '把散落的资料，安静收好。',
    copy: '从邮件、网页与文件里提取正文、标签与引用关系，先整理，再回答。',
    bullets: ['自动识别标题与目录结构', '保留原始出处和版本', '批量导入时不打断当前工作'],
    action: '查看采集流程',
  },
  {
    id: 'connect',
    label: '连接',
    index: '02',
    title: '让资料，找到彼此。',
    copy: '概念、项目与人员之间的关系被显式呈现，相关内容在需要时自然浮现。',
    bullets: ['语义关联而非单纯关键词', '同一主题跨知识库聚合', '关系强度可解释、可追溯'],
    action: '查看关联图谱',
  },
  {
    id: 'answer',
    label: '回答',
    index: '03',
    title: '每个回答，都有据可循。',
    copy: '答案与引用一起出现，保留上下文、置信度与原始段落，方便复核而不是盲信。',
    bullets: ['引用可定位到原文段落', '区分事实、推断与建议', '可继续追问并保留上下文'],
    action: '查看回答示例',
  },
]

const TYPE_SCALES: ReadonlyArray<{ id: TypeScale; label: string }> = [
  { id: 'standard', label: '标准' },
  { id: 'large', label: '大' },
  { id: 'xlarge', label: '特大' },
]

const COMPARE_OPTIONS: ReadonlyArray<{ id: CompareMode; label: string }> = [
  { id: 'before', label: '优化前' },
  { id: 'after', label: '优化后' },
]

const WORKSPACE_VISIBILITY: ReadonlyArray<{ id: 'team' | 'private'; label: string }> = [
  { id: 'team', label: '团队可见' },
  { id: 'private', label: '仅自己' },
]

const SAMPLE_DOCS = [
  {
    id: 'design-principles',
    title: '设计原则与决策记录',
    tag: 'Design System',
    meta: '今天 09:42',
    body: '记录界面层级、留白、动效与决策取舍，作为设计系统的一致性依据。',
  },
  {
    id: 'layout-guidelines',
    title: '多端布局与可访问性规范',
    tag: 'Guidelines',
    meta: '昨天 16:08',
    body: '桌面端与移动端的网格、断点、触控目标、键盘操作与焦点顺序。',
  },
  {
    id: 'retrieval-notes',
    title: '混合检索的评估笔记',
    tag: 'RAG Lab',
    meta: '11 月 28 日',
    body: '对比关键词、向量与重排序策略，分析召回率、引用准确率与延迟。',
  },
  {
    id: 'agent-memory',
    title: 'Agent 长期记忆边界',
    tag: 'Research',
    meta: '11 月 24 日',
    body: '讨论记忆写入、检索、过期与隐私边界，以及需要保留的原始上下文。',
  },
]

const ICON_LIBRARY: Array<{
  id: string
  label: string
  usage: string
  Icon: ComponentType<{ size?: number; className?: string }>
}> = [
  { id: 'search', label: 'Search', usage: '检索与定位', Icon: IconSearch },
  { id: 'layers', label: 'Layers', usage: '多层知识结构', Icon: IconLayers },
  { id: 'focus', label: 'Focus', usage: '专注模式', Icon: IconFocus },
  { id: 'book', label: 'Book', usage: '知识与文档', Icon: IconBook },
  { id: 'link', label: 'Link', usage: '引用与关联', Icon: IconLink },
  { id: 'sparkles', label: 'Sparkles', usage: '智能能力', Icon: IconSparkles },
  { id: 'inbox', label: 'Inbox', usage: '待整理内容', Icon: IconInbox },
  { id: 'keyboard', label: 'Keyboard', usage: '键盘操作', Icon: IconKeyboard },
]

const PRINCIPLES = [
  {
    id: 'accessibility',
    title: '可访问性优先',
    kicker: 'Accessibility',
    body: '正文保持至少 15px，触屏控件命中区按 44×44px 处理；焦点环始终可见，信息不依赖颜色单独表达。',
  },
  {
    id: 'clarity',
    title: '层级清楚，但不喧哗',
    kicker: 'Visual hierarchy',
    body: '标题、正文和辅助信息只使用一套系统字体家族，通过字号、字重和灰度建立层级；关键操作每屏最多一个。',
  },
  {
    id: 'materials',
    title: '玻璃只出现在功能层',
    kicker: 'Materials',
    body: '顶部导航、菜单和弹窗可以使用轻微材质感；卡片、正文与表单保持不透明，避免把内容层做得像浮层。',
  },
  {
    id: 'motion',
    title: '动效服务于反馈',
    kicker: 'Motion',
    body: '只在进入、切换和反馈时使用短促过渡；系统减少动态效果或页面开关打开时，所有位移与缩放都会退化为即时变化。',
  },
]

const COMPARE_DOCUMENTS = [
  { id: 'brief', title: 'Q4 产品叙事', type: '文档', updated: '12 分钟前' },
  { id: 'research', title: '知识检索访谈记录', type: '访谈', updated: '昨天' },
  { id: 'metrics', title: '回答质量评估 v3', type: '指标', updated: '周一' },
]

const PALETTE: Array<{
  id: string
  role: string
  name: string
  light: string
  dark: string
  usage: string
}> = [
  { id: 'ink', role: 'Ink', name: '主文字', light: '#1D1D1F', dark: '#F5F5F7', usage: '标题、正文与关键图标' },
  { id: 'canvas', role: 'Canvas', name: '画布', light: '#F5F5F7', dark: '#0A0A0C', usage: '页面背景与大面积留白' },
  { id: 'surface', role: 'Surface', name: '表面', light: '#FFFFFF', dark: '#161618', usage: '卡片、弹窗与输入区域' },
  { id: 'secondary', role: 'Secondary', name: '次要文字', light: '#68686D', dark: '#A1A1A6', usage: '说明、元数据与辅助信息' },
  { id: 'accent', role: 'Action Blue', name: '强调色', light: '#0071E3', dark: '#2997FF', usage: '主操作、链接与选中状态' },
  { id: 'positive', role: 'Positive', name: '成功状态', light: '#1B7F4C', dark: '#30D158', usage: '完成、同步与正向反馈' },
]

const SPACING_TOKENS = [
  { value: 4, label: '4' },
  { value: 8, label: '8' },
  { value: 12, label: '12' },
  { value: 16, label: '16' },
  { value: 24, label: '24' },
  { value: 32, label: '32' },
  { value: 48, label: '48' },
] as const

const RADIUS_TOKENS = [
  { value: 6, label: '6' },
  { value: 10, label: '10' },
  { value: 14, label: '14' },
  { value: 18, label: '18' },
  { value: 999, label: '胶囊' },
] as const

function normalizeHex(hex: string): string {
  return hex.replace('#', '')
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex)
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function relativeLuminance(hex: string): number {
  const channels = hexToRgb(hex).map((value) => {
    const normalized = value / 255
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

function readableOn(hex: string): '#FFFFFF' | '#000000' {
  return contrastRatio(hex, '#FFFFFF') >= contrastRatio(hex, '#000000') ? '#FFFFFF' : '#000000'
}

function formatRatio(ratio: number): string {
  return `${ratio.toFixed(1)}:1`
}

function systemReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function Toggle({
  label,
  description,
  checked,
  onChange,
  compact = false,
}: {
  label: string
  description?: string
  checked: boolean
  onChange: (checked: boolean) => void
  compact?: boolean
}) {
  const labelId = useId()
  return (
    <div className={`sc-toggle ${compact ? 'is-compact' : ''}`}>
      <span className="sc-toggle__copy">
        <span className="sc-toggle__label" id={labelId}>
          {label}
        </span>
        {description ? <span className="sc-toggle__description">{description}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        className={`sc-switch ${checked ? 'is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="sc-switch__track" aria-hidden="true">
          <span className="sc-switch__thumb" />
        </span>
      </button>
    </div>
  )
}

function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix,
  className = '',
}: {
  items: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  idPrefix: string
  className?: string
}) {
  const tabListRef = useRef<HTMLDivElement>(null)

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const supportedKeys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!supportedKeys.includes(event.key)) return
    event.preventDefault()
    const currentIndex = items.findIndex((item) => item.id === value)
    let nextIndex = currentIndex

    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % items.length
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + items.length) % items.length
    if (event.key === 'Home') nextIndex = 0
    if (event.key === 'End') nextIndex = items.length - 1

    const nextItem = items[nextIndex]
    if (!nextItem) return
    onChange(nextItem.id)
    const buttons = Array.from(
      tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    )
    window.requestAnimationFrame(() => buttons[nextIndex]?.focus())
  }

  return (
    <div
      ref={tabListRef}
      className={`sc-tabs ${className}`}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const selected = item.id === value
        return (
          <button
            key={item.id}
            id={`${idPrefix}-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={selected ? 0 : -1}
            className={`sc-tab ${selected ? 'is-selected' : ''}`}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}

function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  items: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
}) {
  return (
    <div className={`sc-segmented ${className}`} role="group" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`sc-segmented__item ${item.id === value ? 'is-selected' : ''}`}
          aria-pressed={item.id === value}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

function SectionIntro({
  index,
  eyebrow,
  title,
  copy,
  aside,
}: {
  index: string
  eyebrow: string
  title: ReactNode
  copy: string
  aside?: ReactNode
}) {
  return (
    <header className="sc-section-head">
      <div className="sc-section-marker">
        <span>{index}</span>
        <span>{eyebrow}</span>
      </div>
      <div className="sc-section-head__main">
        <h2>{title}</h2>
        <div className="sc-section-head__support">
          <p>{copy}</p>
          {aside ? <div className="sc-section-head__aside">{aside}</div> : null}
        </div>
      </div>
    </header>
  )
}

function CardHead({
  overline,
  title,
  description,
  aside,
}: {
  overline: string
  title: string
  description?: string
  aside?: ReactNode
}) {
  return (
    <header className="sc-card-head">
      <div>
        <span className="sc-overline">{overline}</span>
        <h3>{title}</h3>
        {description ? <p>{description}</p> : null}
      </div>
      {aside ? <div className="sc-card-head__aside">{aside}</div> : null}
    </header>
  )
}

function Progress({
  value,
  label,
}: {
  value: number
  label: string
}) {
  const clamped = Math.max(0, Math.min(100, value))
  return (
    <div className="sc-progress" aria-label={`${label} ${clamped}%`}>
      <div className="sc-progress__top">
        <span>{label}</span>
        <span>{clamped}%</span>
      </div>
      <div className="sc-progress__track" aria-hidden="true">
        <span className="sc-progress__fill" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  )
}

function HeroPreview({ onToast }: { onToast: (message: string) => void }) {
  const [stage, setStage] = useState<HeroStage>('collect')
  const [focusMode, setFocusMode] = useState(true)
  const [selectedDoc, setSelectedDoc] = useState('design-principles')
  const [activeTopic, setActiveTopic] = useState('设计系统')

  const heroDocs = [
    { id: 'design-principles', title: '设计原则与决策记录', meta: '12 页 · 今天更新' },
    { id: 'layout-guidelines', title: '多端布局与可访问性规范', meta: '8 页 · 昨天更新' },
    { id: 'retrieval-notes', title: '混合检索的评估笔记', meta: '24 页 · 3 天前' },
  ]

  return (
    <div className="sc-hero-preview" aria-label="Aperture 工作空间实时预览">
      <div className="sc-window">
        <div className="sc-window__bar">
          <span className="sc-window__dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="sc-window__title">Aperture / Design</span>
          <span className="sc-window__state">
            <span className="sc-status-dot" aria-hidden="true" />
            实时预览
          </span>
        </div>

        <div className="sc-window__body">
          <div className="sc-preview-head">
            <div>
              <span className="sc-overline">WORKSPACE</span>
              <h2>设计知识库</h2>
            </div>
            <span className="sc-pill sc-pill--positive">
              <span className="sc-status-dot" aria-hidden="true" />
              已同步
            </span>
          </div>

          <Tabs
            items={HERO_STAGES}
            value={stage}
            onChange={setStage}
            ariaLabel="知识流程"
            idPrefix="hero-stage"
          />

          <div
            key={stage}
            id="hero-stage-panel"
            className="sc-hero-stage"
            role="tabpanel"
            aria-labelledby={`hero-stage-tab-${stage}`}
            tabIndex={0}
          >
            {stage === 'collect' ? (
              <>
                <div className="sc-hero-docs">
                  {heroDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      className={`sc-hero-doc ${selectedDoc === doc.id ? 'is-selected' : ''}`}
                      aria-pressed={selectedDoc === doc.id}
                      onClick={() => {
                        setSelectedDoc(doc.id)
                        onToast(`已打开「${doc.title}」`)
                      }}
                    >
                      <span className="sc-hero-doc__icon">
                        <IconFileText size={17} />
                      </span>
                      <span className="sc-hero-doc__copy">
                        <strong>{doc.title}</strong>
                        <small>{doc.meta}</small>
                      </span>
                      <IconChevronRight size={15} />
                    </button>
                  ))}
                </div>
                <Progress value={72} label="本周整理进度" />
              </>
            ) : null}

            {stage === 'connect' ? (
              <div className="sc-connection">
                <div className="sc-connection__visual" aria-hidden="true">
                  <span className="sc-connection__line sc-connection__line--one" />
                  <span className="sc-connection__line sc-connection__line--two" />
                  <span className="sc-connection__line sc-connection__line--three" />
                  <span className="sc-connection__core">
                    <ApertureMark size={22} />
                  </span>
                  <span className="sc-connection__node sc-connection__node--one">组件</span>
                  <span className="sc-connection__node sc-connection__node--two">研究</span>
                  <span className="sc-connection__node sc-connection__node--three">指标</span>
                </div>
                <div className="sc-connection__related">
                  <span className="sc-caption">与「设计系统」最相关</span>
                  <div className="sc-chip-row">
                    {['设计系统', '可访问性', '组件规范'].map((topic) => (
                      <button
                        key={topic}
                        type="button"
                        className={`sc-chip ${activeTopic === topic ? 'is-selected' : ''}`}
                        aria-pressed={activeTopic === topic}
                        onClick={() => {
                          setActiveTopic(topic)
                          onToast(`已聚焦「${topic}」关联内容`)
                        }}
                      >
                        {topic}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {stage === 'answer' ? (
              <div className="sc-answer-card">
                <div className="sc-answer-card__question">
                  <span className="sc-answer-card__spark">
                    <IconSparkles size={17} />
                  </span>
                  <span>如何在桌面与移动端保持一致的层级？</span>
                </div>
                <p>
                  先定义语义化颜色与字号令牌，再让组件只引用令牌。布局按可用宽度重排，而不是按设备名切换；
                  桌面保留侧栏，窄屏收束为单一主任务。
                </p>
                <div className="sc-answer-card__sources">
                  <button type="button" onClick={() => onToast('已定位到 HIG · Layout')}>
                    HIG · Layout
                  </button>
                  <button type="button" onClick={() => onToast('已定位到 Design Tokens')}>
                    Design Tokens
                  </button>
                  <button
                    type="button"
                    className="sc-text-action"
                    onClick={() => onToast('已重新生成回答，并保留 3 条引用')}
                  >
                    <IconRefresh size={14} />
                    重新生成
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="sc-focus-row">
            <span className="sc-focus-row__icon">
              <IconFocus size={18} />
            </span>
            <Toggle
              compact
              label="专注视图"
              checked={focusMode}
              onChange={(checked) => {
                setFocusMode(checked)
                onToast(checked ? '专注视图已开启' : '专注视图已关闭')
              }}
            />
          </div>
        </div>
      </div>

      <div className="sc-float-card sc-float-card--sync">
        <span className="sc-float-card__icon">
          <IconLink size={16} />
        </span>
        <span>
          <strong>36 个概念</strong>
          <small>已在后台连接</small>
        </span>
      </div>

      <div className="sc-float-card sc-float-card--score">
        <span className="sc-score-ring" aria-hidden="true">
          <span>92</span>
        </span>
        <span>
          <strong>清晰度</strong>
          <small>{focusMode ? '专注模式中' : '标准视图'}</small>
        </span>
      </div>
    </div>
  )
}

function TypographyCard() {
  const [scale, setScale] = useState<TypeScale>('standard')

  return (
    <article className="sc-card sc-type-card">
      <CardHead
        overline="TYPE / 字体层级"
        title="用层级说话，不用装饰说话"
        description="系统字体优先，统一字重与灰度；正文始终大于辅助信息，标题通过尺寸和留白建立秩序。"
        aside={
          <SegmentedControl
            items={TYPE_SCALES}
            value={scale}
            onChange={setScale}
            ariaLabel="阅读字号"
          />
        }
      />

      <div className={`sc-type-specimen is-${scale}`}>
        <div className="sc-type-row sc-type-row--display">
          <span className="sc-type-row__meta">Display · 64 / 1.02</span>
          <span className="sc-type-row__sample">让知识，自然聚焦。</span>
        </div>
        <div className="sc-type-row sc-type-row--title">
          <span className="sc-type-row__meta">Title · 28 / 1.2</span>
          <span className="sc-type-row__sample">让资料找到彼此，让回答有据可循。</span>
        </div>
        <div className="sc-type-row sc-type-row--body">
          <span className="sc-type-row__meta">Body · 17 / 1.6</span>
          <span className="sc-type-row__sample">
            Aperture 将文档、对话与引用收束到同一条上下文里，让每一次回答都能回到原始段落。
          </span>
        </div>
        <div className="sc-type-row sc-type-row--caption">
          <span className="sc-type-row__meta">Caption · 13 / 1.45</span>
          <span className="sc-type-row__sample">最后同步 · 2 分钟前 · 3 个引用</span>
        </div>
      </div>

      <footer className="sc-card-footnote">
        <IconCommand size={15} />
        <span>系统字体栈 · SF Pro / PingFang SC / Segoe UI · 正文最小 13px</span>
      </footer>
    </article>
  )
}

function PaletteCard({
  appearance,
  copyText,
}: {
  appearance: 'light' | 'dark'
  copyText: (value: string, label: string) => void
}) {
  const [selectedId, setSelectedId] = useState('accent')
  const tokens = useMemo(
    () => PALETTE.map((token) => ({ ...token, hex: token[appearance] })),
    [appearance],
  )
  const selected = tokens.find((token) => token.id === selectedId) ?? tokens[0]
  const surface = tokens.find((token) => token.id === 'surface')?.hex ?? '#FFFFFF'
  const selectedIsBaseLayer = selected.id === 'canvas' || selected.id === 'surface'
  const selectedContrast = contrastRatio(selected.hex, surface)
  const checkColor = readableOn(selected.hex)

  return (
    <article className="sc-card sc-palette-card">
      <CardHead
        overline="COLOR / 色彩系统"
        title="少而准确的颜色"
        description="中性色承担结构，蓝色只留给主操作。所有色值都有浅色与深色变体，点击色板即可复制。"
        aside={
          <span className="sc-pill">
            {appearance === 'dark' ? <IconMoon size={14} /> : <IconSun size={14} />}
            {appearance === 'dark' ? '深色' : '浅色'}
          </span>
        }
      />

      <div className="sc-palette-grid">
        {tokens.map((token) => {
          const selectedToken = token.id === selectedId
          return (
            <button
              key={token.id}
              type="button"
              className={`sc-swatch ${selectedToken ? 'is-selected' : ''}`}
              aria-pressed={selectedToken}
              aria-label={`${token.name} ${token.hex}，点击复制`}
              onClick={() => {
                setSelectedId(token.id)
                copyText(token.hex, token.name)
              }}
            >
              <span
                className="sc-swatch__chip"
                style={{ background: token.hex, color: checkColor }}
              >
                {selectedToken ? <IconCheck size={17} /> : null}
              </span>
              <span className="sc-swatch__name">{token.role}</span>
              <span className="sc-swatch__hex">{token.hex}</span>
            </button>
          )
        })}
      </div>

      <div className="sc-palette-detail">
        <span className="sc-palette-detail__bar" style={{ background: selected.hex }} />
        <div className="sc-palette-detail__copy">
          <strong>
            {selected.name} · {selected.hex}
          </strong>
          <span>{selected.usage}</span>
        </div>
        <span className="sc-palette-detail__ratio">
          {selectedIsBaseLayer ? '基础层' : `对表面 ${formatRatio(selectedContrast)}`}
        </span>
        <button
          type="button"
          className="sc-icon-button"
          aria-label={`复制 ${selected.name} 色值`}
          title="复制色值"
          onClick={() => copyText(selected.hex, selected.name)}
        >
          <IconCopy size={16} />
        </button>
      </div>

      <div className="sc-token-scales">
        <div className="sc-token-scale">
          <div className="sc-token-scale__head">
            <span>SPACING</span>
            <span>间距 · 4pt 基线</span>
          </div>
          <div className="sc-spacing-scale" role="list" aria-label="间距令牌">
            {SPACING_TOKENS.map((token) => (
              <span
                key={token.value}
                className="sc-spacing-token"
                role="listitem"
                aria-label={`间距 ${token.label} 像素`}
              >
                <i style={{ width: `${token.value}px` }} />
                <small>{token.label}</small>
              </span>
            ))}
          </div>
        </div>

        <div className="sc-token-scale">
          <div className="sc-token-scale__head">
            <span>RADIUS</span>
            <span>圆角 · 由内到外</span>
          </div>
          <div className="sc-radius-scale" role="list" aria-label="圆角令牌">
            {RADIUS_TOKENS.map((token) => (
              <span
                key={token.value}
                className="sc-radius-token"
                role="listitem"
                aria-label={`圆角 ${token.label}`}
              >
                <i style={{ borderRadius: token.value === 999 ? '999px' : `${token.value}px` }} />
                <small>{token.label}</small>
              </span>
            ))}
          </div>
        </div>
      </div>
    </article>
  )
}

function ButtonsCard({ onToast }: { onToast: (message: string) => void }) {
  const [saving, setSaving] = useState(false)
  const [liked, setLiked] = useState(false)

  useEffect(() => {
    if (!saving) return
    const timer = window.setTimeout(() => {
      setSaving(false)
      onToast('更改已保存到设计知识库')
    }, 900)
    return () => window.clearTimeout(timer)
  }, [saving, onToast])

  return (
    <article className="sc-card">
      <CardHead
        overline="BUTTONS / 按钮"
        title="每个动作，都有明确反馈"
        description="主操作只有一个；其余动作降低视觉权重。按下、加载、禁用与收藏状态都可见，也都能用键盘触发。"
      />

      <div className="sc-button-showcase">
        <div className="sc-button-row">
          <button
            type="button"
            className="sc-btn sc-btn--primary"
            disabled={saving}
            aria-busy={saving}
            onClick={() => setSaving(true)}
          >
            {saving ? <span className="sc-spinner" aria-hidden="true" /> : null}
            {saving ? '正在保存…' : '保存更改'}
          </button>
          <button
            type="button"
            className="sc-btn sc-btn--secondary"
            onClick={() => onToast('预览已生成，可继续编辑')}
          >
            <IconArrowUpRight size={16} />
            预览
          </button>
          <button
            type="button"
            className="sc-btn sc-btn--plain"
            onClick={() => onToast('已打开帮助文档')}
          >
            了解详情
          </button>
        </div>

        <div className="sc-button-row sc-button-row--secondary">
          <button
            type="button"
            className={`sc-icon-button ${liked ? 'is-liked' : ''}`}
            aria-label={liked ? '取消收藏' : '添加收藏'}
            aria-pressed={liked}
            title={liked ? '取消收藏' : '添加收藏'}
            onClick={() => {
              setLiked((current) => !current)
              onToast(liked ? '已取消收藏' : '已添加到收藏')
            }}
          >
            <IconHeart size={18} />
          </button>
          <button
            type="button"
            className="sc-icon-button"
            aria-label="分享空间"
            title="分享空间"
            onClick={() => onToast('分享链接已复制')}
          >
            <IconShare size={18} />
          </button>
          <button type="button" className="sc-btn sc-btn--secondary" disabled>
            不可用
          </button>
          <button
            type="button"
            className="sc-btn sc-btn--danger-soft"
            onClick={() => onToast('演示环境不会执行删除')}
          >
            删除
          </button>
        </div>
      </div>

      <div className="sc-inline-note">
        <IconInfo size={15} />
        <span>按钮命中区：桌面 ≥ 36px，触屏 ≥ 44px；图标按钮始终提供文字标签。</span>
      </div>
    </article>
  )
}

function FeatureVisual({
  stage,
  onToast,
}: {
  stage: FeatureStage
  onToast: (message: string) => void
}) {
  if (stage === 'capture') {
    return (
      <div className="sc-capture-visual">
        <div className="sc-capture-stack">
          <div className="sc-stack-doc sc-stack-doc--back">
            <span>RESEARCH NOTE</span>
          </div>
          <div className="sc-stack-doc sc-stack-doc--middle">
            <span>DESIGN SYSTEM</span>
          </div>
          <div className="sc-stack-doc sc-stack-doc--front">
            <div className="sc-stack-doc__head">
              <span className="sc-mini-icon">
                <IconInbox size={17} />
              </span>
              <span className="sc-mini-badge">待整理 6</span>
            </div>
            <strong>把噪音留在入口</strong>
            <p>标题、作者、版本与引用关系已提取。</p>
            <div className="sc-stack-lines" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
        <Progress value={84} label="自动整理完成度" />
      </div>
    )
  }

  if (stage === 'connect') {
    return (
      <div className="sc-connect-visual">
        <div className="sc-network-map">
          <svg viewBox="0 0 360 220" aria-hidden="true">
            <path d="M180 110 72 58M180 110 288 50M180 110 96 176M180 110 282 172" />
            <circle cx="180" cy="110" r="4" />
            <circle cx="72" cy="58" r="4" />
            <circle cx="288" cy="50" r="4" />
            <circle cx="96" cy="176" r="4" />
            <circle cx="282" cy="172" r="4" />
          </svg>
          <span className="sc-network-node sc-network-node--center">
            <ApertureMark size={19} />
            设计系统
          </span>
          <span className="sc-network-node sc-network-node--one">Component</span>
          <span className="sc-network-node sc-network-node--two">Accessibility</span>
          <span className="sc-network-node sc-network-node--three">Research</span>
          <span className="sc-network-node sc-network-node--four">Metrics</span>
        </div>
        <div className="sc-network-meta">
          <span>24 条语义关联</span>
          <button type="button" className="sc-text-action" onClick={() => onToast('关联图谱已展开')}>
            查看图谱
            <IconArrowUpRight size={14} />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="sc-answer-visual">
      <div className="sc-answer-visual__head">
        <span className="sc-mini-icon sc-mini-icon--accent">
          <IconSparkles size={17} />
        </span>
        <span>有据可循的回答</span>
        <span className="sc-mini-badge sc-mini-badge--positive">3 条引用</span>
      </div>
      <blockquote>
        “先建立语义化令牌，再让组件引用令牌；跨端差异交给布局，而不是复制一套颜色。”
      </blockquote>
      <div className="sc-answer-visual__sources">
        <button type="button" onClick={() => onToast('已定位到 HIG · Color')}>
          HIG · Color
        </button>
        <button type="button" onClick={() => onToast('已定位到 Design Tokens')}>
          Design Tokens
        </button>
      </div>
      <div className="sc-answer-visual__footer">
        <span>答案保留原文上下文</span>
        <button type="button" className="sc-text-action" onClick={() => onToast('回答来源已展开')}>
          查看来源
          <IconChevronRight size={14} />
        </button>
      </div>
    </div>
  )
}

function FeatureCard({ onToast }: { onToast: (message: string) => void }) {
  const [stage, setStage] = useState<FeatureStage>('capture')
  const current = FEATURE_STAGES.find((item) => item.id === stage) ?? FEATURE_STAGES[0]

  return (
    <article className="sc-card sc-feature-card">
      <div className="sc-feature-card__head">
        <CardHead
          overline="CARDS / 卡片切换"
          title="一张卡，只讲清一件事"
          description="切换流程时保留上下文；视觉与文案同步变化，而不是只换一个标题。"
        />
        <Tabs
          items={FEATURE_STAGES.map((item) => ({ id: item.id, label: item.label }))}
          value={stage}
          onChange={setStage}
          ariaLabel="知识流程卡片"
          idPrefix="feature-stage"
          className="sc-tabs--compact"
        />
      </div>

      <div
        key={current.id}
        id="feature-stage-panel"
        className="sc-feature-panel"
        role="tabpanel"
        aria-labelledby={`feature-stage-tab-${current.id}`}
        tabIndex={0}
      >
        <div className="sc-feature-panel__copy">
          <span className="sc-feature-index">{current.index}</span>
          <h4>{current.title}</h4>
          <p>{current.copy}</p>
          <ul>
            {current.bullets.map((bullet) => (
              <li key={bullet}>
                <span className="sc-check-dot">
                  <IconCheck size={12} />
                </span>
                {bullet}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="sc-text-action"
            onClick={() => onToast(`${current.action}已展开`)}
          >
            {current.action}
            <IconArrowRight size={15} />
          </button>
        </div>
        <div className="sc-feature-panel__visual">
          <FeatureVisual stage={stage} onToast={onToast} />
        </div>
      </div>
    </article>
  )
}

function InputsCard({ onToast }: { onToast: (message: string) => void }) {
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({})
  const nameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const formId = useId()
  const resultsId = `${formId}-results`

  const normalizedQuery = query.trim().toLowerCase()
  const visibleDocs = useMemo(() => {
    if (!normalizedQuery) return SAMPLE_DOCS.slice(0, 3)
    return SAMPLE_DOCS.filter((doc) =>
      `${doc.title} ${doc.tag} ${doc.body}`.toLowerCase().includes(normalizedQuery),
    )
  }, [normalizedQuery])

  const handleInvite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextErrors: typeof errors = {}
    if (!name.trim()) nextErrors.name = '请输入成员姓名'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = '请输入有效的邮箱地址'
    }
    setErrors(nextErrors)
    if (nextErrors.name) {
      nameRef.current?.focus()
      return
    }
    if (nextErrors.email) {
      emailRef.current?.focus()
      return
    }
    onToast(`邀请已发送至 ${email.trim()}`)
    setName('')
    setEmail('')
    setNote('')
  }

  return (
    <article className="sc-card sc-inputs-card">
      <CardHead
        overline="INPUTS / 输入框"
        title="输入时，保持安静和确定"
        description="标签可见、占位符只做补充；错误就地出现，搜索在输入时即时反馈。"
      />

      <div className="sc-input-section">
        <div className="sc-field">
          <label className="sc-field__label" htmlFor={`${formId}-search`}>
            搜索知识
          </label>
          <span className="sc-search-field">
            <IconSearch size={18} />
            <input
              id={`${formId}-search`}
              type="search"
              value={query}
              placeholder="搜索标题、标签或正文"
              autoComplete="off"
              aria-controls={resultsId}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query ? (
              <button
                type="button"
                className="sc-search-field__clear"
                aria-label="清空搜索"
                onClick={() => setQuery('')}
              >
                <IconClose size={15} />
              </button>
            ) : null}
          </span>
        </div>

        <div className="sc-search-meta" aria-live="polite">
          <span>{normalizedQuery ? `找到 ${visibleDocs.length} 条结果` : '最近打开'}</span>
          <span>支持标题、标签与正文</span>
        </div>

        <div className="sc-search-results" id={resultsId}>
          {visibleDocs.length ? (
            visibleDocs.map((doc) => (
              <button
                key={doc.id}
                type="button"
                className="sc-search-result"
                onClick={() => onToast(`已打开「${doc.title}」`)}
              >
                <span className="sc-search-result__icon">
                  <IconFileText size={17} />
                </span>
                <span className="sc-search-result__copy">
                  <strong>{doc.title}</strong>
                  <small>
                    {doc.tag} · {doc.meta}
                  </small>
                </span>
                <IconChevronRight size={15} />
              </button>
            ))
          ) : (
            <div className="sc-empty-state">
              <IconSearch size={20} />
              <span>没有匹配结果，试试更短的关键词。</span>
            </div>
          )}
        </div>
      </div>

      <div className="sc-card-divider" />

      <form className="sc-invite-form" onSubmit={handleInvite} noValidate>
        <div className="sc-form-heading">
          <span className="sc-overline">INVITE / 邀请成员</span>
          <span>把知识空间分享给需要的人</span>
        </div>
        <div className="sc-form-grid">
          <label className="sc-field" htmlFor={`${formId}-name`}>
            <span className="sc-field__label">成员姓名</span>
            <input
              ref={nameRef}
              id={`${formId}-name`}
              type="text"
              value={name}
              placeholder="例如：林舟"
              autoComplete="name"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? `${formId}-name-error` : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (errors.name) setErrors((current) => ({ ...current, name: undefined }))
              }}
            />
            {errors.name ? (
              <span className="sc-field__error" id={`${formId}-name-error`} role="alert">
                {errors.name}
              </span>
            ) : null}
          </label>

          <label className="sc-field" htmlFor={`${formId}-email`}>
            <span className="sc-field__label">邮箱</span>
            <input
              ref={emailRef}
              id={`${formId}-email`}
              type="email"
              value={email}
              placeholder="name@company.com"
              autoComplete="email"
              inputMode="email"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? `${formId}-email-error` : undefined}
              onChange={(event) => {
                setEmail(event.target.value)
                if (errors.email) setErrors((current) => ({ ...current, email: undefined }))
              }}
            />
            {errors.email ? (
              <span className="sc-field__error" id={`${formId}-email-error`} role="alert">
                {errors.email}
              </span>
            ) : null}
          </label>
        </div>

        <label className="sc-field" htmlFor={`${formId}-note`}>
          <span className="sc-field__label">附言 <span className="sc-label-optional">可选</span></span>
          <textarea
            id={`${formId}-note`}
            value={note}
            rows={3}
            placeholder="补充一句为什么邀请对方"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        <div className="sc-form-actions">
          <span>邀请后可在成员管理中调整权限。</span>
          <button type="submit" className="sc-btn sc-btn--primary">
            发送邀请
          </button>
        </div>
      </form>
    </article>
  )
}

function ControlsCard({
  reducedMotion,
  onReducedMotionChange,
}: {
  reducedMotion: boolean
  onReducedMotionChange: (value: boolean) => void
}) {
  const [citations, setCitations] = useState(true)
  const [weeklyDigest, setWeeklyDigest] = useState(false)
  const [focusLevel, setFocusLevel] = useState(68)
  const [reviewCount, setReviewCount] = useState(4)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const sliderId = useId()
  const tooltipId = useId()
  const sliderStyle = {
    '--sc-range-value': `${focusLevel}%`,
  } as CSSProperties

  return (
    <article className="sc-card sc-controls-card">
      <CardHead
        overline="CONTROLS / 控件"
        title="状态清楚，操作可控"
        description="开关、滑杆与步进器都保留原生语义，键盘和触屏都能精确操作。"
      />

      <div className="sc-toggle-list">
        <Toggle
          label="减少动态效果"
          description="立即关闭全页位移与缩放"
          checked={reducedMotion}
          onChange={onReducedMotionChange}
        />
        <Toggle
          label="自动引用来源"
          description="回答时保留可定位的原文段落"
          checked={citations}
          onChange={setCitations}
        />
        <Toggle
          label="每周摘要"
          description="周一早上发送知识库变化"
          checked={weeklyDigest}
          onChange={setWeeklyDigest}
        />
      </div>

      <div className="sc-card-divider" />

      <div className="sc-slider-block">
        <div className="sc-control-line">
          <label htmlFor={sliderId}>聚焦强度</label>
          <output htmlFor={sliderId}>{focusLevel}%</output>
        </div>
        <input
          id={sliderId}
          type="range"
          min="20"
          max="100"
          value={focusLevel}
          style={sliderStyle}
          onChange={(event) => setFocusLevel(Number(event.target.value))}
        />
        <div className="sc-slider-caption">
          <span>更多上下文</span>
          <span>更聚焦</span>
        </div>
      </div>

      <div className="sc-step-row">
        <div>
          <span className="sc-step-label">每日回顾</span>
          <span className="sc-step-description">每天保留 {reviewCount} 个知识片段</span>
        </div>
        <div className="sc-stepper" role="group" aria-label="每日回顾数量">
          <button
            type="button"
            aria-label="减少每日回顾数量"
            disabled={reviewCount <= 1}
            onClick={() => setReviewCount((count) => Math.max(1, count - 1))}
          >
            <IconMinus size={16} />
          </button>
          <span aria-live="polite">{reviewCount}</span>
          <button
            type="button"
            aria-label="增加每日回顾数量"
            disabled={reviewCount >= 9}
            onClick={() => setReviewCount((count) => Math.min(9, count + 1))}
          >
            <IconPlus size={16} />
          </button>
        </div>
      </div>

      <div className="sc-tooltip-row">
        <span>数据保留策略</span>
        <span className="sc-tooltip-wrap">
          <button
            type="button"
            className="sc-icon-button sc-icon-button--small"
            aria-label="查看数据保留策略说明"
            aria-describedby={tooltipId}
            onMouseEnter={() => setTooltipOpen(true)}
            onMouseLeave={() => setTooltipOpen(false)}
            onFocus={() => setTooltipOpen(true)}
            onBlur={() => setTooltipOpen(false)}
            onClick={() => setTooltipOpen((current) => !current)}
          >
            <IconInfo size={16} />
          </button>
          <span
            id={tooltipId}
            role="tooltip"
            className={`sc-tooltip ${tooltipOpen ? 'is-open' : ''}`}
          >
            工作空间删除后 30 天内可恢复；原文引用不会用于训练。
          </span>
        </span>
      </div>
    </article>
  )
}

function MenuCard({ onToast }: { onToast: (message: string) => void }) {
  return (
    <article className="sc-card sc-menu-card">
      <CardHead
        overline="MENUS / 菜单"
        title="把低频动作收起来"
        description="菜单项按风险分组，删除与常用操作分开；方向键、Home / End 与 Esc 都可操作。"
      />

      <div className="sc-menu-demo">
        <div className="sc-space-row">
          <span className="sc-space-row__mark">
            <ApertureMark size={19} />
          </span>
          <span className="sc-space-row__copy">
            <strong>设计知识库</strong>
            <small>128 篇资料 · 12 位成员</small>
          </span>
          <span className="sc-pill">团队</span>
        </div>
        <ShowcaseMenu onAction={onToast} />
      </div>

      <div className="sc-keyboard-hints">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          移动
        </span>
        <span>
          <kbd>Enter</kbd>
          选择
        </span>
        <span>
          <kbd>Esc</kbd>
          关闭
        </span>
      </div>
    </article>
  )
}

function IconsCard() {
  const [selectedId, setSelectedId] = useState('search')
  const selected = ICON_LIBRARY.find((item) => item.id === selectedId) ?? ICON_LIBRARY[0]
  const SelectedIcon = selected.Icon

  return (
    <article className="sc-card sc-icons-card">
      <CardHead
        overline="ICONS / 图标"
        title="同一套线宽与节奏"
        description="24px 网格、1.7px 线宽、圆角端点。图标永远与文字标签或可访问名称成对出现。"
        aside={
          <span className="sc-icon-spec">
            24
            <small>grid</small>
          </span>
        }
      />

      <div className="sc-icon-grid" role="group" aria-label="图标库">
        {ICON_LIBRARY.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={`sc-icon-tile ${selectedId === id ? 'is-selected' : ''}`}
            aria-pressed={selectedId === id}
            aria-label={`选择 ${label} 图标`}
            onClick={() => setSelectedId(id)}
          >
            <Icon size={22} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="sc-icon-detail">
        <span className="sc-icon-detail__preview">
          <SelectedIcon size={28} />
        </span>
        <span className="sc-icon-detail__copy">
          <strong>{selected.label}</strong>
          <small>
            {selected.usage} · 1.7px stroke
          </small>
        </span>
        <code>Icon{selected.label}</code>
      </div>
    </article>
  )
}

function InteractionLab({
  onOpenDialog,
  onToast,
}: {
  onOpenDialog: () => void
  onToast: (message: string) => void
}) {
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!loading) return
    const timer = window.setTimeout(() => {
      setLoading(false)
      onToast('同步完成，3 份资料已加入知识库')
    }, 1400)
    return () => window.clearTimeout(timer)
  }, [loading, onToast])

  return (
    <div className="sc-split-grid">
      <article className="sc-card sc-dialog-card">
        <div className="sc-dialog-card__glow" aria-hidden="true" />
        <span className="sc-dialog-card__mark">
          <ApertureMark size={26} />
        </span>
        <span className="sc-overline">MODAL / 弹窗</span>
        <h3>为一个明确任务，暂时收起世界。</h3>
        <p>弹窗使用原生 dialog：焦点进入、Esc 关闭、关闭后回到触发按钮。它只做一件事。</p>
        <div className="sc-dialog-card__actions">
          <button type="button" className="sc-btn sc-btn--primary" onClick={onOpenDialog}>
            <IconPlus size={16} />
            创建工作空间
          </button>
          <span className="sc-dialog-card__hint">
            <IconLock size={14} />
            可随时取消
          </span>
        </div>
      </article>

      <article className="sc-card sc-feedback-card">
        <CardHead
          overline="FEEDBACK / 反馈"
          title="动作之后，给出结果"
          description="短暂反馈与加载状态不阻塞阅读；重要结果使用明确文字，不依赖颜色或动画。"
        />
        <div className="sc-feedback-actions">
          <button
            type="button"
            className="sc-btn sc-btn--secondary"
            onClick={() => onToast('已保存到设计知识库')}
          >
            <IconCheck size={16} />
            显示成功通知
          </button>
          <button
            type="button"
            className="sc-btn sc-btn--secondary"
            disabled={loading}
            aria-busy={loading}
            onClick={() => setLoading(true)}
          >
            {loading ? <span className="sc-spinner" aria-hidden="true" /> : <IconZap size={16} />}
            {loading ? '正在同步…' : '模拟加载'}
          </button>
        </div>
        <div className="sc-status-list">
          <span className="sc-status-item">
            <span className="sc-status-dot sc-status-dot--positive" aria-hidden="true" />
            已同步 · 刚刚
          </span>
          <span className="sc-status-item">
            <IconBell size={15} />
            每周摘要已开启
          </span>
          <span className="sc-status-item">
            <IconKeyboard size={15} />
            所有动作可用键盘完成
          </span>
        </div>
      </article>
    </div>
  )
}

function PrinciplesAccordion() {
  const [openId, setOpenId] = useState<string>('accessibility')

  return (
    <article className="sc-card sc-principles">
      <CardHead
        overline="HIG / 设计审查"
        title="把规范落到可检查的细节"
        description="展开查看本次 Showcase 遵循的四个关键约束。它们同时是可回归的验收项。"
      />
      <div className="sc-accordion">
        {PRINCIPLES.map((principle, index) => {
          const expanded = openId === principle.id
          const panelId = `principle-panel-${principle.id}`
          const buttonId = `principle-button-${principle.id}`
          return (
            <div key={principle.id} className={`sc-accordion__item ${expanded ? 'is-open' : ''}`}>
              <button
                id={buttonId}
                type="button"
                className="sc-accordion__trigger"
                aria-expanded={expanded}
                aria-controls={panelId}
                onClick={() => setOpenId(expanded ? '' : principle.id)}
              >
                <span className="sc-accordion__index">0{index + 1}</span>
                <span className="sc-accordion__title">
                  <strong>{principle.title}</strong>
                  <small>{principle.kicker}</small>
                </span>
                <span className="sc-accordion__chevron" aria-hidden="true">
                  <IconChevronDown size={18} />
                </span>
              </button>
              <div
                id={panelId}
                className="sc-accordion__panel"
                role="region"
                aria-labelledby={buttonId}
                hidden={!expanded}
              >
                <p>{principle.body}</p>
              </div>
            </div>
          )
        })}
      </div>
    </article>
  )
}

function ComparisonSection({ onToast }: { onToast: (message: string) => void }) {
  const [mode, setMode] = useState<CompareMode>('after')
  const [query, setQuery] = useState('')
  const [syncEnabled, setSyncEnabled] = useState(true)
  const [selectedDoc, setSelectedDoc] = useState('brief')
  const [saved, setSaved] = useState(false)

  const normalizedQuery = query.trim().toLowerCase()
  const docs = COMPARE_DOCUMENTS.filter((doc) =>
    `${doc.title} ${doc.type}`.toLowerCase().includes(normalizedQuery),
  )
  const beforeContrast = contrastRatio('#94A3B8', '#FFFFFF')
  const afterContrast = contrastRatio('#68686D', '#FFFFFF')
  const selectedDocument =
    COMPARE_DOCUMENTS.find((doc) => doc.id === selectedDoc) ?? COMPARE_DOCUMENTS[0]

  return (
    <section id="compare" className="sc-section" aria-labelledby="compare-title">
      <div className="sc-container">
        <SectionIntro
          index="05"
          eyebrow="BEFORE / AFTER"
          title={<span id="compare-title">同一内容，两种设计结果。</span>}
          copy="不是换一套颜色，而是减少噪音、恢复层级、扩大可操作区域。切换后，示例中的搜索、同步开关与保存动作仍然可用。"
          aside={
            <SegmentedControl
              items={COMPARE_OPTIONS}
              value={mode}
              onChange={setMode}
              ariaLabel="效果对比模式"
              className="sc-segmented--large"
            />
          }
        />

        <div className="sc-compare-layout">
          <div className="sc-compare-stage">
            <div className="sc-compare-stage__bar">
              <span className={`sc-compare-badge is-${mode}`}>
                {mode === 'after' ? 'Apple HIG 优化后' : '问题版本示意'}
              </span>
              <span className="sc-compare-stage__caption">
                {mode === 'after' ? '一个主操作 · 清晰层级 · 安静留白' : '低对比 · 小目标 · 多个抢眼动作'}
              </span>
            </div>

            <div className="sc-compare-canvas" data-variant={mode}>
              <div className="sc-demo">
                <header className="sc-demo__topbar">
                  <span className="sc-demo__brand">
                    <span className="sc-demo__mark">A</span>
                    <span>Aperture</span>
                  </span>
                  <label className="sc-demo__search">
                    <IconSearch size={16} />
                    <input
                      type="search"
                      value={query}
                      aria-label="搜索对比示例知识"
                      placeholder="搜索资料"
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="sc-demo__avatar"
                    aria-label="打开账户菜单"
                    onClick={() => onToast('示例账户菜单已打开')}
                  >
                    L
                  </button>
                </header>

                <div className="sc-demo__body">
                  <aside className="sc-demo__sidebar" aria-label="示例知识空间">
                    <span className="sc-demo__side-title">设计知识库</span>
                    <span className="sc-demo__side-item is-active">全部资料</span>
                    <span className="sc-demo__side-item">最近更新</span>
                    <span className="sc-demo__side-item">收藏</span>
                    <span className="sc-demo__side-item">共享给我</span>
                  </aside>

                  <div className="sc-demo__main">
                    <div className="sc-demo__heading">
                      <div>
                        <span className="sc-demo__eyebrow">DESIGN KNOWLEDGE</span>
                        <h3>今日知识工作台</h3>
                      </div>
                      <span className="sc-demo__metric">
                        <strong>12</strong>
                        <small>待回顾</small>
                      </span>
                    </div>

                    <div className="sc-demo__content">
                      <div className="sc-demo__list">
                        {docs.length ? (
                          docs.map((doc) => (
                            <button
                              key={doc.id}
                              type="button"
                              className={`sc-demo__doc ${selectedDoc === doc.id ? 'is-selected' : ''}`}
                              aria-pressed={selectedDoc === doc.id}
                              onClick={() => {
                                setSelectedDoc(doc.id)
                                setSaved(false)
                              }}
                            >
                              <span className="sc-demo__doc-icon">
                                <IconFileText size={16} />
                              </span>
                              <span>
                                <strong>{doc.title}</strong>
                                <small>
                                  {doc.type} · {doc.updated}
                                </small>
                              </span>
                              <IconChevronRight size={14} />
                            </button>
                          ))
                        ) : (
                          <span className="sc-demo__empty">没有匹配结果</span>
                        )}
                      </div>

                      <div className="sc-demo__focus">
                        <span className="sc-demo__focus-kicker">当前选中</span>
                        <h4>{selectedDocument.title}</h4>
                        <p>把分散的决策、研究与指标收进同一条上下文，让下一次回答更快抵达依据。</p>
                        <div className="sc-demo__toggle-row">
                          <span>自动同步</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={syncEnabled}
                            aria-label="自动同步"
                            className={`sc-demo__switch ${syncEnabled ? 'is-on' : ''}`}
                            onClick={() => setSyncEnabled((current) => !current)}
                          >
                            <span className="sc-demo__switch-track">
                              <span />
                            </span>
                          </button>
                        </div>
                        <div className="sc-demo__progress">
                          <span style={{ width: syncEnabled ? '76%' : '38%' }} />
                        </div>
                        <div className="sc-demo__actions">
                          {mode === 'before' ? (
                            <button
                              type="button"
                              className="sc-demo__action sc-demo__action--minor"
                              onClick={() => onToast('示例：更多动作')}
                            >
                              更多
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="sc-demo__action sc-demo__action--secondary"
                            onClick={() => onToast('示例：分享链接已复制')}
                          >
                            分享
                          </button>
                          <button
                            type="button"
                            className="sc-demo__action sc-demo__action--primary"
                            onClick={() => {
                              setSaved(true)
                              onToast(`${selectedDocument.title} 已保存`)
                            }}
                          >
                            {saved ? '已保存' : '保存更改'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside className="sc-compare-notes" aria-label="对比说明">
            <div className="sc-compare-note">
              <span className="sc-compare-note__label">次要文字对比度</span>
              <div className="sc-compare-note__values">
                <span className={mode === 'before' ? 'is-current' : ''}>
                  {formatRatio(beforeContrast)}
                </span>
                <IconArrowRight size={16} />
                <span className={mode === 'after' ? 'is-current' : ''}>
                  {formatRatio(afterContrast)}
                </span>
              </div>
              <span className="sc-compare-note__hint">示例值 · 白底</span>
            </div>

            <div className="sc-compare-note">
              <span className="sc-compare-note__label">主要操作数量</span>
              <div className="sc-compare-note__values">
                <span className={mode === 'before' ? 'is-current' : ''}>3</span>
                <IconArrowRight size={16} />
                <span className={mode === 'after' ? 'is-current' : ''}>1</span>
              </div>
              <span className="sc-compare-note__hint">聚焦一个动作，其余降权</span>
            </div>

            <div className="sc-compare-note">
              <span className="sc-compare-note__label">按钮命中高度</span>
              <div className="sc-compare-note__values">
                <span className={mode === 'before' ? 'is-current' : ''}>30px</span>
                <IconArrowRight size={16} />
                <span className={mode === 'after' ? 'is-current' : ''}>44px</span>
              </div>
              <span className="sc-compare-note__hint">触屏可准确点中</span>
            </div>

            <div className="sc-compare-note sc-compare-note--summary">
              <IconSparkles size={18} />
              <p>
                {mode === 'after'
                  ? '优化后的界面只保留一个蓝色主操作，用留白和字重建立层级，减少同时争抢注意力的元素。'
                  : '问题版本把边框、渐变、阴影和多个彩色按钮同时放在一屏，用户需要反复辨认下一步。'}
              </p>
            </div>
          </aside>
        </div>
      </div>
    </section>
  )
}

export default function ShowcasePage() {
  const { resolved, setMode } = useTheme()
  const navigate = useNavigate()
  const [activeSection, setActiveSection] = useState<SectionId>('overview')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(systemReducedMotion)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [workspaceVisibility, setWorkspaceVisibility] = useState<'team' | 'private'>('team')
  const [workspaceError, setWorkspaceError] = useState('')
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const toastTimerRef = useRef<number | null>(null)
  const toastIdRef = useRef(0)
  const mainRef = useRef<HTMLElement>(null)
  const mobilePanelRef = useRef<HTMLDivElement>(null)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const workspaceInputRef = useRef<HTMLInputElement>(null)

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
      toastTimerRef.current = null
    }
    setToast(null)
  }, [])

  const announce = useCallback((message: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastIdRef.current += 1
    setToast({ id: toastIdRef.current, message })
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, 4500)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Aperture · Apple Design Showcase'
    return () => {
      document.title = previousTitle
    }
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    let frame = 0

    const syncActiveSection = () => {
      frame = 0
      const marker = window.innerHeight * 0.36
      let nextSection: SectionId = NAV_SECTIONS[0].id

      NAV_SECTIONS.forEach((section) => {
        const element = document.getElementById(section.id)
        if (element && element.getBoundingClientRect().top <= marker) {
          nextSection = section.id
        }
      })

      const documentHeight = document.documentElement.scrollHeight
      if (window.scrollY + window.innerHeight >= documentHeight - 4) {
        nextSection = NAV_SECTIONS[NAV_SECTIONS.length - 1].id
      }

      setActiveSection(nextSection)
    }

    const requestSync = () => {
      if (frame) return
      frame = window.requestAnimationFrame(syncActiveSection)
    }

    syncActiveSection()
    window.addEventListener('scroll', requestSync, { passive: true })
    window.addEventListener('resize', requestSync)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', requestSync)
      window.removeEventListener('resize', requestSync)
    }
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false)
    window.requestAnimationFrame(() => menuToggleRef.current?.focus())
  }, [])

  useEffect(() => {
    if (!mobileNavOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const frame = window.requestAnimationFrame(() => {
      mobilePanelRef.current?.querySelector<HTMLElement>('button')?.focus()
    })

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMobileNav()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        mobilePanelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0)
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(frame)
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileNavOpen, closeMobileNav])

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 861px)')
    const onChange = () => {
      if (wide.matches) setMobileNavOpen(false)
    }
    wide.addEventListener('change', onChange)
    return () => wide.removeEventListener('change', onChange)
  }, [])

  const scrollToSection = useCallback(
    (sectionId: SectionId) => {
      setMobileNavOpen(false)
      window.requestAnimationFrame(() => {
        document.getElementById(sectionId)?.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'start',
        })
      })
    },
    [reducedMotion],
  )

  const copyText = useCallback(
    (value: string, label: string) => {
      const copy = async () => {
        try {
          if (!navigator.clipboard) throw new Error('clipboard unavailable')
          await navigator.clipboard.writeText(value)
          announce(`已复制${label}：${value}`)
        } catch {
          announce(`${label}：${value}`)
        }
      }
      void copy()
    },
    [announce],
  )

  const closeDialog = useCallback(() => {
    setDialogOpen(false)
    setWorkspaceName('')
    setWorkspaceVisibility('team')
    setWorkspaceError('')
  }, [])

  const handleCreateWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = workspaceName.trim()
    if (!name) {
      setWorkspaceError('请输入工作空间名称')
      workspaceInputRef.current?.focus()
      return
    }
    announce(`已创建「${name}」工作空间`)
    setDialogOpen(false)
    setWorkspaceName('')
    setWorkspaceVisibility('team')
    setWorkspaceError('')
  }

  return (
    <div
      className="ui-showcase"
      data-motion={reducedMotion ? 'reduced' : 'full'}
      data-showcase-theme={resolved}
    >
      <button
        type="button"
        className="sc-skip"
        onClick={() => {
          mainRef.current?.focus()
        }}
      >
        跳至主要内容
      </button>

      <header className="sc-header">
        <div className={`sc-nav ${scrolled || mobileNavOpen ? 'is-scrolled' : ''}`}>
          <button
            type="button"
            className="sc-brand"
            aria-label="Aperture，回到顶部"
            onClick={() => scrollToSection('overview')}
          >
            <span className="sc-brand__mark">
              <ApertureMark size={19} />
            </span>
            <span className="sc-brand__name">Aperture</span>
            <span className="sc-brand__edition">HIG 2026</span>
          </button>

          <nav className="sc-nav__links" aria-label="页面章节">
            {NAV_SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                className={activeSection === section.id ? 'is-active' : ''}
                aria-current={activeSection === section.id ? 'location' : undefined}
                onClick={() => scrollToSection(section.id)}
              >
                {section.label}
              </button>
            ))}
          </nav>

          <div className="sc-nav__actions">
            <span className="sc-nav__meta">Apple Design Language</span>
            <button
              type="button"
              role="switch"
              aria-checked={resolved === 'dark'}
              aria-label={`深色模式，当前${resolved === 'dark' ? '开启' : '关闭'}`}
              className="sc-theme-toggle"
              onClick={() => setMode(resolved === 'dark' ? 'light' : 'dark')}
            >
              <span className="sc-theme-toggle__icons" aria-hidden="true">
                <span className={resolved === 'light' ? 'is-active' : ''}>
                  <IconSun size={15} />
                </span>
                <span className={resolved === 'dark' ? 'is-active' : ''}>
                  <IconMoon size={15} />
                </span>
              </span>
              <span className="sc-theme-toggle__label">
                {resolved === 'dark' ? '深色' : '浅色'}
              </span>
            </button>
            <button
              ref={menuToggleRef}
              type="button"
              className="sc-icon-button sc-mobile-menu-button"
              aria-label={mobileNavOpen ? '关闭导航菜单' : '打开导航菜单'}
              aria-expanded={mobileNavOpen}
              aria-controls="showcase-mobile-navigation"
              onClick={() => setMobileNavOpen((current) => !current)}
            >
              {mobileNavOpen ? <IconClose size={19} /> : <IconMenu size={19} />}
            </button>
          </div>
        </div>
      </header>

      {mobileNavOpen ? (
        <>
          <button
            type="button"
            className="sc-mobile-backdrop"
            aria-label="关闭导航菜单"
            tabIndex={-1}
            onClick={closeMobileNav}
          />
          <div
            id="showcase-mobile-navigation"
            ref={mobilePanelRef}
            className="sc-mobile-nav"
            role="dialog"
            aria-modal="true"
            aria-label="页面导航"
          >
            <div className="sc-mobile-nav__head">
              <span className="sc-overline">浏览 SHOWCASE</span>
              <button
                type="button"
                className="sc-icon-button"
                aria-label="关闭导航菜单"
                onClick={closeMobileNav}
              >
                <IconClose size={18} />
              </button>
            </div>
            <nav className="sc-mobile-nav__links" aria-label="移动端页面章节">
              {NAV_SECTIONS.map((section, index) => (
                <button
                  key={section.id}
                  type="button"
                  className={activeSection === section.id ? 'is-active' : ''}
                  aria-current={activeSection === section.id ? 'location' : undefined}
                  onClick={() => scrollToSection(section.id)}
                >
                  <span>0{index + 1}</span>
                  {section.label}
                  <IconArrowRight size={17} />
                </button>
              ))}
            </nav>
            <div className="sc-mobile-nav__foot">
              <span>Aperture · Apple HIG Showcase</span>
              <span>浅色 / 深色 · 全部可交互</span>
            </div>
          </div>
        </>
      ) : null}

      <main id="showcase-main" ref={mainRef} tabIndex={-1}>
        <section id="overview" className="sc-hero" aria-labelledby="showcase-hero-title">
          <div className="sc-hero__mesh" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="sc-hero__halo" aria-hidden="true" />

          <div className="sc-container sc-hero__inner">
            <div className="sc-hero__copy">
              <div className="sc-eyebrow">
                <span className="sc-eyebrow__mark">
                  <ApertureMark size={14} />
                </span>
                Apple Design Language · Knowledge Workspace
              </div>
              <h1 id="showcase-hero-title">
                让知识，
                <span>自然聚焦。</span>
              </h1>
              <p className="sc-hero__lead">
                Aperture 是一套面向知识工作的苹果风格界面语言。以留白建立秩序，
                以清晰的字级与克制的动效，让复杂信息在需要时浮现。
              </p>
              <div className="sc-hero__actions">
                <button
                  type="button"
                  className="sc-btn sc-btn--primary sc-btn--large"
                  onClick={() => scrollToSection('components')}
                >
                  探索设计系统
                  <IconArrowRight size={17} />
                </button>
                <button
                  type="button"
                  className="sc-btn sc-btn--secondary sc-btn--large"
                  onClick={() => scrollToSection('compare')}
                >
                  查看优化对比
                  <IconArrowUpRight size={16} />
                </button>
              </div>
              <dl className="sc-hero__facts">
                <div>
                  <dt>44px</dt>
                  <dd>触控目标</dd>
                </div>
                <div>
                  <dt>AA+</dt>
                  <dd>正文对比度</dd>
                </div>
                <div>
                  <dt>2</dt>
                  <dd>外观模式</dd>
                </div>
                <div>
                  <dt>0</dt>
                  <dd>静态图片</dd>
                </div>
              </dl>
            </div>

            <HeroPreview onToast={announce} />
          </div>

          <button
            type="button"
            className="sc-hero__scroll"
            aria-label="向下浏览设计基础"
            onClick={() => scrollToSection('foundations')}
          >
            向下浏览
            <IconChevronDown size={16} />
          </button>
        </section>

        <section id="foundations" className="sc-section" aria-labelledby="foundations-title">
          <div className="sc-container">
            <SectionIntro
              index="02"
              eyebrow="FOUNDATIONS"
              title={<span id="foundations-title">先把基础做对，再谈风格。</span>}
              copy="字体、颜色、间距和圆角都来自同一套可切换的语义令牌。深色不是浅色的反相，而是重新校准后的层级。"
            />
            <div className="sc-foundation-grid">
              <TypographyCard />
              <PaletteCard appearance={resolved} copyText={copyText} />
            </div>
          </div>
        </section>

        <section id="components" className="sc-section" aria-labelledby="components-title">
          <div className="sc-container">
            <SectionIntro
              index="03"
              eyebrow="COMPONENTS"
              title={<span id="components-title">组件不是陈列品，而是可操作的动作。</span>}
              copy="按钮、卡片、输入框、菜单与图标都提供真实状态和反馈。浅色与深色使用同一套结构，不靠额外组件分叉。"
            />

            <div className="sc-component-grid">
              <ButtonsCard onToast={announce} />
              <FeatureCard onToast={announce} />
              <InputsCard onToast={announce} />
              <ControlsCard
                reducedMotion={reducedMotion}
                onReducedMotionChange={setReducedMotion}
              />
              <MenuCard onToast={announce} />
              <IconsCard />
            </div>
          </div>
        </section>

        <section id="interaction" className="sc-section" aria-labelledby="interaction-title">
          <div className="sc-container">
            <SectionIntro
              index="04"
              eyebrow="INTERACTION"
              title={<span id="interaction-title">反馈要轻，但必须发生。</span>}
              copy="弹窗、Toast、加载与状态提示只在需要时出现。弹窗使用单一任务与明确退出路径，短暂反馈不会抢走阅读上下文。"
            />
            <InteractionLab onOpenDialog={() => setDialogOpen(true)} onToast={announce} />
            <PrinciplesAccordion />
          </div>
        </section>

        <ComparisonSection onToast={announce} />
      </main>

      <footer className="sc-footer">
        <div className="sc-container sc-footer__inner">
          <div className="sc-footer__brand">
            <span className="sc-brand__mark">
              <ApertureMark size={18} />
            </span>
            <span>
              <strong>Aperture</strong>
              <small>Apple HIG UI Showcase · 2026</small>
            </span>
          </div>
          <p>
            以 Apple Human Interface Guidelines 为设计参考，与 Apple Inc. 无关联。
            页面中的所有组件均为真实 DOM 与 CSS，不含静态效果图。
          </p>
          <div className="sc-footer__actions">
            <button
              type="button"
              className="sc-btn sc-btn--plain"
              onClick={() => scrollToSection('overview')}
            >
              回到顶部
              <IconChevronDown size={15} className="sc-rotate-180" />
            </button>
            <button
              type="button"
              className="sc-btn sc-btn--secondary"
              onClick={() => navigate('/kbs')}
            >
              返回企业知识库
              <IconExternalLink size={15} />
            </button>
          </div>
        </div>
      </footer>

      <ShowcaseDialog
        open={dialogOpen}
        title="创建工作空间"
        description="把一组相关的知识、成员与权限放在一起。之后仍可修改。"
        onClose={closeDialog}
        footer={
          <>
            <button type="button" className="sc-btn sc-btn--plain" onClick={closeDialog}>
              取消
            </button>
            <button
              type="submit"
              form="showcase-create-workspace"
              className="sc-btn sc-btn--primary"
            >
              创建工作空间
            </button>
          </>
        }
      >
        <form id="showcase-create-workspace" className="sc-dialog-form" onSubmit={handleCreateWorkspace}>
          <label className="sc-field" htmlFor="showcase-workspace-name">
            <span className="sc-field__label">工作空间名称</span>
            <input
              ref={workspaceInputRef}
              id="showcase-workspace-name"
              type="text"
              data-autofocus="true"
              value={workspaceName}
              placeholder="例如：产品设计决策"
              autoComplete="off"
              aria-invalid={Boolean(workspaceError)}
              aria-describedby={workspaceError ? 'showcase-workspace-error' : undefined}
              onChange={(event) => {
                setWorkspaceName(event.target.value)
                if (workspaceError) setWorkspaceError('')
              }}
            />
            {workspaceError ? (
              <span className="sc-field__error" id="showcase-workspace-error" role="alert">
                {workspaceError}
              </span>
            ) : (
              <span className="sc-field__hint">稍后可在空间设置中重命名。</span>
            )}
          </label>

          <div className="sc-dialog-form__row">
            <span className="sc-field__label">可见范围</span>
            <SegmentedControl
              items={WORKSPACE_VISIBILITY}
              value={workspaceVisibility}
              onChange={setWorkspaceVisibility}
              ariaLabel="工作空间可见范围"
            />
          </div>

          <div className="sc-dialog-note">
            <IconInfo size={16} />
            <span>创建后将自动加入当前账户，并开启每周摘要。</span>
          </div>
        </form>
      </ShowcaseDialog>

      <div className="sc-toast-region" aria-live="polite" aria-atomic="true">
        {toast ? (
          <div key={toast.id} className="sc-toast">
            <span className="sc-toast__icon">
              <IconCheck size={15} />
            </span>
            <span>{toast.message}</span>
            <button type="button" aria-label="关闭通知" onClick={dismissToast}>
              <IconClose size={14} />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
