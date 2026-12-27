"""面向用户的失败原因：不暴露异常类名前缀，历史遗留值在 API 输出前归一化（R8-1 ~ R8-6）。

已知失败（极短文档）的固定文案：`文档内容过短，无法生成有效分块`；
其它异常去掉 `异常类名:` 前缀保留消息正文，空消息给通用中文兜底。
完整异常类名/堆栈只留在服务端日志里。
"""
from __future__ import annotations

import json
import logging
import re
import uuid

import pytest

from app import models
from app.services import parser, worker

FRIENDLY_SHORT = "文档内容过短，无法生成有效分块"
LEGACY_SHORT = "RuntimeError: 解析后没有可索引的文本"
LEGACY_KB_PARTIAL = f"部分文档处理失败，仍有 12 个索引单元可用；最近错误：{LEGACY_SHORT}"
SHORT_MD = b"# Title\nhello"
CLASS_PREFIX_RE = re.compile(r"(?:RuntimeError|ParseError|ValueError|KeyError|TypeError):")


@pytest.fixture()
def offline_llm(monkeypatch):
    """强制离线：入库向量化走离线哈希，不发起网络调用。"""
    from app.services import llm
    monkeypatch.setattr(llm, "resolve_model", lambda db, purpose: None)


def _unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def _drain() -> None:
    while worker.run_once("test"):
        pass


def _basic_kb(app_client, admin_headers) -> dict:
    r = app_client.post("/api/kbs", headers=admin_headers,
                        json={"name": _unique("失败文案库"), "description": "",
                              "mode": "basic"})
    assert r.status_code == 201, r.text
    return r.json()


def _upload(app_client, admin_headers, kb_id: int, filename: str, data: bytes) -> dict:
    r = app_client.post(f"/api/kbs/{kb_id}/documents", headers=admin_headers,
                        files=[("files", (filename, data, "text/markdown"))])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["items"] and not body["errors"], body
    return body["items"][0]


def _normal_markdown(sections: int = 12) -> bytes:
    lines = ["# 员工手册", ""]
    for i in range(1, sections + 1):
        lines.append(f"## 条款{i}")
        lines.append("")
        lines.append(f"这是第 {i} 条员工手册正文，用于验证分块数量与失败文档互不影响。")
        lines.append("")
    return "\n".join(lines).encode("utf-8")


def _task(app_client, admin_headers, task_id: int) -> dict:
    r = app_client.get(f"/api/tasks/{task_id}", headers=admin_headers)
    assert r.status_code == 200, r.text
    return r.json()


def _doc(app_client, admin_headers, kb_id: int, doc_id: int) -> dict:
    r = app_client.get(f"/api/kbs/{kb_id}/documents", headers=admin_headers)
    assert r.status_code == 200, r.text
    matches = [d for d in r.json()["items"] if d["id"] == doc_id]
    assert matches, f"文档列表里没有 #{doc_id}"
    return matches[0]


def _kb(app_client, admin_headers, kb_id: int) -> dict:
    r = app_client.get(f"/api/kbs/{kb_id}", headers=admin_headers)
    assert r.status_code == 200, r.text
    return r.json()


def _assert_clean(text: str) -> None:
    assert not CLASS_PREFIX_RE.search(text), text
    assert "解析后没有可索引的文本" not in text, text


