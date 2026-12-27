"""重建 Wiki 时人工锁定的已发布页面保持「已发布」（R5-1 ~ R5-6）。

产品决定（规格 §5.1）：已人工锁定且已发布的页面，重建时跳过——内容、版本、
状态（published）与锁定标记都不变；`needs_review` 只保留给「来源已删除，待复核」
这类真正需要复核的场景。所有用例走真实 HTTP 接口 + worker，离线聚类保证确定性。
"""
from __future__ import annotations

import uuid

import pytest

from conftest import mark_user_ready
from app.services import llm, wiki, worker

WIKI_DOCS = {
    "住宿标准.md": (
        "# 住宿标准\n\n"
        "一线城市住宿上限 600 元每晚，其他城市 400 元每晚，超标部分由个人承担。\n"
    ),
    "交通标准.md": (
        "# 交通标准\n\n"
        "高铁二等座为标准配置，市内交通实报实销，单次超过 200 元需要说明事由。\n"
    ),
    "审批流程.md": (
        "# 审批流程\n\n"
        "提交人提交单据后，依次经过直属主管、部门负责人、财务复核，最后出纳付款。\n"
    ),
}
HUMAN_CONTENT = (
    "## 人工校对\n\n"
    "本条为人工校对后的住宿规定，明确一线城市上限为 600 元每晚，重建时不得覆盖。\n"
)
EMP_PW = "Emp#Del2027pass"


@pytest.fixture()
def offline_llm(monkeypatch):
    """强制离线：Wiki 主题归纳/页面生成走确定性离线聚类，不发起网络调用。"""
    monkeypatch.setattr(llm, "resolve_model", lambda db, purpose: None)


def _unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def _drain() -> None:
    while worker.run_once("test"):
        pass


def _wiki_kb(app_client, admin_headers, docs: dict[str, str] | None = None) -> dict:
    docs = docs or WIKI_DOCS
    kb = app_client.post("/api/kbs", headers=admin_headers,
                         json={"name": _unique("锁定重建库"), "description": "",
                               "mode": "wiki"}).json()
    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", (name, text.encode(), "text/markdown"))
                                for name, text in docs.items()])
    assert up.status_code == 200, up.text
    _drain()
    return kb


def _tree(app_client, admin_headers, kb_id: int) -> list[dict]:
    r = app_client.get(f"/api/kbs/{kb_id}/wiki/tree", headers=admin_headers)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def _tree_item(items: list[dict], title: str) -> dict:
    matches = [p for p in items if p["title"] == title]
    assert matches, f"Wiki 目录里没有《{title}》：{[p['title'] for p in items]}"
    return matches[0]


def _page(app_client, admin_headers, kb_id: int, slug: str) -> dict:
    r = app_client.get(f"/api/kbs/{kb_id}/wiki/pages/{slug}", headers=admin_headers)
    assert r.status_code == 200, r.text
    return r.json()


