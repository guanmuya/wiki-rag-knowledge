"""输出序列化：把 ORM 对象转成前端契约结构，集中一处避免字段漂移。"""
from __future__ import annotations

import datetime as dt
import json
import re
from functools import lru_cache

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models, wiki_visibility
from .services import errors as error_text

MODE_LABEL = {"basic": "基础分块", "wiki": "Wiki 增强"}
STATUS_LABEL = {
    "empty": "空库", "indexing": "索引中", "ready": "可用", "partial": "部分可用", "failed": "失败",
}
TASK_LABEL = {
    "ingest_document": "文档入库", "rebuild_wiki": "重建 Wiki",
    "reindex_kb": "重建索引", "embedding_rebuild": "换模型全量重建",
}
TASK_STATUS_LABEL = {
    "queued": "排队中", "running": "处理中", "success": "成功", "partial": "部分失败", "failed": "失败",
    "stopped": "已停止",
}
ROLE_LABEL = {"admin": "管理员", "employee": "普通员工"}
GRANT_LABEL = {"read": "可读", "manage": "可管理"}
WIKI_STATUS_LABEL = {"draft": "草稿", "published": "已发布", "needs_review": "待校对"}
PURPOSE_LABEL = {"llm": "对话模型", "embedding": "向量模型", "vision": "视觉模型"}
PROTOCOL_LABEL = {
    "openai": "OpenAI 兼容（/chat/completions + /embeddings）",
    "openai-responses": "OpenAI Responses（/responses）",
    "anthropic": "Anthropic Messages（/messages）",
}


def iso(value) -> str | None:
    """统一输出带时区的 UTC 时间字符串。

    SQLite 的 DATETIME 列不保存时区：`models.utcnow()` 写入的是 UTC，
    读回来却是 naive 的（如 `2026-11-06T12:45:09.883980`）。直接 `.isoformat()`
    交给浏览器，`new Date()` 会按**本地时间**解析，于是全站时间都差一个时区
    （东八区差 8 小时），任务心跳一创建就显示「已运行 8 小时」。
    这里显式补上 UTC 偏移，前端才能正确换算成本地时间。
    """
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.timezone.utc)
    else:
        # 契约是「UTC 且带 +00:00」：带其它偏移的输入先换算到 UTC，
        # 否则同一个 API 会混出 +08:00 之类的字符串，前端与文档都会漂移。
        value = value.astimezone(dt.timezone.utc)
    return value.isoformat()


# ------------------------------------------------------------------ wiki_ready 单一口径
def wiki_published_count(db: Session, kb_id: int) -> int:
    """「已发布且有正文版本」的 Wiki 页面数——全项目唯一的 wiki_ready 判定口径。

    为什么必须集中一处：这个判定原本有三个各写一套的版本
    （`kb_out()`、`kbs._index_status()`、`wiki.wiki_tree()`），
    同一个知识库在不同接口上会给出相反结论——列表页说「已就绪」、
    详情页说「未生成」、Wiki 页又说「已就绪」，用户无法判断该信哪个。
    更糟的是 `_index_status()` 按 `WikiSection` 计数，草稿页和
    「发布了但切不出章节」的空页都会被算成就绪，而那两类页面检索侧根本用不到。

    判定标准与 `retrieval.plan_route()` 严格一致：
    `status != draft`、`current_version_id` 非空且没有已删除的来源。
    """
    return db.execute(
        select(func.count(models.WikiPage.id)).where(
            models.WikiPage.kb_id == kb_id,
            models.WikiPage.status != models.WikiPageStatus.draft.value,
            models.WikiPage.current_version_id.is_not(None),
            wiki_visibility.visible_page(),
        )
    ).scalar() or 0


def wiki_ready(db: Session, kb_id: int) -> bool:
    """中断后的部分页面仍可查看，但不能当成完整的 Wiki 检索索引。"""
    kb = db.get(models.KnowledgeBase, kb_id)
    return bool(kb and not kb.wiki_incomplete and wiki_published_count(db, kb_id) > 0)


