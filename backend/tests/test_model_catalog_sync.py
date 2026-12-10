"""供应商模型目录自动同步：快照、自动增删与默认模型切换。"""
from __future__ import annotations

import datetime as dt
import uuid

import pytest
from sqlalchemy import func
from sqlalchemy import select, update

from app import models, serializers
from app.services import agent, llm, model_catalog


@pytest.fixture()
def provider(db_session):
    created = []

    def _make(name: str, enabled: bool = True):
        name = f"{name}-{uuid.uuid4().hex[:8]}"
        old = db_session.scalars(
            select(models.Provider).where(models.Provider.name == name)
        ).first()
        if old is not None:
            for cfg in db_session.scalars(
                    select(models.ModelConfig).where(
                        models.ModelConfig.provider_id == old.id)
            ).all():
                db_session.delete(cfg)
            db_session.delete(old)
            db_session.commit()
        row = models.Provider(
            name=name, base_url="http://127.0.0.1:9/v1", api_key_enc="",
            enabled=enabled, protocol="openai",
        )
        db_session.add(row)
        db_session.commit()
        created.append(row.id)
        db_session.expire_all()
        return row

    yield _make

    for provider_id in created:
        row = db_session.get(models.Provider, provider_id)
        if row is not None:
            db_session.delete(row)
    db_session.commit()


def _add_model(db, supplier, model: str, purpose: str = "llm", **kwargs) -> models.ModelConfig:
    cfg = models.ModelConfig(
        provider_id=supplier.id, purpose=purpose, model=model,
        label=kwargs.pop("label", model), params="{}",
        is_default=kwargs.pop("is_default", False),
        enabled=kwargs.pop("enabled", True),
        last_test_ok=kwargs.pop("last_test_ok", None),
        last_test_at=kwargs.pop("last_test_at", None),
        **kwargs,
    )
    db.add(cfg)
    db.commit()
    db.expire_all()
    return cfg


def _fake_discovery(monkeypatch, payload: dict):
    calls = []

    def fake(db, supplier):
        calls.append(supplier.id)
        return dict(payload)

    monkeypatch.setattr(model_catalog, "discover_models", fake)
    return calls


def test_successful_api_discovery_persists_snapshot_and_availability(
        db_session, provider, monkeypatch):
    supplier = provider("目录-成功")
    old = _add_model(db_session, supplier, "old-model")
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "old-model", "label": "旧模型", "purpose_hint": "llm"},
            {"model": "new-model", "label": "新模型", "purpose_hint": "llm"},
        ],
    })

    result = model_catalog.sync_provider(db_session, supplier)

    assert result["applied"] is True
    assert db_session.get(models.ModelConfig, old.id).availability_status == "available"
    created = db_session.scalars(
        select(models.ModelConfig).where(models.ModelConfig.model == "new-model")
    ).first()
    assert created is not None
    assert created.enabled is True and created.is_default is False
    assert created.availability_status == "available"
    catalog = db_session.scalars(
        select(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == supplier.id)
    ).all()
    assert {row.model for row in catalog} == {"old-model", "new-model"}
    refreshed = db_session.get(models.Provider, supplier.id)
    assert refreshed.available_model_count == 2
    assert refreshed.catalog_status == "available"


def test_failed_discovery_clears_snapshot_but_keeps_local_config(
        db_session, provider, monkeypatch):
    supplier = provider("目录-失败")
    cfg = _add_model(
        db_session, supplier, "kept-model", is_default=True,
        last_test_ok=True, last_test_at=dt.datetime(2026, 1, 1),
        availability_status="available", availability_checked_at=models.utcnow(),
    )
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "HTTP 503", "items": [],
    })

    result = model_catalog.sync_provider(db_session, supplier)

    assert result["applied"] is False
    refreshed_cfg = db_session.get(models.ModelConfig, cfg.id)
    assert refreshed_cfg.availability_status == "unknown"
    assert refreshed_cfg.availability_checked_at is None
    assert refreshed_cfg.missing_cycles == 0
    assert refreshed_cfg.enabled is True
    assert refreshed_cfg.is_default is True
    assert refreshed_cfg.last_test_ok is True
    assert refreshed_cfg.last_test_at == dt.datetime(2026, 1, 1)
    assert db_session.scalars(
        select(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == supplier.id)
    ).all() == []
    refreshed = db_session.get(models.Provider, supplier.id)
    assert refreshed.available_model_count == 0
    assert refreshed.catalog_status == "unavailable"


