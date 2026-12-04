import { useEffect, useId, useRef, type ReactNode } from 'react'
import { IconClose } from './ShowcaseIcons'

type ShowcaseDialogProps = {
  open: boolean
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

export default function ShowcaseDialog({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}: ShowcaseDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
        dialog.showModal()
      }
      const frame = window.requestAnimationFrame(() => {
        const focusTarget =
          dialog.querySelector<HTMLElement>('[data-autofocus="true"]') ??
          dialog.querySelector<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href]',
          )
        focusTarget?.focus()
      })
      return () => window.cancelAnimationFrame(frame)
    }

    if (dialog.open) dialog.close()
    const previousFocus = previousFocusRef.current
    if (previousFocus?.isConnected) {
      window.requestAnimationFrame(() => previousFocus.focus())
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      className="sc-dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault()
        if (open) onClose()
      }}
      onClose={() => {
        if (open) onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="sc-dialog__panel">
        <div className="sc-dialog__grabber" aria-hidden="true" />
        <header className="sc-dialog__head">
          <div>
            <span className="sc-overline">NEW WORKSPACE</span>
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descriptionId}>{description}</p> : null}
          </div>
          <button type="button" className="sc-icon-button" aria-label="关闭弹窗" onClick={onClose}>
            <IconClose size={18} />
          </button>
        </header>
        <div className="sc-dialog__body">{children}</div>
        {footer ? <footer className="sc-dialog__footer">{footer}</footer> : null}
      </div>
    </dialog>
  )
}