def user_out(db: Session, u: models.User) -> dict:
    grants = []
    if u.role == models.Role.employee.value:
        rows = db.execute(
            select(models.KbGrant, models.KnowledgeBase)
            .join(models.KnowledgeBase, models.KnowledgeBase.id == models.KbGrant.kb_id)
            .where(models.KbGrant.user_id == u.id)
        ).all()
        grants = [{
            "kb_id": kb.id, "kb_name": kb.name, "level": g.level,
            "level_label": GRANT_LABEL.get(g.level, g.level),
        } for g, kb in rows]
    return {
        "id": u.id, "username": u.username, "display_name": u.display_name,
        "role": u.role, "role_label": ROLE_LABEL.get(u.role, u.role),
        "status": u.status, "status_label": "正常" if u.status == "active" else "已停用",
        "must_change_password": u.must_change_password,
        "created_at": iso(u.created_at), "last_login_at": iso(u.last_login_at),
        "grants": grants, "grant_count": len(grants),
    }


def kb_out(db: Session, kb: models.KnowledgeBase, *, my_level: str | None = None,
           include_review: bool = False) -> dict:
    doc_count = db.execute(
        select(func.count(models.Document.id)).where(
            models.Document.kb_id == kb.id, models.Document.deleted.is_(False))
    ).scalar() or 0
    chunk_count = db.execute(
        select(func.count(models.Chunk.id)).where(models.Chunk.kb_id == kb.id)
    ).scalar() or 0
    pages = select(func.count(models.WikiPage.id)).where(models.WikiPage.kb_id == kb.id)
    if not include_review:
        pages = pages.where(wiki_visibility.visible_page())
    page_count = db.execute(pages).scalar() or 0
    published = wiki_published_count(db, kb.id)
    status_label = STATUS_LABEL.get(kb.status, kb.status)
    status_detail = error_text.normalize_public_error(kb.status_detail)
    if kb.status == models.KbStatus.indexing.value or kb.mode == models.KbMode.wiki.value:
        active_tasks = db.execute(
            select(models.Task.kind, models.Task.status).where(
                models.Task.kb_id == kb.id,
                models.Task.status.in_([models.TaskStatus.queued.value, models.TaskStatus.running.value]),
            )
        ).all()
        # 只在没有其他类型的活动任务时区分 Wiki 构建，避免掩盖文档入库或向量重建。
        if active_tasks and all(kind == models.TaskKind.rebuild_wiki.value for kind, _ in active_tasks):
            running = any(status == models.TaskStatus.running.value for _, status in active_tasks)
            wiki_status = "Wiki 生成中" if running else "Wiki 排队中"
            availability = "分块检索可用" if chunk_count else "尚无分块索引"
            if kb.status == models.KbStatus.indexing.value:
                status_label, status_detail = wiki_status, availability
            elif kb.status == models.KbStatus.ready.value:
                # 删除文档时也会排队重建，但库本身仍保持可用状态。
                status_detail = f"{wiki_status} · {availability}"
            else:
                # 保留部分可用/失败的说明，同时指出后台 Wiki 任务。
                status_detail = f"{status_detail}；{wiki_status}" if status_detail else wiki_status
    status_detail = error_text.normalize_public_error(status_detail)
    return {
        "id": kb.id, "name": kb.name, "description": kb.description, "mode": kb.mode,
        "mode_label": MODE_LABEL.get(kb.mode, kb.mode),
        "status": kb.status, "status_label": status_label,
        "status_detail": status_detail,
        "embed_signature": kb.embed_signature, "embed_dim": kb.embed_dim,
        "wiki_ready": bool(published and not kb.wiki_incomplete),
        "my_level": my_level, "created_at": iso(kb.created_at),
        "wiki_ready_at": iso(kb.wiki_ready_at),
        "stats": {
            "doc_count": doc_count, "chunk_count": chunk_count,
            "wiki_page_count": page_count, "wiki_published_count": published,
        },
    }


def _version_brief(v: models.DocumentVersion) -> dict:
    return {
        "id": v.id, "version_no": v.version_no, "status": v.status,
        "status_label": TASK_STATUS_LABEL.get(v.status, v.status),
        "status_detail": error_text.normalize_public_error(v.status_detail),
        "chunk_count": v.chunk_count,
        "text_chars": v.text_chars, "created_at": iso(v.created_at),
    }