def test_builtin_catalog_is_not_trusted(db_session, provider, monkeypatch):
    supplier = provider("目录-builtin")
    _fake_discovery(monkeypatch, {
        "source": "builtin", "error": "403", "items": [
            {"model": "claude", "label": "Claude", "purpose_hint": "llm"},
        ],
    })

    result = model_catalog.sync_provider(db_session, supplier)

    assert result["applied"] is False
    assert db_session.scalars(
        select(models.ProviderModelCatalog).where(
            models.ProviderModelCatalog.provider_id == supplier.id)
    ).all() == []
    assert db_session.get(models.Provider, supplier.id).available_model_count == 0


def test_missing_low_risk_model_is_deleted_after_three_success_cycles(
        db_session, provider, monkeypatch):
    supplier = provider("目录-删除")
    cfg = _add_model(db_session, supplier, "gone-model", enabled=True,
                     id=9_000_000 + supplier.id)
    db_session.execute(
        update(models.ModelConfig)
        .where(models.ModelConfig.id == cfg.id)
        .values(is_default=False)
    )
    db_session.commit()
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "embed-model", "label": "向量", "purpose_hint": "embedding"},
        ],
    })

    for expected_missing in (1, 2):
        model_catalog.sync_provider(db_session, supplier)
        assert db_session.get(models.ModelConfig, cfg.id).missing_cycles == expected_missing

    model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, cfg.id) is None


def test_protected_missing_models_are_marked_not_deleted(
        db_session, provider, monkeypatch):
    supplier = provider("目录-保护")
    default_model = _add_model(db_session, supplier, "default-model", is_default=True)
    embedding_model = _add_model(db_session, supplier, "embed-model", purpose="embedding")
    vision_model = _add_model(db_session, supplier, "vision-model", purpose="vision")
    low_risk_model = _add_model(db_session, supplier, "low-risk-model")
    price = models.ModelPrice(model_config_id=vision_model.id)
    db_session.add(price)
    active_embedding = db_session.execute(
        select(models.ModelConfig.id).where(
            models.ModelConfig.purpose == "embedding",
            models.ModelConfig.is_default.is_(True),
        )
    ).first()
    if active_embedding is not None:
        db_session.execute(
            update(models.ModelConfig)
            .where(models.ModelConfig.id == active_embedding[0])
            .values(is_default=False)
        )
    embedding_model.is_default = True
    db_session.add(embedding_model)
    default_model.availability_status = "missing"
    db_session.add_all([default_model, embedding_model, vision_model, low_risk_model])
    db_session.commit()
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "embed-model", "label": "向量", "purpose_hint": "embedding"},
            {"model": "vision-model", "label": "视觉", "purpose_hint": "vision"},
        ],
    })

    for _ in range(3):
        model_catalog.sync_provider(db_session, supplier)

    protected = db_session.scalars(
        select(models.ModelConfig).where(
            models.ModelConfig.id.in_([
                default_model.id, embedding_model.id, vision_model.id])
        )
    ).all()
    assert len(protected) == 3
    statuses = {row.model: row.availability_status for row in protected}
    assert statuses["default-model"] == "missing"
    assert statuses["embed-model"] == "available"
    assert statuses["vision-model"] == "available"
    assert db_session.get(models.ModelConfig, low_risk_model.id) is None


def test_auto_switch_default_llm_uses_test_history(db_session, provider, monkeypatch):
    supplier = provider("目录-切换")
    old_default = _add_model(db_session, supplier, "old-default", is_default=True,
                             last_test_ok=True)
    worse = _add_model(db_session, supplier, "worse", last_test_ok=False)
    best = _add_model(db_session, supplier, "best", last_test_ok=True,
                      last_test_at=dt.datetime(2026, 6, 1))
    payload = {
        "source": "api", "error": "", "items": [
            {"model": "old-default", "label": "旧默认", "purpose_hint": "llm"},
            {"model": "worse", "label": "较差", "purpose_hint": "llm"},
            {"model": "best", "label": "最佳", "purpose_hint": "llm"},
        ],
    }
    _fake_discovery(monkeypatch, payload)

    model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, old_default.id).is_default is True
    assert db_session.get(models.ModelConfig, best.id).is_default is False

    payload["items"] = [item for item in payload["items"]
                        if item["model"] != "old-default"]
    model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, old_default.id).is_default is False
    assert db_session.get(models.ModelConfig, best.id).is_default is True
    assert db_session.get(models.ModelConfig, worse.id).is_default is False