def _lock_page(app_client, admin_headers, kb_id: int, slug: str,
               content_md: str = HUMAN_CONTENT) -> dict:
    r = app_client.put(f"/api/kbs/{kb_id}/wiki/pages/{slug}", headers=admin_headers,
                       json={"content_md": content_md, "note": "人工校对"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["human_locked"] is True
    return body


def _rebuild_wiki(app_client, admin_headers, kb_id: int) -> dict:
    r = app_client.post(f"/api/kbs/{kb_id}/rebuild", headers=admin_headers,
                        json={"kind": "wiki"})
    assert r.status_code == 200, r.text
    _drain()
    task_id = r.json()["task_id"]
    task = app_client.get(f"/api/tasks/{task_id}", headers=admin_headers)
    assert task.status_code == 200, task.text
    return task.json()


def _doc_id(app_client, admin_headers, kb_id: int, filename: str) -> int:
    docs = app_client.get(f"/api/kbs/{kb_id}/documents", headers=admin_headers)
    assert docs.status_code == 200, docs.text
    matches = [d for d in docs.json()["items"] if d["filename"] == filename]
    assert matches, f"文档列表里没有 {filename}：{[d['filename'] for d in docs.json()['items']]}"
    return matches[0]["id"]


def _notes_skip_locked(notes: list[str], title: str) -> bool:
    for note in notes:
        if (title in note and "人工校对" in note
                and ("不覆盖" in note or "跳过" in note)):
            return True
    return False


# ---------------------------------------------------------------- R5-1
def test_manual_rebuild_keeps_locked_published_page(app_client, admin_headers, offline_llm):
    """R5-1 手动重建 Wiki：锁定已发布页保持已发布，任务结果如实说明跳过。"""
    kb = _wiki_kb(app_client, admin_headers, {"住宿标准.md": WIKI_DOCS["住宿标准.md"]})
    items = _tree(app_client, admin_headers, kb["id"])
    slug = _tree_item(items, "住宿标准")["slug"]

    locked = _lock_page(app_client, admin_headers, kb["id"], slug)
    locked_version_id = locked["version_id"]
    before = _page(app_client, admin_headers, kb["id"], slug)
    assert before["current_version_id"] == locked_version_id
    versions_before = app_client.get(
        f"/api/kbs/{kb['id']}/wiki/pages/{slug}/versions", headers=admin_headers).json()
    assert versions_before["total"] == locked["version_no"]

    task = _rebuild_wiki(app_client, admin_headers, kb["id"])
    assert task["status"] == "success", task
    result = task["result"]
    assert result["skipped"] >= 1, result
    notes = result.get("notes") or []
    assert _notes_skip_locked(notes, "住宿标准"), notes
    assert all("进入待审" not in note for note in notes), notes

    after = _page(app_client, admin_headers, kb["id"], slug)
    assert after["status"] == "published", after
    assert after["status_label"] == "已发布"
    assert after["human_locked"] is True
    assert after["current_version_id"] == locked_version_id
    assert after["version"]["version_no"] == locked["version_no"]
    assert after["version"]["content_md"] == HUMAN_CONTENT

    item = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")
    assert item["status"] == "published"
    assert item["human_locked"] is True

    versions_after = app_client.get(
        f"/api/kbs/{kb['id']}/wiki/pages/{slug}/versions", headers=admin_headers).json()
    assert versions_after["total"] == versions_before["total"], "重建不得为该页新增版本"
    assert versions_after["items"][0]["origin"] == "human"
    assert versions_after["items"][0]["is_current"] is True


# ---------------------------------------------------------------- R5-2
NEW_TRAFFIC = (
    "# 交通标准\n\n"
    "高铁二等座为标准配置，市内交通实报实销，单次超过 200 元需要说明事由。\n"
    "新版本补充：市内交通一律凭电子行程单报销，不再接受纸质票据。\n"
)


def test_mixed_pages_locked_kept_unlocked_updated_new_created(
        app_client, admin_headers, offline_llm, monkeypatch):
    """R5-2 混合页面：锁定页保持，未锁定页更新，新页发布。"""
    kb = _wiki_kb(app_client, admin_headers,
                  {"住宿标准.md": WIKI_DOCS["住宿标准.md"],
                   "交通标准.md": WIKI_DOCS["交通标准.md"]})
    slug_a = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")["slug"]
    slug_b = _tree_item(_tree(app_client, admin_headers, kb["id"]), "交通标准")["slug"]

    locked = _lock_page(app_client, admin_headers, kb["id"], slug_a)
    page_a_before = _page(app_client, admin_headers, kb["id"], slug_a)
    page_b_before = _page(app_client, admin_headers, kb["id"], slug_b)

    # 修改文档 B 内容（新版本）+ 新增主题文档 C。
    # 上传时入库流水线内联的 Wiki 生成先临时屏蔽掉，让「B 更新、C 新建」真正发生在随后的显式 Wiki 重建里。
    original_build = wiki.build_wiki
    monkeypatch.setattr(
        wiki, "build_wiki",
        lambda *args, **kwargs: wiki.WikiBuildResult(notes=[]))
    try:
        doc_b = _doc_id(app_client, admin_headers, kb["id"], "交通标准.md")
        ver = app_client.post(f"/api/documents/{doc_b}/versions", headers=admin_headers,
                              files={"file": ("交通标准.md", NEW_TRAFFIC.encode(), "text/markdown")})
        assert ver.status_code == 201, ver.text
        up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                             files=[("files", ("审批流程.md", WIKI_DOCS["审批流程.md"].encode(),
                                               "text/markdown"))])
        assert up.status_code == 200, up.text
        _drain()
        assert "审批流程" not in [p["title"] for p in _tree(app_client, admin_headers, kb["id"])]
    finally:
        monkeypatch.setattr(wiki, "build_wiki", original_build)

    task = _rebuild_wiki(app_client, admin_headers, kb["id"])
    assert task["status"] == "success", task
    result = task["result"]
    assert result["skipped"] == 1, result
    assert result["updated"] == 1, result
    assert result["created"] == 1, result
    assert _notes_skip_locked(result.get("notes") or [], "住宿标准"), result.get("notes")

    page_a = _page(app_client, admin_headers, kb["id"], slug_a)
    assert page_a["status"] == "published"
    assert page_a["human_locked"] is True
    assert page_a["current_version_id"] == locked["version_id"]
    assert page_a["version"]["content_md"] == page_a_before["version"]["content_md"]

    page_b = _page(app_client, admin_headers, kb["id"], slug_b)
    assert page_b["status"] == "published"
    assert page_b["human_locked"] is False
    assert page_b["version"]["origin"] == "generated"
    assert page_b["version"]["version_no"] > page_b_before["version"]["version_no"]
    assert "电子行程单" in page_b["version"]["content_md"]

    item_c = _tree_item(_tree(app_client, admin_headers, kb["id"]), "审批流程")
    page_c = _page(app_client, admin_headers, kb["id"], item_c["slug"])
    assert page_c["status"] == "published"
    assert page_c["version"]["origin"] == "generated"


# ---------------------------------------------------------------- R5-3
def test_unlock_allows_rebuild_to_overwrite(app_client, admin_headers, offline_llm):
    """R5-3 解除锁定后重建可覆盖。"""
    kb = _wiki_kb(app_client, admin_headers, {"住宿标准.md": WIKI_DOCS["住宿标准.md"]})
    slug = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")["slug"]
    locked = _lock_page(app_client, admin_headers, kb["id"], slug)

    r = app_client.post(f"/api/kbs/{kb['id']}/wiki/pages/{slug}/unlock",
                        headers=admin_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["human_locked"] is False
    assert body.get("status") == "published", body

    task = _rebuild_wiki(app_client, admin_headers, kb["id"])
    assert task["status"] == "success", task
    assert task["result"]["skipped"] == 0, task["result"]

    after = _page(app_client, admin_headers, kb["id"], slug)
    assert after["human_locked"] is False
    assert after["status"] == "published"
    assert after["current_version_id"] != locked["version_id"]
    assert after["version"]["origin"] == "generated"
    assert after["version"]["version_no"] == locked["version_no"] + 1
    assert "人工校对" not in after["version"]["content_md"], "解锁后应被重新生成的正文覆盖"


# ---------------------------------------------------------------- R5-4
def test_ingest_triggered_rebuild_keeps_locked_page(app_client, admin_headers, offline_llm):
    """R5-4 文档入库自动触发的 Wiki 重建同样保留锁定已发布页。"""
    kb = _wiki_kb(app_client, admin_headers,
                  {"住宿标准.md": WIKI_DOCS["住宿标准.md"],
                   "交通标准.md": WIKI_DOCS["交通标准.md"]})
    slug_a = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")["slug"]
    locked = _lock_page(app_client, admin_headers, kb["id"], slug_a)
    tree_before = _tree(app_client, admin_headers, kb["id"])
    page_b_before = _page(app_client, admin_headers, kb["id"],
                          _tree_item(tree_before, "交通标准")["slug"])

    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", ("审批流程.md", WIKI_DOCS["审批流程.md"].encode(),
                                           "text/markdown"))])
    assert up.status_code == 200, up.text
    task_id = up.json()["items"][0]["task_id"]
    _drain()

    task = app_client.get(f"/api/tasks/{task_id}", headers=admin_headers)
    assert task.status_code == 200, task.text
    task_data = task.json()
    assert task_data["status"] == "success", task_data
    wiki_result = task_data["result"].get("wiki")
    assert wiki_result, f"入库任务应包含内联 Wiki 重建结果：{task_data['result']}"
    assert wiki_result["skipped"] >= 1, wiki_result
    notes = wiki_result.get("notes") or []
    assert _notes_skip_locked(notes, "住宿标准"), notes
    assert all("进入待审" not in note for note in notes), notes

    page_a = _page(app_client, admin_headers, kb["id"], slug_a)
    assert page_a["status"] == "published"
    assert page_a["human_locked"] is True
    assert page_a["current_version_id"] == locked["version_id"]
    assert page_a["version"]["content_md"] == HUMAN_CONTENT

    # 其他未锁定页面照常更新，新主题页面创建
    item_b_after = _tree_item(_tree(app_client, admin_headers, kb["id"]), "交通标准")
    page_b_after = _page(app_client, admin_headers, kb["id"], item_b_after["slug"])
    assert page_b_after["version"]["version_no"] > page_b_before["version"]["version_no"]
    item_c = _tree_item(_tree(app_client, admin_headers, kb["id"]), "审批流程")
    page_c = _page(app_client, admin_headers, kb["id"], item_c["slug"])
    assert page_c["status"] == "published"