def doc_out(db: Session, d: models.Document) -> dict:
    version = None
    if d.current_version_id:
        v = db.get(models.DocumentVersion, d.current_version_id)
        if v:
            version = _version_brief(v)
    # 最新版本 ≠ 当前生效版本：新版本还在解析/失败时，current_version 仍是上一版。
    # 文档列表必须能看出「最新那一版」的真实状态，否则会出现
    # 「任务显示失败、文档显示成功」这种自相矛盾。
    latest = db.execute(
        select(models.DocumentVersion)
        .where(models.DocumentVersion.doc_id == d.id)
        .order_by(models.DocumentVersion.version_no.desc())
    ).scalars().first()
    return {
        "id": d.id, "kb_id": d.kb_id, "filename": d.filename, "suffix": d.suffix,
        "size_bytes": d.size_bytes, "mime": d.mime,
        "status": d.status, "status_label": STATUS_LABEL.get(d.status, d.status),
        "status_detail": error_text.normalize_public_error(d.status_detail),
        "created_at": iso(d.created_at), "current_version": version,
        "latest_version": _version_brief(latest) if latest else None,
    }


def task_out(db: Session, t: models.Task) -> dict:
    import json
    kb_name = ""
    doc_name = ""
    if t.kb_id:
        kb = db.get(models.KnowledgeBase, t.kb_id)
        kb_name = kb.name if kb else ""
    if t.doc_id:
        doc = db.get(models.Document, t.doc_id)
        doc_name = doc.filename if doc else ""
    try:
        result = json.loads(t.result or "{}")
    except ValueError:
        result = {}
    if isinstance(result, dict) and isinstance(result.get("wiki_error"), str) and result["wiki_error"]:
        result = {**result, "wiki_error": error_text.normalize_public_error(result["wiki_error"])}
    # 重试不再新建任务行，重试次数与上次失败原因记在 payload.retry 上，
    # 这里提到顶层，前端不必再解包（任务列表显示「手动重试 N 次」）。
    try:
        payload = json.loads(t.payload or "{}")
    except ValueError:
        payload = {}
    retry = payload.get("retry") if isinstance(payload, dict) else None
    retry = retry if isinstance(retry, dict) else {}
    return {
        "id": t.id, "kind": t.kind,
        "kind_label": ("首次生成 Wiki" if (t.dedupe_key or "").startswith(models.WIKI_INITIAL_TASK_PREFIX)
                       else TASK_LABEL.get(t.kind, t.kind)),
        "status": t.status, "status_label": TASK_STATUS_LABEL.get(t.status, t.status),
        "stage": t.stage, "progress": t.progress,
        "can_stop_wiki": bool(
            not t.wiki_stop_requested
            and ((t.kind == models.TaskKind.rebuild_wiki.value
                  and t.status == models.TaskStatus.queued.value)
                 or (t.status == models.TaskStatus.running.value and t.wiki_active))
        ),
        "wiki_stop_requested": bool(t.wiki_stop_requested and t.status == models.TaskStatus.running.value),
        "run_token": t.run_token or "",
        "kb_id": t.kb_id, "kb_name": kb_name, "doc_id": t.doc_id, "doc_name": doc_name,
        "doc_version_id": t.doc_version_id,
        "error": error_text.normalize_public_error(t.error), "attempts": t.attempts, "result": result,
        "retry_count": int(retry.get("count") or 0),
        "last_error": error_text.normalize_public_error(retry.get("last_error")),
        # 只加字段：把成本从 result 里提到顶层，前端不必再解包
        # result 结构（result 的形态会随任务类型变化，顶层字段更稳）。
        "usage": result.get("usage") or {},
        "usage_by_phase": result.get("usage_by_phase") or {},
        "created_at": iso(t.created_at), "started_at": iso(t.started_at),
        "finished_at": iso(t.finished_at),
    }


def wiki_page_out(db: Session, p: models.WikiPage) -> dict:
    section_count = 0
    if p.current_version_id:
        section_count = db.execute(
            select(func.count(models.WikiSection.id)).where(
                models.WikiSection.page_version_id == p.current_version_id)
        ).scalar() or 0
    source_deleted = db.scalar(select(wiki_visibility.has_deleted_source(p.current_version_id)))
    return {
        "id": p.id, "kb_id": p.kb_id, "slug": p.slug, "title": p.title, "summary": p.summary,
        "status": models.WikiPageStatus.needs_review.value if source_deleted else p.status,
        "status_label": "来源已删除，待复核" if source_deleted else WIKI_STATUS_LABEL.get(p.status, p.status),
        "human_locked": p.human_locked, "parent_slug": p.parent_slug,
        "order_index": p.order_index, "section_count": section_count,
        "current_version_id": p.current_version_id,
        "updated_at": iso(p.updated_at),
    }