def test_embedding_and_vision_are_never_auto_switched(db_session, provider, monkeypatch):
    supplier = provider("目录-非对话")
    embedding = _add_model(db_session, supplier, "embed", purpose="embedding", is_default=True)
    vision = _add_model(db_session, supplier, "vision", purpose="vision", is_default=True)
    embedding.availability_status = "missing"
    vision.availability_status = "missing"
    db_session.add_all([embedding, vision])
    db_session.commit()
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "embed", "label": "向量", "purpose_hint": "embedding"},
            {"model": "vision", "label": "视觉", "purpose_hint": "vision"},
            {"model": "llm-ok", "label": "对话", "purpose_hint": "llm"},
        ],
    })

    model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, embedding.id).is_default is True
    assert db_session.get(models.ModelConfig, vision.id).is_default is True
    assert db_session.execute(
        select(models.Task.id).where(
            models.Task.kind == models.TaskKind.embedding_rebuild.value)
    ).first() is None


def test_serializers_expose_availability_and_provider_count(db_session, provider):
    supplier = provider("目录-序列化")
    cfg = _add_model(db_session, supplier, "visible-model", availability_status="available",
                     availability_reason="目录可见")
    supplier.available_model_count = 7
    supplier.catalog_status = "available"
    db_session.add(supplier)
    db_session.commit()

    model_payload = serializers.model_out(db_session, cfg)
    provider_payload = serializers.provider_out(supplier)

    assert model_payload["availability_status"] == "available"
    assert model_payload["availability_checked_at"] is None
    assert model_payload["missing_cycles"] == 0
    assert provider_payload["available_model_count"] == 7
    assert provider_payload["availability_count"] == 7
    assert provider_payload["catalog_status"] == "available"
    assert provider_payload["status"] == "available"
    assert provider_payload["source"] == "api"
    assert "last_probe_at" in provider_payload


def test_models_endpoint_exposes_counts_and_summary(app_client, admin_headers):
    body = app_client.get("/api/settings/models", headers=admin_headers).json()
    assert body["summary"]
    assert body["counts"]["total"] >= 0
    assert body["counts"]["available"] >= 0
    assert "available_model_count" in body["counts"]


def test_start_is_reentrant_safe(monkeypatch):
    threads = []

    class FakeThread:
        def __init__(self, target, name, daemon):
            self.target = target
            self.name = name
            self.daemon = daemon

        def start(self):
            threads.append(self)

        def is_alive(self):
            return True

        def join(self, timeout=None):
            return None

    monkeypatch.setattr(model_catalog.threading, "Thread", FakeThread)
    monkeypatch.setattr(model_catalog.config, "MODEL_CATALOG_SYNC_ENABLED", True)
    model_catalog.stop()
    model_catalog.start()
    model_catalog.start()
    assert len(threads) == 1
    model_catalog.stop()


def test_switch_clears_global_llm_default_and_stays_within_supplier(
        db_session, provider, monkeypatch):
    supplier = provider("目录-全局默认")
    other_supplier = provider("目录-其他供应商")
    foreign_default = _add_model(
        db_session, other_supplier, "foreign-default", is_default=True, last_test_ok=True)
    old_default = _add_model(
        db_session, supplier, "old-default", is_default=True, last_test_ok=True)
    _add_model(db_session, supplier, "worse", last_test_ok=False)
    best = _add_model(db_session, supplier, "best", last_test_ok=True,
                      last_test_at=dt.datetime(2026, 6, 1))
    payload = {
        "source": "api", "error": "", "items": [
            {"model": "old-default", "label": "旧默认", "purpose_hint": "llm"},
            {"model": "worse", "label": "较差", "purpose_hint": "llm"},
            {"model": "best", "label": "最佳", "purpose_hint": "llm"},
        ],
    }
    _fake_discovery(monkeypatch, payload)

    model_catalog.sync_provider(db_session, supplier)
    assert db_session.get(models.ModelConfig, old_default.id).is_default is True
    assert db_session.get(models.ModelConfig, best.id).is_default is False

    payload["items"] = [item for item in payload["items"]
                        if item["model"] != "old-default"]
    model_catalog.sync_provider(db_session, supplier)

    defaults = db_session.scalars(
        select(models.ModelConfig).where(
            models.ModelConfig.purpose == models.ModelPurpose.llm.value,
            models.ModelConfig.is_default.is_(True))
    ).all()
    assert [row.id for row in defaults] == [best.id]
    assert db_session.get(models.ModelConfig, foreign_default.id).is_default is False


