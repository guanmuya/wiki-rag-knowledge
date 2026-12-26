import { useEffect, useState } from 'react'
import { kbApi } from '../api'
import { useAuth, useToast } from '../auth'
import type { KbMode, KnowledgeBase } from '../types'
import { errorText } from '../utils'
import { Button, Field, Modal, Select, TextArea, TextInput } from './ui'

/**
 * 新建知识库弹窗。
 * 知识库管理页（/kbs）与对话优先首页（/）共用同一份表单与提交逻辑，
 * 避免两处各写一套校验 / 错误提示。
 */
export default function KbCreateModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated?: (kb: KnowledgeBase) => void | Promise<void>
}) {
  const { refreshMe } = useAuth()
  const { push } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [mode, setMode] = useState<KbMode>('basic')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    if (!open) return
    setName('')
    setDescription('')
    setMode('basic')
    setFormError('')
    setSaving(false)
  }, [open])

  const submit = async () => {
    if (!name.trim()) {
      setFormError('请填写知识库名称')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const created = await kbApi.create({
        name: name.trim(),
        description: description.trim(),
        mode,
      })
      push(`知识库「${created.name}」已创建`, 'success')
      // 创建已经成功：立刻关闭弹窗并解除保存态（finally），权限与列表在后台刷新。
      // 列表请求可能很慢（最长 60s），不能把成功的创建卡在转圈的弹窗后面；
      // 后台刷新失败只由调用方页面自己的错误态兜底，不影响「已创建」的结果。
      onClose()
      void Promise.allSettled([
        refreshMe(),
        Promise.resolve().then(() => onCreated?.(created)),
      ])
    } catch (err) {
      setFormError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title="新建知识库"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            创建
          </Button>
        </>
      }
    >
      {formError ? <div className="login-error">{formError}</div> : null}
      <Field label="名称" required>
        <TextInput
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setFormError('')
          }}
          placeholder="例如：员工手册"
          maxLength={128}
          autoFocus
        />
      </Field>
      {/* 说明文字口径见 Issue #85：字段下方不留复述 label 的小字，
          格式示例挪进 placeholder；模式说明挪到选项里（跟着选择走，不占表单区）。 */}
      <Field label="描述">
        <TextArea
          value={description}
          onChange={(e) => {
            setDescription(e.target.value)
            setFormError('')
          }}
          rows={3}
          placeholder="收录内容，例如：公司制度、考勤与假期规定"
        />
      </Field>
      <Field label="模式">
        <Select value={mode} onChange={(e) => {
          setMode(e.target.value as KbMode)
          setFormError('')
        }}>
          <option value="basic">基础分块 · 按片段检索，即时可用</option>
          <option value="wiki">Wiki 增强 · 入库后生成结构化页面</option>
        </Select>
      </Field>
    </Modal>
  )
}