def model_out(db: Session, m: models.ModelConfig, *, reveal_key: bool = False) -> dict:
    import json
    try:
        params = json.loads(m.params or "{}")
    except ValueError:
        params = {}
    return {
        "id": m.id, "provider_id": m.provider_id, "provider_name": m.provider.name,
        "purpose": m.purpose, "purpose_label": PURPOSE_LABEL.get(m.purpose, m.purpose),
        "model": m.model, "label": m.label, "params": params,
        "is_default": m.is_default, "enabled": m.enabled,
        "embed_dim": m.embed_dim, "embed_signature": m.embed_signature,
        "last_test_ok": m.last_test_ok, "last_test_at": iso(m.last_test_at),
        "last_test_message": m.last_test_message,
        "availability_status": m.availability_status or "unknown",
        "availability_checked_at": iso(m.availability_checked_at),
        "availability_reason": m.availability_reason or "",
        "missing_cycles": m.missing_cycles or 0,
    }


def provider_out(p: models.Provider) -> dict:
    from . import security
    protocol = getattr(p, "protocol", "") or models.DEFAULT_PROTOCOL
    status = p.catalog_status or "unknown"
    count = p.available_model_count or 0
    return {
        "id": p.id, "name": p.name, "base_url": p.base_url,
        "api_key_masked": security.mask_secret(p.api_key_enc),
        "has_key": bool(p.api_key_enc), "enabled": p.enabled,
        # protocol 是「该供应商怎么说话」，前端要显示、要能改；
        # protocol_label 给界面直接用，避免前后端各维护一份中文文案。
        "protocol": protocol,
        "protocol_label": PROTOCOL_LABEL.get(protocol, protocol),
        "catalog_status": p.catalog_status or "unknown",
        "catalog_error": p.catalog_error or "",
        "catalog_checked_at": iso(p.catalog_checked_at),
        "available_model_count": p.available_model_count or 0,
        "availability_count": count,
        "status": status,
        "source": "api" if status == "available" else "",
        "last_probe_at": iso(p.catalog_checked_at),
        "created_at": iso(p.created_at),
    }


# 老版默认模型的异常可能已经写入问答历史。这里只净化读取结果，不能依赖
# 当前配置里的密钥：供应商可能已删除/轮换，异常也可能包含 URL 或响应正文。
_HISTORY_PUBLIC_ERRORS = {
    "未配置可用模型", "供应商接口地址不合法", "无法连接供应商", "模型调用失败",
    "生成模型返回空内容", "这次回答没有生成完成，可以重新提问。",
}
_HISTORY_SAFE_NOTES = {
    "未配置 Embedding，使用离线哈希向量",
    "流式调用未返回 usage，token 数按字符数估算",
    "生成结果为空，已回退抽取式回答",
    *(f"{node}返回非 JSON，已使用规则判断" for node in
      ("意图分析节点", "查询路由节点", "覆盖度评估节点", "查询重写节点")),
}
_HISTORY_ERROR_NOTE_PREFIXES = (
    *(f"{node}降级为规则判断：" for node in
      ("意图分析节点", "查询路由节点", "覆盖度评估节点", "查询重写节点")),
    "通用回复降级为固定文案：", "流式生成中断：", "生成模型不可用：",
)
_HISTORY_NOTE_HIDDEN = "诊断信息已隐藏"
_EXTRACTIVE_PREFIX = "（离线演示模式：生成模型调用失败 —— "
_EXTRACTIVE_SUFFIX = "；以下内容由检索片段抽取整理）"
_EXTRACTIVE_FOOTER = "\n\n以上内容来自检索到的资料片段，可在右侧来源面板核对原文。"
# _suggestion_block 也可能把抽取式回答作为详情接在这个固定拒答前置句之后。
_REFUSAL_PREFIX = "现有资料不足以回答这个问题。\n\n"


def _history_error(value, *, fallback: str = "模型调用失败") -> str:
    """只返回确定安全的公开类别，绝不返回未知异常或供应商响应。"""
    if value is None or value == "":
        return ""
    if not isinstance(value, str):
        return fallback
    if value in _HISTORY_PUBLIC_ERRORS:
        return value
    # 老版 error_summary 可能把响应正文接在状态码后；只提取固定格式的数字。
    status = re.match(r"^供应商返回 ([0-9]{3})(?=$|[\s:：])", value)
    if status:
        return f"供应商返回 {status.group(1)}"
    if value.startswith("供应商接口地址"):
        return "供应商接口地址不合法"
    if value.startswith("网络请求失败"):
        return "无法连接供应商"
    return fallback