def test_switch_keeps_healthy_local_default_when_no_supplier_default(
        db_session, provider, monkeypatch):
    supplier = provider("目录-无默认")
    other_supplier = provider("目录-外部默认")
    foreign_default = _add_model(
        db_session, other_supplier, "foreign-default", is_default=True, last_test_ok=True)
    local_available = _add_model(db_session, supplier, "local-available", last_test_ok=True)
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "local-available", "label": "本地可用", "purpose_hint": "llm"},
        ],
    })

    model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, foreign_default.id).is_default is True
    assert db_session.get(models.ModelConfig, local_available.id).is_default is False


def test_agent_message_model_label_protects_model_from_deletion(
        db_session, provider, monkeypatch):
    supplier = provider("目录-AgentMessage保护")
    cfg = _add_model(db_session, supplier, "referenced-model", label="引用模型")
    session = models.AgentSession(user_id=1, title="历史会话")
    db_session.add(session)
    db_session.flush()
    db_session.add(models.AgentMessage(
        session_id=session.id, role="assistant",
        model_label=agent.plugins.model_label(cfg, supplier)))
    db_session.commit()
    _fake_discovery(monkeypatch, {
        "source": "api", "error": "", "items": [
            {"model": "active-model", "label": "有效", "purpose_hint": "llm"},
        ],
    })

    for _ in range(3):
        model_catalog.sync_provider(db_session, supplier)

    assert db_session.get(models.ModelConfig, cfg.id) is not None


def test_sync_writes_audit_logs_for_delete_and_default_switch(
        db_session, provider, monkeypatch):
    supplier = provider("目录-审计")
    deleted = _add_model(db_session, supplier, "deleted-model", id=9_100_000 + supplier.id)
    old_default = _add_model(db_session, supplier, "old-default", is_default=True)
    new_default = _add_model(db_session, supplier, "new-default", last_test_ok=True)
    payload = {
        "source": "api", "error": "", "items": [
            {"model": "new-default", "label": "新默认", "purpose_hint": "llm"},
        ],
    }
    _fake_discovery(monkeypatch, payload)

    for _ in range(3):
        model_catalog.sync_provider(db_session, supplier)

    actions = db_session.scalars(
        select(models.AuditLog.action).where(
            models.AuditLog.action.like("model_catalog_%"))
    ).all()
    assert "model_catalog_auto_delete" in actions
    assert "model_catalog_auto_default" in actions
    assert db_session.get(models.ModelConfig, deleted.id) is None
    assert db_session.get(models.ModelConfig, new_default.id).is_default is True


def test_stop_clears_thread_and_is_restartable(monkeypatch):
    started = []

    class FakeThread:
        def __init__(self, target, name, daemon):
            self.target = target
            self.name = name
            self.daemon = daemon
            self.alive = True

        def start(self):
            self.alive = True
            started.append(self)

        def is_alive(self):
            return self.alive

        def join(self, timeout=None):
            self.alive = False

    monkeypatch.setattr(model_catalog.threading, "Thread", FakeThread)
    monkeypatch.setattr(model_catalog.config, "MODEL_CATALOG_SYNC_ENABLED", True)
    model_catalog.stop()
    model_catalog.start()
    model_catalog.stop()
    assert model_catalog._thread is None
    assert model_catalog.running() is False
    model_catalog.start()
    assert len(started) == 2
    model_catalog.stop()