# ---------------------------------------------------------------- R5-5
def test_page_locked_during_rebuild_is_not_overwritten_and_stays_published(
        app_client, admin_headers, offline_llm, monkeypatch):
    """R5-5 重建期间页面被人工锁定：不覆盖且保持已发布。"""
    kb = _wiki_kb(app_client, admin_headers, {"住宿标准.md": WIKI_DOCS["住宿标准.md"]})
    slug = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")["slug"]
    in_flight_content = (
        "## 重建期间人工保存\n\n"
        "重建进行中由管理员保存并锁定的正文，恢复重建后不得被覆盖。\n"
    )
    state = {"done": False, "version_id": None}
    original = wiki._prepare_sections

    def lock_during_prepare(db, kb_obj, title, content, *, stats=None):
        if title == "住宿标准" and not state["done"]:
            state["done"] = True
            r = app_client.put(f"/api/kbs/{kb['id']}/wiki/pages/{slug}",
                               headers=admin_headers,
                               json={"content_md": in_flight_content,
                                     "note": "重建期间人工锁定"})
            assert r.status_code == 200, r.text
            state["version_id"] = r.json()["version_id"]
        return original(db, kb_obj, title, content, stats=stats)

    monkeypatch.setattr(wiki, "_prepare_sections", lock_during_prepare)

    task = _rebuild_wiki(app_client, admin_headers, kb["id"])
    assert state["done"] is True, "重建流程没有进入目标页面的准备阶段"
    assert task["status"] == "success", task
    result = task["result"]
    assert result["skipped"] == 1, result
    assert (result["created"], result["updated"]) == (0, 0), result
    assert _notes_skip_locked(result.get("notes") or [], "住宿标准"), result.get("notes")
    assert all("进入待审" not in note for note in (result.get("notes") or []))

    page = _page(app_client, admin_headers, kb["id"], slug)
    assert page["current_version_id"] == state["version_id"], "人工版本不得被生成版本覆盖"
    assert page["version"]["content_md"] == in_flight_content
    assert page["human_locked"] is True
    assert page["status"] == "published"


