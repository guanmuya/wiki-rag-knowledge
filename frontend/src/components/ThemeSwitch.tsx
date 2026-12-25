import { Button } from './ui'
import { THEME_OPTIONS, useTheme } from '../theme'

/**
 * 外观三档开关：跟随系统 / 浅色 / 深色。
 *
 * 方向 C 把它从侧栏底部搬到顶栏右侧（compact 模式：只有文字分段，不带「外观」标题）；
 * 窄屏抽屉里仍用带标题的完整形式。类名与 aria-pressed 保持不变，主题回归测试按它取档位。
 */
export default function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const { mode, setMode } = useTheme()

  return (
    <div className={`theme-switch ${compact ? 'theme-switch-compact' : ''}`} data-theme-switch="">
      {compact ? null : <span className="theme-switch-label">外观</span>}
      <div className="theme-switch-track" role="group" aria-label="外观">
        {THEME_OPTIONS.map((option) => {
          const active = option.value === mode
          return (
            <Button
              key={option.value}
              size="sm"
              variant={active ? 'primary' : 'ghost'}
              className={`theme-switch-item ${active ? 'active' : ''}`}
              aria-pressed={active}
              title={option.hint}
              onClick={() => setMode(option.value)}
            >
              {option.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}