# ---------------------------------------------------------------- R8-1
def test_short_document_failure_with_remaining_chunks(app_client, admin_headers, offline_llm):
    """R8-1 极短文档失败（有剩余分块）的 API 字段。"""
    kb = _basic_kb(app_client, admin_headers)
    normal = _upload(app_client, admin_headers, kb["id"], "normal.md", _normal_markdown(12))
    _drain()
    kb_before = _kb(app_client, admin_headers, kb["id"])
    assert kb_before["stats"]["chunk_count"] == 12, kb_before["stats"]

    short = _upload(app_client, admin_headers, kb["id"], "upper.MD", SHORT_MD)
    _drain()

    task = _task(app_client, admin_headers, short["task_id"])
    assert task["status"] == "failed"
    assert task["error"] == FRIENDLY_SHORT, task["error"]
    _assert_clean(json.dumps(task, ensure_ascii=False))

    doc = _doc(app_client, admin_headers, kb["id"], short["doc_id"])
    assert doc["status"] == "failed"
    assert doc["status_detail"] == FRIENDLY_SHORT, doc["status_detail"]
    latest = doc["latest_version"]
    assert latest and latest["status"] == "failed"
    assert latest["status_detail"] == FRIENDLY_SHORT, latest["status_detail"]
    _assert_clean(json.dumps(doc, ensure_ascii=False))

    kb_after = _kb(app_client, admin_headers, kb["id"])
    assert kb_after["status"] == "partial"
    assert kb_after["status_label"] == "部分可用"
    detail = kb_after["status_detail"]
    assert "部分文档处理失败" in detail
    assert f"最近错误：{FRIENDLY_SHORT}" in detail, detail
    assert kb_after["stats"]["chunk_count"] == kb_before["stats"]["chunk_count"] == 12
    _assert_clean(json.dumps(kb_after, ensure_ascii=False))
    # 正常文档不受影响
    normal_doc = _doc(app_client, admin_headers, kb["id"], normal["doc_id"])
    assert normal_doc["status"] == "ready"


# ---------------------------------------------------------------- R8-2
def test_short_document_failure_without_remaining_chunks(app_client, admin_headers,
                                                         offline_llm):
    """R8-2 极短文档失败（无剩余分块）知识库标失败。"""
    kb = _basic_kb(app_client, admin_headers)
    short = _upload(app_client, admin_headers, kb["id"], "short.md", SHORT_MD)
    _drain()

    task = _task(app_client, admin_headers, short["task_id"])
    assert task["status"] == "failed"
    assert task["error"] == FRIENDLY_SHORT, task["error"]
    _assert_clean(json.dumps(task, ensure_ascii=False))

    kb_after = _kb(app_client, admin_headers, kb["id"])
    assert kb_after["status"] == "failed"
    assert kb_after["status_detail"] == FRIENDLY_SHORT, kb_after["status_detail"]
    _assert_clean(json.dumps(kb_after, ensure_ascii=False))

    doc = _doc(app_client, admin_headers, kb["id"], short["doc_id"])
    assert doc["status"] == "failed"
    assert doc["status_detail"] == FRIENDLY_SHORT
    assert doc["latest_version"]["status_detail"] == FRIENDLY_SHORT
    _assert_clean(json.dumps(doc, ensure_ascii=False))


# ---------------------------------------------------------------- R8-3
def test_retry_moves_friendly_error_to_last_error(app_client, admin_headers, db_session,
                                                  offline_llm):
    """R8-3 重试任务与 last_error 文案。"""
    kb = _basic_kb(app_client, admin_headers)
    _upload(app_client, admin_headers, kb["id"], "normal.md", _normal_markdown(4))
    _drain()
    short = _upload(app_client, admin_headers, kb["id"], "short.md", SHORT_MD)
    _drain()
    task_id = short["task_id"]
    first = _task(app_client, admin_headers, task_id)
    assert first["status"] == "failed" and first["error"] == FRIENDLY_SHORT

    retry = app_client.post(f"/api/tasks/{task_id}/retry", headers=admin_headers)
    assert retry.status_code == 200, retry.text

    queued = _task(app_client, admin_headers, task_id)
    assert queued["status"] == "queued"
    assert FRIENDLY_SHORT in queued["last_error"], queued["last_error"]
    assert queued["retry_count"] == 1
    _assert_clean(json.dumps(queued, ensure_ascii=False))

    db_session.expire_all()
    row = db_session.get(models.Task, task_id)
    assert row is not None
    payload = json.loads(row.payload or "{}")
    stored = (payload.get("retry") or {}).get("last_error") or ""
    assert FRIENDLY_SHORT in stored, stored
    _assert_clean(stored)

    _drain()
    failed_again = _task(app_client, admin_headers, task_id)
    assert failed_again["status"] == "failed"
    assert failed_again["error"] == FRIENDLY_SHORT, failed_again["error"]
    assert FRIENDLY_SHORT in failed_again["last_error"]
    _assert_clean(json.dumps(failed_again, ensure_ascii=False))


