import {
  Children,
  isValidElement,
  useMemo,
  useRef,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import {
  Banner,
  Button as SemiButton,
  Empty,
  Input,
  Modal as SemiModal,
  Progress,
  Select as SemiSelect,
  Skeleton,
  Spin,
  Tabs as SemiTabs,
  Tag,
  TextArea as SemiTextArea,
} from '@douyinfe/semi-ui'
import { errorText } from '../utils'

/**
 * 共享 UI 层。
 *
 * 2026-12 起这一层是 Semi Design 的薄封装：页面继续用原来的组件名与参数，
 * 实际渲染交给 Semi（表单、弹窗、页签、进度、标签、空状态）。
 * 这样业务代码不用关心 Semi 的 onChange(value) / visible / optionList 等差异，
 * 也便于后续统一换主题。
 */

export type BadgeTone = 'success' | 'warn' | 'danger' | 'partial' | 'muted' | 'info'

const TAG_COLORS: Record<BadgeTone, 'green' | 'orange' | 'red' | 'blue' | 'grey'> = {
  success: 'green',
  warn: 'orange',
  danger: 'red',
  partial: 'blue',
  muted: 'grey',
  info: 'blue',
}

/** 把 Semi Input 的 onChange(value) 适配回原生事件写法，页面侧一行都不用改。 */
function emitChange<T extends HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
  handler: ((event: ChangeEvent<T>) => void) | undefined,
  value: string | number,
): void {
  if (!handler) return
  handler({ target: { value: String(value) } } as unknown as ChangeEvent<T>)
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <Spin
      size={size <= 16 ? 'small' : 'middle'}
      style={{ display: 'inline-flex', verticalAlign: 'middle' }}
      aria-label="加载中"
    />
  )
}

export function LoadingBlock({ text = '加载中…' }: { text?: string }) {
  return (
    <div className="state-block">
      <Spin size="middle" tip={text}>
        <span />
      </Spin>
    </div>
  )
}

export function SkeletonLines({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-label="加载中">
      <Skeleton
        loading
        placeholder={<Skeleton.Paragraph rows={rows} style={{ width: '100%' }} />}
      />
    </div>
  )
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <Empty
      title={title}
      description={hint}
      layout="vertical"
      style={{ padding: '32px 16px' }}
    >
      {action ? <div style={{ marginTop: 16 }}>{action}</div> : null}
    </Empty>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div style={{ padding: '8px 0' }}>
      <Banner
        type="danger"
        fullMode={false}
        title={errorText(error)}
        description={
          onRetry ? (
            <SemiButton size="small" theme="borderless" type="danger" onClick={onRetry}>
              重试
            </SemiButton>
          ) : undefined
        }
      />
    </div>
  )
}

export function Badge({
  children,
  tone = 'muted',
}: {
  children: ReactNode
  tone?: BadgeTone
}) {
  return (
    <Tag
      className="wrk-badge"
      size="small"
      type="light"
      color={TAG_COLORS[tone] as any}
    >
      {children}
    </Tag>
  )
}

export function ProgressBar({ value, tone }: { value: number; tone?: 'danger' | 'success' }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  return (
    <Progress
      percent={clamped}
      showInfo
      size="small"
      stroke={
        tone === 'danger'
          ? 'var(--semi-color-danger)'
          : tone === 'success'
            ? 'var(--semi-color-success)'
            : 'var(--semi-color-primary)'
      }
    />
  )
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = 520,
  dismissable = true,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  dismissable?: boolean
}) {
  const footerNode = footer ? <div className="modal-foot">{footer}</div> : null
  // Semi Modal 的关闭动画期间仍渲染若干帧；调用方通常在关闭瞬间把状态置 null，
  // 若直接用当前 title/children 推导文案，就会闪现「另一个弹窗」的标题与正文。
  // 这里冻结最后一次打开时的标题、正文与底部按钮，直到下次重新打开再更新。
  const lastOpenContent = useRef({ title, children, footerNode })
  if (open) {
    lastOpenContent.current = { title, children, footerNode }
  }
  const shown = lastOpenContent.current
  return (
    <SemiModal
      visible={open}
      title={open ? title : shown.title}
      onCancel={onClose}
      footer={open ? footerNode : shown.footerNode}
      width={width}
      centered
      maskClosable={dismissable}
      closable={dismissable}
      closeOnEsc={dismissable}
      keepDOM={false}
      bodyStyle={{ padding: '20px 24px' }}
    >
      {open ? children : shown.children}
    </SemiModal>
  )
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = '确认',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: ReactNode
  confirmText?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      width={460}
      footer={
        <>
          <SemiButton theme="borderless" onClick={onCancel} disabled={busy}>
            取消
          </SemiButton>
          <SemiButton
            theme="solid"
            type={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={busy}
          >
            {confirmText}
          </SemiButton>
        </>
      }
    >
      <div className="confirm-text">{message}</div>
    </Modal>
  )
}

type NativeButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  /** 原生按钮类型：页面表单提交会传 submit，映射到 Semi 的 htmlType */
  type?: 'button' | 'submit' | 'reset'
}

export function Button({
  variant = 'default',
  size,
  loading,
  children,
  className,
  type,
  disabled,
  ...rest
}: NativeButtonProps & {
  variant?: 'default' | 'primary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
  loading?: boolean
}) {
  return (
    <SemiButton
      className={className}
      theme={
        variant === 'primary' || variant === 'danger'
          ? 'solid'
          : variant === 'ghost'
            ? 'borderless'
            : 'light'
      }
      type={
        variant === 'primary'
          ? 'primary'
          : variant === 'danger'
            ? 'danger'
            : 'tertiary'
      }
      size={size === 'sm' ? 'small' : 'default'}
      loading={loading}
      disabled={disabled}
      htmlType={type ?? 'button'}
      {...rest}
    >
      {children}
    </SemiButton>
  )
}

export function Field({
  label,
  hint,
  error,
  children,
  required,
}: {
  label: string
  hint?: string
  error?: string
  children: ReactNode
  required?: boolean
}): React.JSX.Element {
  // 仍用 <label> 包住控件：Semi Input 的原生 input 是后代节点，点标签文字能聚焦；
  // Semi Select 不是 labelable 元素，点标签不会展开，但它自带 aria-label 用法不受影响。
  return (
    <label className="wrk-field">
      <span className="wrk-field-label">
        {label}
        {required ? <span className="wrk-field-req">*</span> : null}
      </span>
      {children}
      {error ? <span className="wrk-field-error">{error}</span> : null}
      {!error && hint ? <span className="wrk-field-hint">{hint}</span> : null}
    </label>
  )
}

type TextInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'size'> & {
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void
}

export function TextInput({ onChange, className, ...rest }: TextInputProps) {
  return (
    <Input
      className={className}
      {...(rest as any)}
      onChange={(value) => emitChange<HTMLInputElement>(onChange, value)}
    />
  )
}

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void
}

export function TextArea({ onChange, className, ...rest }: TextAreaProps) {
  return (
    <SemiTextArea
      className={className}
      {...(rest as any)}
      onChange={(value) => emitChange<HTMLTextAreaElement>(onChange, value)}
    />
  )
}

interface OptionLikeProps {
  value?: string | number
  disabled?: boolean
  children?: ReactNode
}

function optionsFromChildren(children: ReactNode) {
  const options: Array<{ label: ReactNode; value: string | number; disabled?: boolean }> = []
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return
    if (child.type === 'option') {
      const props = child.props as OptionLikeProps
      const value = props.value ?? (typeof props.children === 'string' ? props.children : '')
      options.push({ label: props.children, value, disabled: props.disabled })
    }
  })
  return options
}

type NativeSelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'size'> & {
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void
}

export function Select({ children, onChange, className, ...rest }: NativeSelectProps) {
  const optionList = useMemo(() => optionsFromChildren(children), [children])
  return (
    <SemiSelect
      className={className}
      optionList={optionList}
      {...(rest as any)}
      onChange={(value) => emitChange<HTMLSelectElement>(onChange, value as string | number)}
    />
  )
}

export function Tabs<T extends string>({
  value,
  items,
  onChange,
}: {
  value: T
  items: Array<{ key: T; label: string; badge?: ReactNode }>
  onChange: (key: T) => void
}) {
  const tabList = items.map((item) => ({
    itemKey: item.key,
    tab: (
      <span className="wrk-tab-label">
        {item.label}
        {item.badge !== undefined ? (
          <Tag size="small" type="light" color="grey" style={{ marginLeft: 6 }}>
            {item.badge}
          </Tag>
        ) : null}
      </span>
    ),
  }))
  return (
    <SemiTabs
      type="line"
      activeKey={value}
      tabList={tabList}
      onChange={(key) => onChange(key as T)}
    />
  )
}
