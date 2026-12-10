"""供应商模型目录自动同步。

后台 daemon 线程按固定间隔探测启用的供应商。只有 `source=api`、无 error 且
items 非空的结果才是可信目录；builtin 回退或探测失败只清空快照与可用数，
不修改本地模型的启用/默认/测试状态。
"""
from __future__ import annotations

import logging
import threading
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from .. import config, models, serializers
from ..db import SessionLocal
from . import llm, model_defaults

log = logging.getLogger("wrk.model_catalog")

_stop = threading.Event()
_thread: threading.Thread | None = None
_start_lock = threading.Lock()
_audit_lock = threading.Lock()


discover_models = llm.discover_models


def _trusted_result(result: dict) -> bool:
    return (result.get("source") == "api" and not result.get("error")
            and bool(result.get("items")))


def _error_text(result: dict) -> str:
    return llm.error_summary(Exception(result.get("error") or ""), limit=300)


def _audit(db: Session, action: str, supplier: models.Provider,
           model: str, detail: str) -> None:
    db.add(models.AuditLog(
        user_id=None, username="system", action=action,
        target=f"{supplier.name}/{model}", detail=detail[:2000],
    ))


def _clear_snapshot(db: Session, supplier: models.Provider, reason: str) -> None:
    db.execute(
        update(models.ModelConfig)
        .where(models.ModelConfig.provider_id == supplier.id)
        .values(
            availability_status="unknown",
            availability_checked_at=None,
            availability_reason="",
            missing_cycles=0,
        )
    )
    db.flush()
    db.execute(
        delete(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == supplier.id)
    )
    supplier.catalog_status = "unavailable"
    supplier.catalog_error = reason[:500]
    supplier.catalog_checked_at = models.utcnow()
    supplier.available_model_count = 0
    db.add(supplier)
    db.commit()


def _referenced_model_ids(db: Session, supplier: models.Provider) -> set[int]:
    ids: set[int] = set()
    columns = (
        models.KnowledgeBase.embed_model_id,
        models.Message.model_config_id,
        models.AgentSession.model_config_id,
        models.ModelPrice.model_config_id,
    )
    for column in columns:
        ids.update(row[0] for row in db.execute(select(column).where(column.is_not(None))))
    if ids:
        ids.intersection_update(
            db.scalars(select(models.ModelConfig.id).where(models.ModelConfig.id.in_(ids)))
        )
    embedding = llm.active_embedding(db)[0]
    if embedding is not None:
        ids.add(embedding.id)

    from .agent import plugins

    labels = {
        row[0] for row in db.execute(
            select(models.AgentMessage.model_label).where(models.AgentMessage.model_label != "")
        )
    }
    for cfg in db.execute(
        select(models.ModelConfig).join(
            models.Provider, models.Provider.id == models.ModelConfig.provider_id)
        .where(models.ModelConfig.provider_id == supplier.id)
    ).scalars().all():
        if plugins.model_label(cfg, supplier) in labels:
            ids.add(cfg.id)
    return ids