# ---------------------------------------------------------------- R8-5
def test_legacy_error_strings_are_normalized_in_api_output(app_client, admin_headers,
                                                           db_session, offline_llm):
    """R8-5 历史遗留错误串在 API 输出前归一化。"""
    kb = _basic_kb(app_client, admin_headers)
    kb_id = kb["id"]
    doc = models.Document(kb_id=kb_id, filename="legacy-short.md", suffix=".md",
                          status="failed", status_detail=LEGACY_SHORT)
    db_session.add(doc)
    db_session.flush()
    version = models.DocumentVersion(doc_id=doc.id, version_no=1,
                                     storage_path="/tmp/legacy-short.md",
                                     status="failed", status_detail=LEGACY_SHORT)
    db_session.add(version)
    db_session.flush()
    doc.current_version_id = version.id
    task = models.Task(
        kind=models.TaskKind.ingest_document.value, status="failed", stage="失败",
        kb_id=kb_id, doc_id=doc.id, doc_version_id=version.id,
        dedupe_key=f"legacy:{uuid.uuid4().hex}",
        payload=json.dumps({"doc": doc.filename,
                            "retry": {"count": 1, "last_error": LEGACY_SHORT}},
                           ensure_ascii=False),
        error=LEGACY_SHORT, result="{}", finished_at=models.utcnow(),
    )
    db_session.add(task)
    kb_row = db_session.get(models.KnowledgeBase, kb_id)
    kb_row.status = models.KbStatus.partial.value
    kb_row.status_detail = LEGACY_KB_PARTIAL
    db_session.add(kb_row)
    db_session.commit()
    task_id, doc_id = task.id, doc.id

    tasks_resp = app_client.get(f"/api/tasks?kb_id={kb_id}", headers=admin_headers)
    assert tasks_resp.status_code == 200, tasks_resp.text
    assert "RuntimeError" not in tasks_resp.text
    assert "解析后没有可索引的文本" not in tasks_resp.text
    task_out = next(t for t in tasks_resp.json()["items"] if t["id"] == task_id)
    assert task_out["error"] == FRIENDLY_SHORT, task_out["error"]
    assert task_out["last_error"] == FRIENDLY_SHORT, task_out["last_error"]

    kbs_resp = app_client.get("/api/kbs", headers=admin_headers)
    assert kbs_resp.status_code == 200, kbs_resp.text
    assert "RuntimeError" not in kbs_resp.text
    assert "解析后没有可索引的文本" not in kbs_resp.text
    kb_out = next(k for k in kbs_resp.json()["items"] if k["id"] == kb_id)
    assert "部分文档处理失败" in kb_out["status_detail"], kb_out["status_detail"]
    assert f"最近错误：{FRIENDLY_SHORT}" in kb_out["status_detail"], kb_out["status_detail"]

    docs_resp = app_client.get(f"/api/kbs/{kb_id}/documents", headers=admin_headers)
    assert docs_resp.status_code == 200, docs_resp.text
    assert "RuntimeError" not in docs_resp.text
    assert "解析后没有可索引的文本" not in docs_resp.text
    doc_out = next(d for d in docs_resp.json()["items"] if d["id"] == doc_id)
    assert doc_out["status_detail"] == FRIENDLY_SHORT
    assert doc_out["latest_version"]["status_detail"] == FRIENDLY_SHORT
    assert doc_out["current_version"]["status_detail"] == FRIENDLY_SHORT

    detail_resp = app_client.get(f"/api/kbs/{kb_id}", headers=admin_headers)
    assert detail_resp.status_code == 200, detail_resp.text
    assert "RuntimeError" not in detail_resp.text
    assert "解析后没有可索引的文本" not in detail_resp.text
    assert f"最近错误：{FRIENDLY_SHORT}" in detail_resp.json()["status_detail"]


