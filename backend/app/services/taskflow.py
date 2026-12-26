"""任务状态流转：重试排队、失败回写、文档/版本/知识库状态同步。

这里有两条硬约束，都是踩过的真实缺陷：

1. **重试必须复用同一条任务记录**。旧实现每次点「重试」都 `INSERT` 一条新任务，
   用户点三次任务列表里就多三条，同一份文档还会被并发解析三遍；
   而「重试了几次」这件事本来就该是同一行上的一个计数，不是一堆重复行。
2. **任务状态变化必须同步到文档/版本/知识库**。任务列表显示「失败」、
   上面的文档却还停在「索引中」，是用户看到过的最典型的自相矛盾。
   任务表只是执行记录，文档状态才是用户判断「这份文档能不能用」的依据。

所以：任何改任务状态的地方（手动重试、中断恢复、执行失败）都走这里的函数，
不要各自 `task.status = ...` 之后只提交一半。
"""
from __future__ import annotations

import json
import logging
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.orm import Session

from .. import db as db_module, models, serializers
from ..db import SessionLocal
from . import cost
from . import errors as error_text

log = logging.getLogger("wrk.taskflow")


class WikiStopped(Exception):
    """用户请求停止当前任务的 Wiki 阶段。"""


class StaleRun(Exception):
    """任务已被恢复或重试，旧执行不得再提交结果。"""


def start_wiki(db: Session, task: models.Task, run_token: str, *,
               progress: int | None = None) -> int:
    """公开 Wiki 阶段，返回开始时的停止代次。"""
    values = {"wiki_active": True, "stage": "生成 Wiki 页面", "wiki_started_at": models.utcnow()}
    if progress is not None:
        values["progress"] = progress
    changed = db.execute(update(models.Task).where(
        models.Task.id == task.id, models.Task.status == models.TaskStatus.running.value,
        models.Task.run_token == run_token,
    ).values(**values))
    if changed.rowcount != 1:
        raise StaleRun()
    db.commit()
    return db.execute(select(models.KnowledgeBase.wiki_stop_epoch).where(
        models.KnowledgeBase.id == task.kb_id
    )).scalar_one()


def check_wiki_stop(task_id: int, run_token: str, worker_db: Session) -> None:
    """使用同一数据库的独立短会话检查停止信号及执行代次。"""
    bind = worker_db.get_bind()
    # 首选独立进度池，池满时尝试交互池；自定义数据库则直接使用其自身的连接池。
    # 内存 SQLite 的同名 URL 可能对应完全不同的数据库，不能只比较 URL。
    memory = bind.dialect.name == "sqlite" and bind.url.database in (None, "", ":memory:")
    candidates = []
    for factory in (db_module.ProgressSessionLocal, db_module.SessionLocal, SessionLocal):
        candidate_bind = factory.kw.get("bind")
        if factory in candidates or candidate_bind is None:
            continue
        if candidate_bind is bind or (not memory and candidate_bind.url == bind.url):
            candidates.append(factory)
    candidates.append(lambda: Session(bind=bind, autoflush=False, expire_on_commit=False))
    statement = select(
        models.Task.status, models.Task.run_token, models.Task.wiki_active,
        models.Task.wiki_stop_requested,
    ).where(models.Task.id == task_id)
    for index, factory in enumerate(candidates):
        try:
            with factory() as db:
                row = db.execute(statement).one_or_none()
            break
        except SQLAlchemyTimeoutError:
            if index == len(candidates) - 1:
                raise
    if not row or row.status != models.TaskStatus.running.value or row.run_token != run_token or not row.wiki_active:
        raise StaleRun()
    if row.wiki_stop_requested:
        raise WikiStopped()


def finish_wiki(db: Session, task: models.Task, run_token: str, epoch: int, *,
                complete: bool) -> None:
    """与停止请求原子竞争；旧生成不能清除较新的停止标记。"""
    changed = db.execute(
        update(models.Task).where(
            models.Task.id == task.id,
            models.Task.status == models.TaskStatus.running.value,
            models.Task.run_token == run_token,
            models.Task.wiki_active.is_(True),
            models.Task.wiki_stop_requested.is_(False),
        ).values(wiki_active=False, stage="Wiki 生成完成")
    )
    if changed.rowcount != 1:
        db.rollback()
        check_wiki_stop(task.id, run_token, db)
        raise StaleRun()
    if complete:
        db.execute(update(models.KnowledgeBase).where(
            models.KnowledgeBase.id == task.kb_id,
            models.KnowledgeBase.wiki_stop_epoch == epoch,
        ).values(wiki_incomplete=False, wiki_ready_started_at=task.wiki_started_at)
          .execution_options(synchronize_session=False))
    kb = db.get(models.KnowledgeBase, task.kb_id)
    if kb:
        db.refresh(kb, attribute_names=["wiki_incomplete"])
        if kb.wiki_incomplete:
            kb.status = models.KbStatus.partial.value
            kb.status_detail = "Wiki 尚未完整生成，正在使用分块索引"
            db.add(kb)