def _history_notes(value):
    """已知的非错误提示可保留；无法确认的内容按诊断信息隐藏。"""
    if not isinstance(value, list):
        return [] if value is None else [_HISTORY_NOTE_HIDDEN]
    cleaned = []
    for note in value:
        if isinstance(note, str) and note in _HISTORY_SAFE_NOTES:
            cleaned.append(note)
            continue
        if isinstance(note, str):
            prefix = next((p for p in _HISTORY_ERROR_NOTE_PREFIXES if note.startswith(p)), None)
            if prefix:
                cleaned.append(prefix + (_history_error(note[len(prefix):]) or "模型调用失败"))
                continue
        cleaned.append(_HISTORY_NOTE_HIDDEN)
    return cleaned


def _history_route(value, *, in_usage: bool = False, in_stats: bool = False,
                   route_object: bool = False):
    """净化 route 及其中各层 usage/stats 快照，不触及其他业务字段。"""
    if isinstance(value, list):
        return [_history_route(item, in_usage=in_usage, in_stats=in_stats,
                               route_object=route_object) for item in value]
    if not isinstance(value, dict):
        return value
    cleaned = {}
    for key, item in value.items():
        if key in {"hits", "kb_coverage"} and isinstance(item, dict):
            # 这些映射的键是用户查询或知识库名称，可能恰好叫 usage / stats。
            cleaned[key] = dict(item)
        elif key == "error" and route_object:
            cleaned[key] = _history_error(item, fallback="这次回答没有生成完成，可以重新提问。")
        elif key == "offline_reason" and in_usage:
            cleaned[key] = _history_error(item)
        elif key == "notes" and in_usage:
            cleaned[key] = _history_notes(item)
        elif key == "embedding_error" and in_stats:
            cleaned[key] = _history_error(item)
        elif key in {"usage", "stats"} and not isinstance(item, dict):
            # 这些快照应是对象；畸形字段可能整段都是异常，不能原样返回。
            cleaned[key] = {}
        else:
            cleaned[key] = _history_route(
                item, in_usage=in_usage or key == "usage", in_stats=in_stats or key == "stats",
                route_object=key == "route")
    return cleaned


def _history_extractive_body_is_backed(content: str, offset: int, evidence) -> bool:
    """核对旧抽取内容来自保存的证据，避免把伪造的错误正文当成回答。"""
    if not isinstance(evidence, list) or not evidence:
        return False
    candidates_by_evidence = []
    for item in evidence[:4]:
        if not isinstance(item, dict) or not isinstance(item.get("text"), str):
            return False
        text = item["text"]
        candidates = [part.strip() for part in re.split(r"(?<=[。！？；\n])", text)
                      if len(part.strip()) >= 10]
        candidates.extend([re.sub(r"\s*\|\s*", " · ", text.strip())[:220],
                           text.strip()[:200]])
        candidates_by_evidence.append(candidates)

    @lru_cache(maxsize=None)
    def matches(index: int, position: int) -> bool:
        if index == len(candidates_by_evidence):
            return content.startswith(_EXTRACTIVE_FOOTER, position)
        prefix = "\n\n- " if index == 0 else "\n- "
        for candidate in candidates_by_evidence[index]:
            part = prefix + candidate + f" [{index + 1}]"
            if content.startswith(part, position) and matches(index + 1, position + len(part)):
                return True
        return False

    return matches(0, offset)


def _history_content(content, route: dict, evidence):
    """只处理旧抽取式降级的固定开头，保留可核对的正文及拒答建议。"""
    if not isinstance(content, str):
        return content
    offset = len(_REFUSAL_PREFIX) if content.startswith(_REFUSAL_PREFIX) else 0
    if not content.startswith(_EXTRACTIVE_PREFIX, offset):
        return content
    reason_start = offset + len(_EXTRACTIVE_PREFIX)
    usage = route.get("usage")
    raw_reason = usage.get("offline_reason") if isinstance(usage, dict) else None
    # 整个 reason 必须与原始快照及头部匹配；供应商响应可伪造结束符和换行。
    # 快照缺失或格式不匹配时，不能可靠区分正文与异常，隐藏余下内容。
    end = reason_start + len(raw_reason) if isinstance(raw_reason, str) and raw_reason else -1
    if (end < 0 or not content.startswith(raw_reason + _EXTRACTIVE_SUFFIX, reason_start)
            or not _history_extractive_body_is_backed(
                content, end + len(_EXTRACTIVE_SUFFIX), evidence)):
        return content[:offset] + _EXTRACTIVE_PREFIX + "模型调用失败" + _EXTRACTIVE_SUFFIX
    reason = _history_error(raw_reason) or "模型调用失败"
    return content[:reason_start] + reason + content[end:]