# ---------------------------------------------------------------- R8-6
@pytest.mark.parametrize("case", ["runtime", "parse", "empty", "missing"])
def test_other_exceptions_are_sanitized_but_logged(app_client, admin_headers, db_session,
                                                   tmp_path, monkeypatch, caplog, offline_llm,
                                                   case):
    """R8-6 其它异常与空消息的脱敏规则。"""
    kb = _basic_kb(app_client, admin_headers)
    kb_id = kb["id"]
    filename = "doc.md"
    if case == "missing":
        storage_path = tmp_path / "missing.md"
        expected = "原始文件缺失：missing.md"
        raw_class = "RuntimeError"
    else:
        storage_path = tmp_path / ("empty.md" if case == "empty" else "doc.md")
        storage_path.write_text("# 标题\n\n这是一段足够长的正文，用来通过文件存在性检查。\n",
                                encoding="utf-8")
        if case == "runtime":
            message = "full index rebuild unavailable"

            def raiser(path):
                raise RuntimeError(message)
            expected = message
            raw_class = "RuntimeError"
        elif case == "parse":
            message = "旧版 .xls 格式不支持，请另存为 .xlsx 后上传"

            def raiser(path):
                raise parser.ParseError(message)
            expected = message
            raw_class = "ParseError"
        else:
            def raiser(path):
                raise RuntimeError()
            expected = None
            raw_class = "RuntimeError"
        monkeypatch.setattr(parser, "parse_document", raiser)

    doc = models.Document(kb_id=kb_id, filename=filename, suffix=".md",
                          status="indexing", status_detail="等待处理")
    db_session.add(doc)
    db_session.flush()
    version = models.DocumentVersion(doc_id=doc.id, version_no=1,
                                     storage_path=str(storage_path), status="queued")
    db_session.add(version)
    db_session.flush()
    task = models.Task(
        kind=models.TaskKind.ingest_document.value, status="queued", stage="排队中",
        kb_id=kb_id, doc_id=doc.id, doc_version_id=version.id,
        dedupe_key=f"ingest:{version.id}",
        payload=json.dumps({"doc": filename}, ensure_ascii=False),
    )
    db_session.add(task)
    db_session.commit()
    task_id, doc_id = task.id, doc.id

    caplog.set_level(logging.WARNING, logger="wrk.worker")
    # 只驱动到本任务结束：monkeypatch 了 parse_document，不去误伤别的库残留的排队任务。
    for _ in range(50):
        db_session.expire_all()
        row = db_session.get(models.Task, task_id)
        if row and row.status in ("success", "failed", "partial", "stopped"):
            break
        if not worker.run_once("test"):
            break
    db_session.expire_all()

    task_out = _task(app_client, admin_headers, task_id)
    assert task_out["status"] == "failed", task_out
    error = task_out["error"]
    assert error, "失败任务必须有可读原因"
    assert not CLASS_PREFIX_RE.search(error), error
    if expected is not None:
        assert expected in error, error
    else:
        assert re.search(r"[\u4e00-\u9fff]", error), f"空消息应回退为中文兜底：{error!r}"
        assert "Traceback" not in error and error.strip() not in (":", "RuntimeError")
    assert raw_class in caplog.text, "完整异常类名必须保留在服务端日志里"

    doc_out = _doc(app_client, admin_headers, kb_id, doc_id)
    assert doc_out["status"] == "failed"
    assert doc_out["status_detail"] == error
    assert doc_out["latest_version"]["status_detail"] == error
    _assert_clean(doc_out["status_detail"])

    kb_after = _kb(app_client, admin_headers, kb_id)
    assert kb_after["status"] == "failed"
    assert kb_after["status_detail"] == error
    _assert_clean(kb_after["status_detail"])