def _switch_llm_default(db: Session, supplier: models.Provider,
                        available_models: set[tuple[str, int, str]],
                        checked_at) -> None:
    current = db.execute(
        select(models.ModelConfig).where(
            models.ModelConfig.provider_id == supplier.id,
            models.ModelConfig.purpose == models.ModelPurpose.llm.value,
            models.ModelConfig.is_default.is_(True),
        )
    ).scalars().first()
    if current is not None and current.availability_status != "missing":
        previous = db.execute(
            select(func.count(models.ModelConfig.id)).where(
                models.ModelConfig.purpose == models.ModelPurpose.llm.value,
                models.ModelConfig.is_default.is_(True),
            )
        ).scalar() or 0
        if previous > 1:
            model_defaults.clear_default(
                db, models.ModelPurpose.llm.value, keep_id=current.id)
        return
    if current is None:
        global_default = db.execute(
            select(models.ModelConfig).where(
                models.ModelConfig.purpose == models.ModelPurpose.llm.value,
                models.ModelConfig.is_default.is_(True),
            )
        ).scalars().first()
        if global_default is not None:
            return
    candidate = db.execute(
        select(models.ModelConfig)
        .join(models.Provider, models.Provider.id == models.ModelConfig.provider_id)
        .where(
            models.ModelConfig.provider_id == supplier.id,
            models.ModelConfig.purpose == models.ModelPurpose.llm.value,
            models.ModelConfig.enabled.is_(True),
            models.Provider.enabled.is_(True),
            models.ModelConfig.availability_status == "available",
        )
        .order_by(
            models.ModelConfig.last_test_ok.is_(True).desc(),
            models.ModelConfig.last_test_at.desc().nulls_last(),
            models.ModelConfig.id.desc(),
        )
    ).scalars().first()
    if candidate is None:
        return
    candidate_key = (candidate.provider_id, candidate.purpose, candidate.model)
    if candidate_key not in available_models:
        return
    model_defaults.clear_default(db, models.ModelPurpose.llm.value, keep_id=candidate.id)
    candidate.is_default = True
    candidate.availability_checked_at = checked_at
    db.add(candidate)
    old_model = current.model if current is not None else ""
    _audit(
        db, "model_catalog_auto_default", supplier, candidate.model,
        "依据=可信API目录; 原因=本供应商默认缺失; "
        f"old_default={old_model}; new_default={candidate.model}; "
        f"last_test_ok={candidate.last_test_ok}",
    )


def sync_provider(db: Session, supplier: models.Provider) -> dict[str, Any]:
    """探测并应用单个供应商目录；返回本次是否被采信。"""
    result = discover_models(db, supplier)
    if not _trusted_result(result):
        reason = _error_text(result)
        if result.get("source") == "builtin" and not reason:
            reason = "内置目录不是可信的当前目录"
        _clear_snapshot(db, supplier, reason)
        return {"applied": False, "source": result.get("source"), "error": reason}

    checked_at = models.utcnow()
    items = result["items"]
    catalog_models: list[tuple[str, str]] = []
    for item in items:
        model = str(item.get("model") or "").strip()
        if not model:
            continue
        purpose = str(item.get("purpose_hint") or models.ModelPurpose.llm.value)
        if purpose not in {p.value for p in models.ModelPurpose}:
            purpose = models.ModelPurpose.llm.value
        catalog_models.append((model, purpose))

    available_models = {(supplier.id, purpose, model) for model, purpose in catalog_models}
    referenced_ids = _referenced_model_ids(db, supplier)
    existing = db.execute(
        select(models.ModelConfig).where(models.ModelConfig.provider_id == supplier.id)
    ).scalars().all()
    existing_pairs = {(row.purpose, row.model): row for row in existing}
    default_ids = {row.id for row in existing if row.is_default}

    for model, purpose in catalog_models:
        cfg = existing_pairs.get((purpose, model))
        if cfg is None:
            cfg = models.ModelConfig(
                provider_id=supplier.id, purpose=purpose, model=model,
                label=str(next(
                    (item.get("label") for item in items
                     if item.get("model") == model), ""))[:128] or model,
                params="{}", is_default=False, enabled=True,
            )
            db.add(cfg)
            db.flush()
            existing_pairs[(purpose, model)] = cfg
        cfg.availability_status = "available"
        cfg.availability_checked_at = checked_at
        cfg.availability_reason = "供应商 API 当前目录可见"
        cfg.missing_cycles = 0
        db.add(cfg)

    for cfg in existing:
        if (supplier.id, cfg.purpose, cfg.model) in available_models:
            continue
        cfg.availability_status = "missing"
        cfg.availability_checked_at = checked_at
        cfg.availability_reason = "供应商 API 当前目录不可见"
        cfg.missing_cycles = (cfg.missing_cycles or 0) + 1
        deletable = (
            cfg.enabled
            and cfg.id not in referenced_ids
            and cfg.id not in default_ids
            and cfg.purpose != models.ModelPurpose.embedding.value
            and cfg.missing_cycles >= config.MODEL_CATALOG_MISSING_DELETE_CYCLES
        )
        if deletable:
            _audit(
                db, "model_catalog_auto_delete", supplier, cfg.model,
                f"依据=连续{cfg.missing_cycles}个成功API周期未出现; "
                f"purpose={cfg.purpose}; result=deleted",
            )
            db.delete(cfg)
        else:
            _audit(
                db, "model_catalog_auto_delete_skipped", supplier, cfg.model,
                f"依据=连续{cfg.missing_cycles}个成功API周期未出现; "
                f"purpose={cfg.purpose}; result=protected",
            )
            db.add(cfg)

    db.execute(
        delete(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == supplier.id)
    )
    for model, purpose in catalog_models:
        db.add(models.ProviderModelCatalog(
            provider_id=supplier.id, model=model,
            label=str(next(
                (item.get("label") for item in items if item.get("model") == model), ""))[:128],
            purpose_hint=purpose, checked_at=checked_at,
        ))

    supplier.catalog_status = "available"
    supplier.catalog_error = ""
    supplier.catalog_checked_at = checked_at
    supplier.available_model_count = len(catalog_models)
    db.add(supplier)
    with _audit_lock:
        _switch_llm_default(db, supplier, available_models, checked_at)
        db.commit()
    return {"applied": True, "source": result.get("source"), "error": ""}