def message_out(m: models.Message) -> dict:
    def _load(raw, default):
        try:
            return json.loads(raw or "")
        except (ValueError, TypeError):
            return default

    route = _load(m.route, {})
    route = route if isinstance(route, dict) else {}
    evidence = _load(m.evidence, [])
    content = m.content
    if m.role == "assistant":
        content = _history_content(content, route, evidence)
        route = _history_route(route, route_object=True)
    # 老消息（suggestions / refusal_reason 还没落库时写入的）与损坏数据都要能读：
    # 类型不对就退回缺省值，绝不让一条历史消息把整个会话接口打挂。
    suggestions = route.get("suggestions")
    if not isinstance(suggestions, list):
        suggestions = []
    refusal_reason = route.get("refusal_reason")
    if not isinstance(refusal_reason, str):
        refusal_reason = ""
    return {
        "id": m.id, "role": m.role, "content": content,
        "kb_ids": _load(m.kb_ids, []), "evidence": evidence,
        "route": route, "latency_ms": m.latency_ms, "created_at": iso(m.created_at),
        # 生成状态（ok / pending / failed）：离开页面再回来时，前端靠它判断
        # 「这轮回答还在生成」还是「生成失败」，而不是把空内容当成正常回答。
        # 老库补列后是 'ok'，读不到时也按正常处理。
        "status": (m.status or "ok"),
        # 历史消息也要能还原「当时是否证据不足」「消耗了多少模型调用」，
        # 否则刷新页面后统计信息全部丢失，前端只能靠猜。
        "insufficient": bool(route.get("insufficient", False)),
        "usage": route.get("usage", {}),
        # 与当次 ask 返回完全等价：拒答建议区块、判定原因都要能从历史读回，
        # 否则刷新一次页面，用户看到的就是一条没有出路的「证据不足」。
        "suggestions": suggestions,
        "refusal_reason": refusal_reason,
    }


def conversation_out(c: models.Conversation, *, message_count: int = 0) -> dict:
    import json
    try:
        kb_ids = json.loads(c.kb_ids or "[]")
    except ValueError:
        kb_ids = []
    return {
        "id": c.id, "title": c.title, "kb_ids": kb_ids,
        "message_count": message_count,
        "pinned": bool(c.pinned),
        "created_at": iso(c.created_at), "updated_at": iso(c.updated_at),
    }


# ------------------------------------------------------------------ 个人 Agent
def _json_value(raw, default):
    try:
        value = json.loads(raw or "")
    except (ValueError, TypeError):
        return default
    return value if isinstance(value, type(default)) else default


def agent_message_out(m: models.AgentMessage, *, core_name: str = "") -> dict:
    return {
        "id": m.id,
        "session_id": m.session_id,
        "role": m.role,
        "content": m.content,
        "core_id": m.core_id,
        "core_name": core_name,
        "model_label": m.model_label,
        "evidence": _json_value(m.evidence, []),
        "meta": _json_value(m.meta, {}),
        "status": m.status or "ok",
        "latency_ms": m.latency_ms,
        "created_at": iso(m.created_at),
    }


def agent_session_out(
    s: models.AgentSession,
    *,
    message_count: int = 0,
    core_name: str = "",
    model_label: str = "",
) -> dict:
    # 不再返回 kb_ids：个人 Agent 不检索知识库。列还留在库里（历史 kb 会话），
    # 由 routers/agent.py 按 core_id 判断「核心已下线」并给切换指引。
    return {
        "id": s.id,
        "title": s.title,
        "core_id": s.core_id,
        "core_name": core_name,
        "model_config_id": s.model_config_id,
        "model_label": model_label,
        "workspace": s.workspace,
        "status": s.status or "idle",
        "message_count": message_count,
        "created_at": iso(s.created_at),
        "updated_at": iso(s.updated_at),
    }
