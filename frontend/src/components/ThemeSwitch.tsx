import { Button } from './ui'
import { THEME_OPTIONS, useTheme } from '../theme'

/**
 * 外观三档开关：跟随系统 / 浅色 / 深色。
 *
 * 位置与语义沿用原设计（见 docs/THEME.md）：放在侧栏底部个人区，
 * 桌面端常驻、移动端随抽屉出现；标签写全文字而不是图标，避免用户猜。
 * 控件本体是 Semi Button 组成的分段开关，选中档用实色主按钮表达。
 */
export default function ThemeSwitch() {
  const { mode, setMode } = useTheme()

  return (
    <div className="theme-switch" data-theme-switch="">
      <span className="theme-switch-label">外观</span>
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