def sync_enabled_providers() -> dict[str, int]:
    """供定时器与手动调用：逐个供应商同步，单个失败不影响后续。"""
    with SessionLocal() as db:
        suppliers = db.execute(
            select(models.Provider).where(models.Provider.enabled.is_(True))
        ).scalars().all()
    synced = 0
    failed = 0
    for supplier in suppliers:
        with SessionLocal() as db:
            row = db.get(models.Provider, supplier.id)
            if row is None or not row.enabled:
                continue
            try:
                result = sync_provider(db, row)
                synced += int(result["applied"])
                failed += int(not result["applied"])
            except Exception as exc:
                failed += 1
                log.warning("供应商 %s 模型目录同步失败：%s", row.name,
                            llm.error_summary(exc, limit=300))
    return {"synced": synced, "failed": failed}


def _loop() -> None:
    while not _stop.is_set():
        try:
            sync_enabled_providers()
        except Exception as exc:      # pragma: no cover - 后台任务不能自己死掉
            log.warning("模型目录同步轮次失败：%s", llm.error_summary(exc, limit=300))
        _stop.wait(config.MODEL_CATALOG_SYNC_INTERVAL)


def start() -> None:
    """启动同步守护线程；可用环境变量关闭。"""
    global _thread
    if not config.MODEL_CATALOG_SYNC_ENABLED:
        return
    with _start_lock:
        if _thread is not None and _thread.is_alive():
            return
        _stop.clear()
        _thread = threading.Thread(target=_loop, name="wrk-model-catalog-sync", daemon=True)
        _thread.start()
        log.info("模型目录同步已启动：间隔 %.0fs", config.MODEL_CATALOG_SYNC_INTERVAL)


def stop() -> None:
    global _thread
    with _start_lock:
        _stop.set()
        thread = _thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=3)
        _thread = None


def running() -> bool:
    return bool(_thread is not None and _thread.is_alive())


def catalog_items(db: Session, provider_id: int) -> list[dict[str, Any]]:
    """返回持久化目录快照，并标记本地是否已导入。"""
    rows = db.execute(
        select(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == provider_id)
        .order_by(models.ProviderModelCatalog.id)
    ).scalars().all()
    imported = {
        (row.purpose, row.model)
        for row in db.execute(
            select(models.ModelConfig).where(models.ModelConfig.provider_id == provider_id)
        ).scalars().all()
    }
    return [{
        "model": row.model, "label": row.label, "purpose_hint": row.purpose_hint,
        "checked_at": serializers.iso(row.checked_at),
        "already_imported": (row.purpose_hint, row.model) in imported,
    } for row in rows]
