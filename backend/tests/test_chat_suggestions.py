"""首页「试着问」建议接口 `GET /api/chat/suggestions`（R9-1 ~ R9-3）。

新接口从当前用户可访问知识库的真实标题（Wiki 页面标题 → Wiki 章节 → 分块
heading）生成建议问题：最多 5 条、主题去重、过滤过短/过长标题、不编造内容、
绝不回退到内置演示问题；权限模型与 `/api/kbs` 一致，待改密账号被 403 拦截。
"""
from __future__ import annotations

import json
import uuid

from conftest import mark_user_ready
from app import models
from app.services import worker

DEMO_QUESTIONS = [
    "去一线城市出差，住宿一晚最多能报多少？",
    "P0 工单要求多长时间内首次响应？",
    "试用期转正流程是什么？",
    "销售代表最多可以打几折？",
]
EMP_PW = "Emp#Suggest2027"
SUGGESTION_MD = """# 差旅报销办法

## 住宿标准

一线城市住宿上限 600 元每晚，其他城市 400 元每晚，超标部分由个人承担。

## 审批流程

提交人提交单据后，依次经过直属主管、部门负责人、财务复核，最后出纳付款。

## 交通标准

高铁二等座为标准配置，市内交通实报实销，单次超过 200 元需要说明事由。
"""


def _unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def _drain() -> None:
    while worker.run_once("test"):
        pass


def _create_kb(app_client, admin_headers, name: str, mode: str = "basic") -> dict:
    r = app_client.post("/api/kbs", headers=admin_headers,
                        json={"name": name, "description": "", "mode": mode})
    assert r.status_code == 201, r.text
    return r.json()


def _kb_with_doc(app_client, admin_headers, name: str, filename: str, markdown: str,
                 mode: str = "basic") -> dict:
    kb = _create_kb(app_client, admin_headers, name, mode=mode)
    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", (filename, markdown.encode(), "text/markdown"))])
    assert up.status_code == 200, up.text
    assert up.json()["items"], up.text
    _drain()
    return kb