def record_wiki_publication(db: Session, task_id: int, run_token: str) -> None:
    """与页面同一事务记录最后一次发布，用于判断恢复队列是否仍影响索引。"""
    changed = db.execute(update(models.Task).where(
        models.Task.id == task_id,
        models.Task.status == models.TaskStatus.running.value,
        models.Task.run_token == run_token,
        models.Task.wiki_active.is_(True),
        models.Task.wiki_stop_requested.is_(False),
    ).values(wiki_last_changed_at=models.utcnow()))
    if changed.rowcount != 1:
        check_wiki_stop(task_id, run_token, db)
        raise StaleRun()


def sync_wiki_stopped(db: Session, task: models.Task) -> None:
    """保留文档索引，并根据当前 Wiki 完整状态同步知识库。"""
    task.wiki_active = False
    if not task.kb_id:
        return
    kb = db.get(models.KnowledgeBase, task.kb_id)
    if not kb:
        return
    db.flush()
    # 此时调用方已取得任务写锁；重读知识库以免旧执行覆盖较新重建的状态。
    db.refresh(kb)
    other_active = db.execute(
        select(models.Task.id).where(
            models.Task.kb_id == task.kb_id, models.Task.id != task.id,
            models.Task.status.in_([models.TaskStatus.queued.value, models.TaskStatus.running.value]),
        ).limit(1)
    ).first()
    if other_active:
        return
    if not kb.wiki_incomplete:
        # 另一轮完整重建可能已经覆盖此次停止，或排队任务尚未改变索引。
        from . import ingest
        ingest._refresh_kb_status(db, kb, commit=False)
        return
    chunks = db.execute(select(func.count(models.Chunk.id)).where(
        models.Chunk.kb_id == kb.id
    )).scalar() or 0
    if chunks:
        kb.status = models.KbStatus.partial.value
        kb.status_detail = "Wiki 生成已停止，已有分块索引仍可使用"
    else:
        kb.status = models.KbStatus.empty.value
        kb.status_detail = "Wiki 生成已停止"
    db.add(kb)


# ------------------------------------------------------------------ payload
def task_payload(task: models.Task) -> dict:
    """任务 payload 一律当 dict 用；老数据可能是空串或数组，容错。"""
    try:
        data = json.loads(task.payload or "{}")
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def retry_history(task: models.Task) -> dict:
    hist = task_payload(task).get("retry")
    return hist if isinstance(hist, dict) else {}


def _write_payload(task: models.Task, data: dict) -> None:
    task.payload = json.dumps(data, ensure_ascii=False)


# ------------------------------------------------------------------ 重试
def requeue(db: Session, task: models.Task, *, reason: str = "已重新排队") -> dict:
    """把一条已结束的任务原地打回队列，返回更新后的重试历史。

    - 不新建任务行：任务列表里永远是「这份文档的一条记录」，重试次数记在
      `payload.retry.count` 上，`attempts` 归零后重新累计。
    - `attempts` 归零是给「中断自动恢复」重新发一份预算（见 worker
      MAX_RESUME_ATTEMPTS）；累计执行次数保留在 `payload.retry.previous_attempts`。
    - 上一次的错误不丢：挪进 `payload.retry.last_error`，前端作为「上次失败原因」
      展示，任务行的 error 清空才能正常显示「排队中」。
    """
    payload = task_payload(task)
    hist = payload.get("retry")
    hist = hist if isinstance(hist, dict) else {}

    hist["count"] = int(hist.get("count") or 0) + 1
    hist["previous_attempts"] = int(hist.get("previous_attempts") or 0) + int(task.attempts or 0)
    if task.error:
        hist["last_error"] = error_text.normalize_public_error(task.error)[:500]
    # 和 API 输出同一个时间出口：重试历史里的时间也必须是带时区的 UTC
    hist["at"] = serializers.iso(models.utcnow())
    hist["reason"] = reason
    payload["retry"] = hist
    _write_payload(task, payload)

    task.status = models.TaskStatus.queued.value
    task.stage = "排队中"
    task.progress = 0
    task.wiki_active = False
    task.wiki_stop_requested = False
    task.wiki_stop_requested_at = None
    # 重试复用任务 ID；新排队代次也必须与旧请求区分。
    task.run_token = uuid.uuid4().hex
    task.error = ""
    cost.preserve_legacy_before_retry(db, task)
    task.result = "{}"
    task.attempts = 0
    task.started_at = None
    task.finished_at = None
    db.add(task)
    return hist


