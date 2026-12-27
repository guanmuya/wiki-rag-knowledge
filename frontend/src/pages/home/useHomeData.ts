import { useCallback, useEffect, useRef, useState } from 'react'
import { chatApi, kbApi, metaApi, taskApi } from '../../api'
import type {
  ChatModelOption,
  Conversation,
  KnowledgeBase,
  MetaInfo,
  SuggestionItem,
  Task,
} from '../../types'

/**
 * 对话优先首页的数据层：知识库、最近对话、最近任务、模型与离线状态。
 * 每个区块各自 loading / error / 重试，互不拖累：
 * 某个列表接口挂了，提问框与其它区块仍然可用。
 */
export function useHomeData() {
  const mounted = useRef(true)
  const kbSeq = useRef(0)
  const convSeq = useRef(0)
  const taskSeq = useRef(0)
  const modelSeq = useRef(0)
  const suggestionSeq = useRef(0)

  const [kbs, setKbs] = useState<KnowledgeBase[]>([])
  const [kbsLoading, setKbsLoading] = useState(true)
  const [kbsError, setKbsError] = useState<unknown>(null)

  const [conversations, setConversations] = useState<Conversation[]>([])
  const [convLoading, setConvLoading] = useState(true)
  const [convError, setConvError] = useState<unknown>(null)

  const [tasks, setTasks] = useState<Task[]>([])
  const [tasksLoading, setTasksLoading] = useState(true)
  const [tasksError, setTasksError] = useState<unknown>(null)

  const [meta, setMeta] = useState<MetaInfo | null>(null)

  const [models, setModels] = useState<ChatModelOption[]>([])
  const [modelDefaultId, setModelDefaultId] = useState<number | null>(null)
  const [modelsLoading, setModelsLoading] = useState(true)
  const [modelsError, setModelsError] = useState<unknown>(null)
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const loadKbs = useCallback(async () => {
    const seq = ++kbSeq.current
    setKbsLoading(true)
    setKbsError(null)
    try {
      const data = await kbApi.list()
      if (mounted.current && seq === kbSeq.current) {
        setKbs(data.items ?? [])
        if ((data.items ?? []).length === 0) setSuggestions([])
      }
    } catch (err) {
      if (mounted.current && seq === kbSeq.current) setKbsError(err)
    } finally {
      if (mounted.current && seq === kbSeq.current) setKbsLoading(false)
    }
  }, [])

  const loadConversations = useCallback(async () => {
    const seq = ++convSeq.current
    setConvLoading(true)
    setConvError(null)
    try {
      const data = await chatApi.conversations()
      if (mounted.current && seq === convSeq.current) setConversations(data.items ?? [])
    } catch (err) {
      if (mounted.current && seq === convSeq.current) setConvError(err)
    } finally {
      if (mounted.current && seq === convSeq.current) setConvLoading(false)
    }
  }, [])

  const loadTasks = useCallback(async () => {
    const seq = ++taskSeq.current
    setTasksLoading(true)
    setTasksError(null)
    try {
      const data = await taskApi.list()
      if (mounted.current && seq === taskSeq.current) setTasks(data.items ?? [])
    } catch (err) {
      if (mounted.current && seq === taskSeq.current) setTasksError(err)
    } finally {
      if (mounted.current && seq === taskSeq.current) setTasksLoading(false)
    }
  }, [])

  const loadModels = useCallback(async () => {
    const seq = ++modelSeq.current
    setModelsLoading(true)
    setModelsError(null)
    try {
      const data = await chatApi.models()
      if (mounted.current && seq === modelSeq.current) {
        setModels(data.items ?? [])
        setModelDefaultId(data.default_id ?? null)
      }
    } catch (err) {
      if (mounted.current && seq === modelSeq.current) setModelsError(err)
    } finally {
      if (mounted.current && seq === modelSeq.current) setModelsLoading(false)
    }
  }, [])

  const loadSuggestions = useCallback(async () => {
    const seq = ++suggestionSeq.current
    try {
      const data = await chatApi.suggestions()
      if (mounted.current && seq === suggestionSeq.current) {
        const items = Array.isArray(data?.items)
          ? data.items.filter((item) => item && item.kind === 'question' && Boolean(item.question))
          : []
        setSuggestions(items)
      }
    } catch {
      // 建议接口失败不阻塞首页：隐藏「试着问」，不显示错误提示
      if (mounted.current && seq === suggestionSeq.current) setSuggestions([])
    }
  }, [])

  // 首页的知识库刷新（新建、失败重试）都要同步重拉建议，避免展示过期标题或长期隐藏。
  const reloadKbs = useCallback(async () => {
    await Promise.all([loadKbs(), loadSuggestions()])
  }, [loadKbs, loadSuggestions])

  useEffect(() => {
    void loadKbs()
    void loadSuggestions()
    void loadConversations()
    void loadTasks()
    void loadModels()
    let alive = true
    void metaApi
      .get()
      .then((data) => {
        if (alive) setMeta(data)
      })
      .catch(() => {
        /* 读不到 meta 就不展示离线说明，不影响提问 */
      })
    return () => {
      alive = false
    }
  }, [loadKbs, loadSuggestions, loadConversations, loadTasks, loadModels])

  return {
    kbs,
    kbsLoading,
    kbsError,
    reloadKbs,
    conversations,
    convLoading,
    convError,
    reloadConversations: loadConversations,
    tasks,
    tasksLoading,
    tasksError,
    reloadTasks: loadTasks,
    meta,
    models,
    modelDefaultId,
    modelsLoading,
    modelsError,
    reloadModels: loadModels,
    suggestions,
  }
}