def _suggestions(app_client, headers: dict) -> dict:
    r = app_client.get("/api/chat/suggestions", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _make_employee(app_client, admin_headers, grants: list[dict], *, ready: bool = True):
    username = _unique("emp_suggest")
    r = app_client.post("/api/users", headers=admin_headers, json={
        "username": username, "display_name": "建议接口员工",
        "password": EMP_PW, "role": "employee", "grants": grants,
    })
    assert r.status_code == 201, r.text
    if ready:
        mark_user_ready(username)
    login = app_client.post("/api/auth/login",
                            json={"username": username, "password": EMP_PW})
    assert login.status_code == 200, login.text
    return username, {"Authorization": f"Bearer {login.json()['token']}"}


def _assert_question_contract(items: list[dict]) -> None:
    for item in items:
        assert item["kind"] == "question", item
        assert item["kb_name"], item
        assert item["title"], item
        assert item["question"].endswith("？"), item
        assert item["question"] != item["title"], item


# ---------------------------------------------------------------- R9-1
def test_suggestions_contract_and_real_titles(app_client, admin_headers):
    """R9-1 建议接口契约与真实标题生成。"""
    kb_name = _unique("建议接口库")
    kb = _kb_with_doc(app_client, admin_headers, kb_name, "差旅报销办法.md", SUGGESTION_MD)
    data = _suggestions(app_client, admin_headers)
    items = data["items"]

    assert data["total"] == len(items)
    assert 1 <= len(items) <= 5
    _assert_question_contract(items)
    questions = [i["question"] for i in items]
    assert len(set(questions)) == len(questions), f"建议问题不能重复：{questions}"
    for demo in DEMO_QUESTIONS:
        assert demo not in questions
        assert demo not in json.dumps(data, ensure_ascii=False)

    mine = [i for i in items if i["kb_name"] == kb_name]
    assert mine, f"管理员应收到自己知识库的建议：{items}"
    my_questions = [i["question"] for i in mine]
    assert "住宿标准是怎么规定的？" in my_questions, my_questions
    assert "审批流程的流程是什么？" in my_questions, my_questions
    assert "交通标准是怎么规定的？" in my_questions, my_questions


# ---------------------------------------------------------------- R9-2
def test_suggestions_respect_kb_permissions_and_auth(app_client, admin_headers):
    """R9-2 建议接口的权限范围与鉴权边界。"""
    # 用与 R9-1 库完全不同的主题，避免跨库同名主题去重影响「管理员同时收到 A、B」的断言。
    kb_a = _kb_with_doc(
        app_client, admin_headers, _unique("建议授权库A"), "年假规定.md",
        "# 年假规定\n\n员工入职满一年可享受带薪年假五天，满十年可享受十天。\n")
    kb_b = _kb_with_doc(
        app_client, admin_headers, _unique("建议授权库B"), "采购办法.md",
        "# 采购办法\n\n单笔采购金额超过五千元需提交采购申请并经部门负责人审批。\n")

    # 管理员：全部可访问
    admin_data = _suggestions(app_client, admin_headers)
    admin_names = {i["kb_name"] for i in admin_data["items"]}
    assert kb_a["name"] in admin_names, admin_data["items"]
    assert kb_b["name"] in admin_names, admin_data["items"]
    assert admin_data["total"] == len(admin_data["items"]) <= 5

    # 仅授权 A 的员工：只收到 A 的建议
    _, headers_a = _make_employee(app_client, admin_headers,
                                  [{"kb_id": kb_a["id"], "level": "read"}])
    data_a = _suggestions(app_client, headers_a)
    items_a = data_a["items"]
    assert items_a, "被授权 A 的员工应看到 A 的真实标题建议"
    assert all(i["kb_name"] == kb_a["name"] for i in items_a), items_a
    assert kb_b["name"] not in json.dumps(data_a, ensure_ascii=False)
    assert "年假规定是怎么规定的？" in [i["question"] for i in items_a]
    assert data_a["total"] == len(items_a)

    # 无任何授权的员工：空结果，不回退演示问题
    _, headers_none = _make_employee(app_client, admin_headers, [])
    data_none = _suggestions(app_client, headers_none)
    assert data_none["items"] == []
    assert data_none["total"] == 0

    # 未登录：401
    assert app_client.get("/api/chat/suggestions").status_code == 401

    # 待改密（must_change_password: true）员工：403（与其它业务接口一致的强制改密拦截）
    _, headers_pending = _make_employee(app_client, admin_headers,
                                        [{"kb_id": kb_a["id"], "level": "read"}],
                                        ready=False)
    blocked = app_client.get("/api/chat/suggestions", headers=headers_pending)
    assert blocked.status_code == 403, blocked.text
    assert "初始密码" in blocked.json().get("detail", ""), blocked.text


# ---------------------------------------------------------------- R9-3
def test_suggestions_empty_for_kbs_without_real_titles(app_client, admin_headers, db_session):
    """R9-3 空库、无标题、草稿与已删文档边界。"""
    kb_empty = _create_kb(app_client, admin_headers, _unique("建议空库"))
    kb_plain = _kb_with_doc(
        app_client, admin_headers, _unique("建议无标题库"), "plain.md",
        "这是一段没有任何标题的普通正文，用来验证无标题分块不会生成建议问题。\n\n"
        "继续补充一些正文内容，确保长度足以形成一个有效的分块。\n")
    kb_draft = _create_kb(app_client, admin_headers, _unique("建议草稿库"), mode="wiki")
    db_session.add(models.WikiPage(
        kb_id=kb_draft["id"], slug="secret-draft", title="秘密草稿主题", summary="",
        status=models.WikiPageStatus.draft.value, human_locked=False,
        order_index=0, parent_slug="",
    ))
    db_session.commit()
    kb_deleted = _kb_with_doc(
        app_client, admin_headers, _unique("建议已删库"), "已删主题.md",
        "# 已删主题\n\n这段内容在文档删除后不应再出现在建议问题里。\n")
    docs = app_client.get(f"/api/kbs/{kb_deleted['id']}/documents", headers=admin_headers)
    assert docs.status_code == 200, docs.text
    doc_id = docs.json()["items"][0]["id"]
    deleted = app_client.delete(f"/api/documents/{doc_id}", headers=admin_headers)
    assert deleted.status_code == 200, deleted.text
    _drain()

    grants = [{"kb_id": kb["id"], "level": "read"}
              for kb in (kb_empty, kb_plain, kb_draft, kb_deleted)]
    _, headers = _make_employee(app_client, admin_headers, grants)
    data = _suggestions(app_client, headers)

    assert data["items"] == [], data
    assert data["total"] == 0
    text = json.dumps(data, ensure_ascii=False)
    assert "秘密草稿主题" not in text
    assert "已删主题" not in text
    for demo in DEMO_QUESTIONS:
        assert demo not in text


def test_suggestions_cap_at_five_and_dedupe_topics(app_client, admin_headers):
    """R9-1（截断与去重）：最多 5 条、同主题只出现一次。"""
    sections = [
        ("住宿标准", "一线城市住宿上限 600 元每晚，其他城市 400 元每晚，超标部分由个人承担。"),
        ("审批流程", "提交人提交单据后，依次经过直属主管、部门负责人、财务复核，最后出纳付款。"),
        ("交通标准", "高铁二等座为标准配置，市内交通实报实销，单次超过 200 元需要说明事由。"),
        ("票据要求", "所有报销必须提供合规发票，电子发票需提供 PDF 原件。"),
        ("借款规定", "因公借款需填写借款单，经部门负责人批准后由财务支付。"),
        ("报销时限", "差旅报销需在返回后十个工作日内提交，逾期需附说明。"),
        ("出差申请", "出差前需在系统提交出差申请，经直属主管批准后方可出行。"),
        ("住宿标准", "重复出现的住宿主题标题不应生成重复的问题建议。"),
    ]
    md = "# 制度汇编\n\n" + "\n".join(f"## {title}\n\n{body}\n" for title, body in sections)
    kb_name = _unique("建议截断库")
    kb = _kb_with_doc(app_client, admin_headers, kb_name, "制度汇编.md", md)
    _, headers = _make_employee(app_client, admin_headers,
                                [{"kb_id": kb["id"], "level": "read"}])

    data = _suggestions(app_client, headers)
    items = data["items"]
    assert data["total"] == len(items) == 5, items
    _assert_question_contract(items)
    assert all(i["kb_name"] == kb_name for i in items)
    questions = [i["question"] for i in items]
    assert questions == [
        "住宿标准是怎么规定的？",
        "审批流程的流程是什么？",
        "交通标准是怎么规定的？",
        "票据要求是怎么规定的？",
        "借款规定是怎么规定的？",
    ], questions
    assert [i["title"] for i in items].count("住宿标准") == 1