# ---------------------------------------------------------------- R5-6
@pytest.mark.parametrize("locked", [False, True], ids=["published", "human_locked"])
def test_deleted_source_page_still_needs_review(app_client, admin_headers, offline_llm,
                                                locked):
    """R5-6 来源已删除的待复核表现不变（回归）。"""
    kb = _wiki_kb(app_client, admin_headers,
                  {"住宿标准.md": WIKI_DOCS["住宿标准.md"],
                   "交通标准.md": WIKI_DOCS["交通标准.md"]})
    slug_a = _tree_item(_tree(app_client, admin_headers, kb["id"]), "住宿标准")["slug"]
    if locked:
        _lock_page(app_client, admin_headers, kb["id"], slug_a)

    username = _unique("emp_del")
    created = app_client.post("/api/users", headers=admin_headers, json={
        "username": username, "display_name": "来源删除读者",
        "password": EMP_PW, "role": "employee",
        "grants": [{"kb_id": kb["id"], "level": "read"}],
    })
    assert created.status_code == 201, created.text
    mark_user_ready(username)
    login = app_client.post("/api/auth/login", json={
        "username": username, "password": EMP_PW})
    assert login.status_code == 200, login.text
    emp_headers = {"Authorization": f"Bearer {login.json()['token']}"}

    doc_a = _doc_id(app_client, admin_headers, kb["id"], "住宿标准.md")
    deleted = app_client.delete(f"/api/documents/{doc_a}", headers=admin_headers)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["rebuild_task_id"] is not None
    _drain()

    admin_page = app_client.get(f"/api/kbs/{kb['id']}/wiki/pages/{slug_a}",
                                headers=admin_headers)
    assert admin_page.status_code == 200, admin_page.text
    data = admin_page.json()
    assert data["status"] == "needs_review"
    assert data["status_label"] == "来源已删除，待复核"
    assert any(src["name"] == "住宿标准.md"
               for src in data.get("deleted_generation_sources") or []), data

    admin_tree = _tree(app_client, admin_headers, kb["id"])
    admin_item = next((p for p in admin_tree if p["slug"] == slug_a), None)
    assert admin_item is not None, "管理员可见待复核页面"
    assert admin_item["status"] == "needs_review"

    emp_tree = app_client.get(f"/api/kbs/{kb['id']}/wiki/tree", headers=emp_headers)
    assert emp_tree.status_code == 200, emp_tree.text
    emp_slugs = {p["slug"] for p in emp_tree.json()["items"]}
    assert slug_a not in emp_slugs, "来源已删除的页面必须对普通员工隐藏"
    hidden = app_client.get(f"/api/kbs/{kb['id']}/wiki/pages/{slug_a}",
                            headers=emp_headers)
    assert hidden.status_code == 404, hidden.text
    # 另一份未受影响的页面仍可见
    assert _tree_item(emp_tree.json()["items"], "交通标准")["status"] == "published"