# ------------------------------------------------------------------ 状态同步
def sync_running(db: Session, task: models.Task, *, detail: str = "已重新排队，等待处理") -> None:
    """任务重新排队 / 开始执行：版本、文档、知识库一起回到「索引中」。"""
    if task.doc_version_id:
        ver = db.get(models.DocumentVersion, task.doc_version_id)
        if ver:
            ver.status = models.TaskStatus.queued.value
            ver.status_detail = detail
            db.add(ver)
    if task.doc_id:
        doc = db.get(models.Document, task.doc_id)
        if doc and not doc.deleted:
            doc.status = models.KbStatus.indexing.value
            doc.status_detail = detail
            db.add(doc)
    if task.kb_id:
        kb = db.get(models.KnowledgeBase, task.kb_id)
        if kb:
            kb.status = models.KbStatus.indexing.value
            kb.status_detail = "正在处理文档"
            db.add(kb)


def sync_failure(db: Session, task: models.Task, err: str) -> None:
    """任务失败：版本/文档标 failed，知识库按「还有没有可用索引」决定 partial/failed。

    知识库不能无条件标 failed：旧版本分块是保留的（新版本成功入库后才下线），
    检索仍能命中；标 failed 会让用户以为整个库不可用而停止提问。
    """
    detail = (error_text.normalize_public_error(err) or "处理失败，请重试")[:500]
    if task.doc_version_id:
        ver = db.get(models.DocumentVersion, task.doc_version_id)
        if ver:
            ver.status = models.TaskStatus.failed.value
            ver.status_detail = detail
            db.add(ver)
    if task.doc_id:
        doc = db.get(models.Document, task.doc_id)
        if doc and not doc.deleted:
            doc.status = models.KbStatus.failed.value
            doc.status_detail = detail
            db.add(doc)
    if task.kb_id:
        kb = db.get(models.KnowledgeBase, task.kb_id)
        if kb:
            remaining = db.execute(
                select(func.count(models.Chunk.id)).where(models.Chunk.kb_id == kb.id)
            ).scalar() or 0
            if remaining:
                kb.status = models.KbStatus.partial.value
                kb.status_detail = (
                    f"部分文档处理失败，仍有 {remaining} 个索引单元可用；"
                    f"最近错误：{detail[:200]}"
                )
            else:
                kb.status = models.KbStatus.failed.value
                kb.status_detail = detail
            db.add(kb)


# ------------------------------------------------------------------ 查询
def latest_version(db: Session, doc_id: int) -> models.DocumentVersion | None:
    return db.execute(
        select(models.DocumentVersion)
        .where(models.DocumentVersion.doc_id == doc_id)
        .order_by(models.DocumentVersion.version_no.desc())
    ).scalars().first()


def ingest_tasks_for_version(db: Session, version_id: int) -> list[models.Task]:
    return list(db.execute(
        select(models.Task)
        .where(
            models.Task.doc_version_id == version_id,
            models.Task.kind == models.TaskKind.ingest_document.value,
        )
        .order_by(models.Task.id.desc())
    ).scalars().all())


def active_task(tasks: list[models.Task]) -> models.Task | None:
    """排队中 / 执行中的那条（同一版本最多允许一条）。"""
    for t in tasks:
        if t.status in (models.TaskStatus.queued.value, models.TaskStatus.running.value):
            return t
    return None


def collapse_queued_duplicates(db: Session, tasks: list[models.Task], keep: models.Task) -> int:
    """把同一版本多余的「排队中」任务合并进 keep，返回合并条数。

    旧版重试接口每点一次就插一条 queued 任务，一份文档可能排着三份一样的活。
    这些任务还没执行，标成 failed 并写明原因即可，不会丢任何已发生的工作。
    """
    merged = 0
    for t in tasks:
        if t.id == keep.id or t.status != models.TaskStatus.queued.value:
            continue
        t.status = models.TaskStatus.failed.value
        t.stage = "失败"
        t.error = f"重复的排队任务，已合并到 #{keep.id}"
        t.finished_at = models.utcnow()
        db.add(t)
        merged += 1
    if merged:
        log.info("合并同一版本的重复排队任务 %d 条 → #%s", merged, keep.id)
    return merged
