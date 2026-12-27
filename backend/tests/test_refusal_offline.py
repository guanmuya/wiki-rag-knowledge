"""离线抽取式问答的相关性门槛与结构化拒答（R1-1 ~ R1-10）。

离线（没有可用生成模型）时，只有与用户**原始问题**有实质相关性的证据才允许
进入抽取式回答；没有任何实质相关证据时，最终展示必须是结构化拒答块：
固定前置句开头、不列无关片段、不带 `[n]` 引用、不带「离线演示模式」抬头。

模型路径（模型拒答 / 半答半拒 / 正常回答 / 部分回答）照规格 §1.2 C 保持既有
判定，这里锁住回归约束。完整模型拒答基线见 test_refusal.py。
"""
from __future__ import annotations

import json
import re
import uuid

import pytest

from app import models
from app.services import answering, llm, worker

REFUSAL_LEAD = answering.REFUSAL_LEAD
# 离线测试库：三篇文档，标题互不重叠，正文刻意避开「公司 / 怎么 / 什么 / 没有 /
# 可以」等常见字词，保证无关问题只能靠离线哈希向量「凑巧」召回（覆盖率 0）。
DOCS = {
    "住宿标准.md": (
        "# 住宿标准\n\n"
        "一线城市住宿上限 600 元每晚，其他城市 400 元每晚，超标部分由个人承担。\n"
        "出差人员入住时应选择标准间，住宿发票需与行程单一致。\n"
    ),
    "报销标准.md": (
        "# 报销标准\n\n"
        "差旅报销需在返回后十个工作日内提交，交通费实报实销，餐费按每日 80 元定额补助。\n"
        "报销单据须附合规发票，电子发票需提供原件。\n"
    ),
    "考勤管理.md": (
        "# 考勤管理\n\n"
        "每日工时为八小时、每周四十小时，考勤以门禁记录为准。\n"
        "调休需提前在系统提交申请，经直属主管批准后方可计入。\n"
    ),
}
REAL_TOPICS = {"住宿标准", "报销标准", "考勤管理"}
# 抽取式回答里会出现、但只属于无关文档的正文特征句
UNRELATED_FRAGMENTS = ("每日八小时", "十个工作日", "80 元定额补助", "调休需提前", "门禁记录")
OTHER_DOC_FRAGMENTS = ("每日八小时", "门禁记录", "十个工作日", "80 元定额补助")


@pytest.fixture()
def offline_llm(monkeypatch):
    """强制离线：不读取别的用例留下的模型配置，也不发起任何网络调用。"""
    monkeypatch.setattr(llm, "resolve_model", lambda db, purpose: None)


def _unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def _drain() -> None:
    while worker.run_once("test"):
        pass


def _offline_kb(app_client, admin_headers) -> dict:
    kb = app_client.post("/api/kbs", headers=admin_headers,
                         json={"name": _unique("离线拒答库"), "description": "",
                               "mode": "basic"}).json()
    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", (name, text.encode(), "text/markdown"))
                                for name, text in DOCS.items()])
    assert up.status_code == 200, up.text
    _drain()
    return kb


def _conversation(app_client, admin_headers, kb: dict, title: str = "拒答会话") -> int:
    r = app_client.post("/api/conversations", headers=admin_headers,
                        json={"title": title, "kb_ids": [kb["id"]]})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _ask(app_client, admin_headers, kb: dict, question: str) -> dict:
    cid = _conversation(app_client, admin_headers, kb)
    r = app_client.post(f"/api/conversations/{cid}/ask", headers=admin_headers,
                        json={"question": question})
    assert r.status_code == 200, r.text
    return r.json()


def _events(text: str) -> list[dict]:
    events: list[dict] = []
    for block in text.split("\n\n"):
        for line in block.splitlines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return events


def _stream(app_client, admin_headers, cid: int, question: str) -> list[dict]:
    response = app_client.post(f"/api/conversations/{cid}/ask/stream",
                               headers=admin_headers, json={"question": question})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    return _events(response.text)


def _assistant_history(app_client, admin_headers, cid: int) -> list[dict]:
    detail = app_client.get(f"/api/conversations/{cid}", headers=admin_headers)
    assert detail.status_code == 200, detail.text
    return [m for m in detail.json()["messages"] if m["role"] == "assistant"]


MODEL_TOPICS = {"住宿标准", "交通标准", "审批流程", "票据要求"}


def _assert_real_question_items(items: list[dict], *, kb_name: str, original: str,
                                topics: set[str] = REAL_TOPICS) -> None:
    """建议问题必须来自库内真实标题、以「？」结尾、且不是本次原问题。"""
    questions = [i for i in items if i.get("kind") == "question"]
    assert questions, f"拒答必须给出真实问题建议：{items}"
    for item in questions:
        assert item["kb_name"] == kb_name
        assert item["title"] in topics, item
        assert item["question"].endswith("？"), item
        assert item["question"] != original, "不能把用户刚问过的问题原样再推荐一遍"
        assert len(item["question"]) > len(item["title"])


def _assert_structured_refusal(content: str) -> None:
    assert content.startswith(REFUSAL_LEAD), content[:160]
    assert content.count(REFUSAL_LEAD) == 1, f"前置句重复了：{content[:200]}"
    assert "（离线演示模式" not in content, "结构化拒答不能带抽取式抬头"
    assert not re.search(r"\[\d+\]", content), f"拒答正文不能带引用编号：{content}"
    assert not re.search(r"(?m)^-\s.*\[\d+\]\s*$", content), f"不能再列片段列表：{content}"
    assert "以上内容来自检索到的资料片段" not in content


# ---------------------------------------------------------------- R1-1
@pytest.mark.parametrize("question", [
    "公司股票期权怎么行权？",
    "火星上有没有液态水？",
    "zzqqxx banana rocket quantum entanglement",
])
def test_offline_unrelated_question_gives_structured_refusal(
        app_client, admin_headers, offline_llm, question):
    """R1-1 离线无实质相关证据 → 结构化拒答（三问参数化）。"""
    kb = _offline_kb(app_client, admin_headers)
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"无关问题不能输出片段：{content[:200]}"
    assert data["refusal_reason"], "拒答必须给出可读原因"
    _assert_structured_refusal(content)
    for fragment in ("住宿上限", "600 元每晚", "每日八小时", "十个工作日"):
        assert fragment not in content, f"拒答正文混入了无关片段「{fragment}」"
    assert "你可以试试这样问" in content
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"], original=question)


# ---------------------------------------------------------------- R1-2
def test_offline_relevant_question_keeps_extractive_answer(
        app_client, admin_headers, offline_llm):
    """R1-2 离线有实质相关证据 → 正常抽取式回答保持，且只引用相关片段。"""
    kb = _offline_kb(app_client, admin_headers)
    data = _ask(app_client, admin_headers, kb, "一线城市住宿上限是多少？")
    content = data["content"]

    assert data["insufficient"] is False, data.get("refusal_reason")
    assert data["refusal_reason"] == ""
    assert data["suggestions"] == []
    assert "（离线演示模式：" in content
    assert "未调用生成模型" in content
    assert "一线城市住宿上限 600 元每晚" in content
    assert "[1]" in content
    assert not content.startswith(REFUSAL_LEAD)
    for fragment in OTHER_DOC_FRAGMENTS:
        assert fragment not in content, f"抽取式回答混入了无关文档片段「{fragment}」"


# ---------------------------------------------------------------- R1-3
def test_offline_partial_multi_subquestion_only_cites_relevant_evidence(
        app_client, admin_headers, offline_llm):
    """R1-3 离线部分相关（多子问题）→ 只引用相关证据 + 补充说明 + 建议。"""
    kb = _offline_kb(app_client, admin_headers)
    question = "住宿标准是多少？加班餐补标准是多少？"
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, content[:200]
    assert data["refusal_reason"]
    assert "一线城市住宿上限 600 元每晚" in content
    assert "[1]" in content
    assert "补充说明：" in content
    assert "加班餐补标准是多少" in content, "缺失子问题必须列在补充说明里"
    assert "[2]" not in content and "[3]" not in content, "只给相关证据编号引用"
    for fragment in OTHER_DOC_FRAGMENTS:
        assert fragment not in content, f"部分回答混入了无关文档片段「{fragment}」"
    assert not content.startswith(REFUSAL_LEAD), "部分回答不强制加固定前置句"
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"], original=question)


# ---------------------------------------------------------------- 模型路径回归
MODEL_DOC = """# 差旅报销办法

## 住宿标准

一线城市住宿上限 600 元每晚，其他城市 400 元每晚。超标部分由个人承担。

## 交通标准

高铁二等座为标准配置，市内交通实报实销，单次超过 200 元需要说明事由。

## 审批流程

提交人提交单据后，依次经过直属主管、部门负责人、财务复核，最后出纳付款。
财务在收到完整单据后 5 个工作日内完成付款。

## 票据要求

所有报销必须提供合规发票，电子发票需提供 PDF 原件。超过 30 天未提交需附说明。
"""


def _model_kb(app_client, admin_headers) -> dict:
    kb = app_client.post("/api/kbs", headers=admin_headers,
                         json={"name": _unique("模型拒答回归库"), "description": "",
                               "mode": "basic"}).json()
    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", ("refuse-model.md", MODEL_DOC.encode(),
                                           "text/markdown"))])
    assert up.status_code == 200, up.text
    _drain()
    return kb


def _scripted_chat(monkeypatch, answer: str) -> None:
    """分析节点不是 JSON（走规则兜底），最终生成节点返回脚本化回答。"""
    def fake_chat(db, messages, **kwargs):
        if kwargs.get("json_mode"):
            return "不是 JSON"
        return answer
    monkeypatch.setattr(llm, "chat", fake_chat)


# ---------------------------------------------------------------- R1-4
@pytest.mark.parametrize("question, output, detail_expected", [
    ("量子计算机的退相干时间是多少？",
     "现有资料不足以回答这个问题。资料里没有关于量子计算机退相干时间的内容。",
     "量子计算机退相干时间"),
    ("住宿标准和加班餐补",
     "资料里没有提到加班餐补。住宿标准是一线城市 600 元每晚[1]。",
     "住宿标准是一线城市 600 元每晚[1]"),
])
def test_model_refusal_and_half_answer_use_structured_block(
        app_client, admin_headers, monkeypatch, offline_llm,
        question, output, detail_expected):
    """R1-4 模型拒答 / 半答半拒 → 固定前置句 + 真实资源与建议（回归）。"""
    kb = _model_kb(app_client, admin_headers)
    _scripted_chat(monkeypatch, output)
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, content[:200]
    assert data["refusal_reason"]
    assert content.startswith(REFUSAL_LEAD), content[:160]
    assert content.count(REFUSAL_LEAD) == 1, f"前置句重复了：{content[:200]}"
    assert detail_expected in content, content[:400]
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"], original=question,
                                topics=MODEL_TOPICS)


@pytest.mark.parametrize("original", ["住宿标准和加班餐补"])
def test_model_refusal_case3_lists_hit_resources(app_client, admin_headers,
                                                 monkeypatch, offline_llm, original):
    """R1-4 ③ 无引用且「只提到…没有提到…」也判拒答，并列出本次命中的资料。"""
    kb = _model_kb(app_client, admin_headers)
    _scripted_chat(monkeypatch, "资料里只提到住宿上限，没有提到餐补。")
    data = _ask(app_client, admin_headers, kb, "住宿标准和加班餐补")
    content = data["content"]

    assert data["insufficient"] is True, content[:200]
    assert data["refusal_reason"]
    assert content.startswith(REFUSAL_LEAD)
    assert content.count(REFUSAL_LEAD) == 1, content[:200]
    assert "本次检索到这些资料" in content
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"],
                                original=original, topics=MODEL_TOPICS)
    resources = [i for i in data["suggestions"] if i.get("kind") == "resource"]
    assert resources, f"命中的资料没有列出来：{data['suggestions']}"
    assert all(r["title"] for r in resources)
    assert all(r["kb_name"] == kb["name"] for r in resources)


# ---------------------------------------------------------------- R1-5
@pytest.mark.parametrize("question, answer", [
    ("一线城市住宿上限是多少？",
     "一线城市住宿上限为 600 元每晚，超标部分由个人承担。[1]"),
    ("住宿标准和加班餐补",
     "一线城市住宿上限为 600 元每晚，超标部分由个人承担；其他城市为 400 元每晚。"
     "报销时需要提供住宿发票与行程单，发票抬头必须是公司全称，"
     "金额与实际入住天数一致。单据由直属主管审批后交财务复核，"
     "复核通过后由出纳在五个工作日内付款[1]。资料里没有提到加班餐补。"),
])
def test_model_normal_answer_is_not_treated_as_refusal(
        app_client, admin_headers, monkeypatch, offline_llm, question, answer):
    """R1-5 模型正常回答不误判（回归）。"""
    kb = _model_kb(app_client, admin_headers)
    _scripted_chat(monkeypatch, answer)
    data = _ask(app_client, admin_headers, kb, question)

    assert data["insufficient"] is False, data.get("refusal_reason")
    assert data["refusal_reason"] == ""
    assert data["suggestions"] == []
    assert answer in data["content"]
    assert not data["content"].startswith(REFUSAL_LEAD)


# ---------------------------------------------------------------- R1-6
def test_model_partial_answer_keeps_body_and_adds_note(
        app_client, admin_headers, monkeypatch, offline_llm):
    """R1-6 模型部分回答 → 保留正文 + 补充说明 + 建议。"""
    kb = _model_kb(app_client, admin_headers)

    def fake_chat(db, messages, **kwargs):
        system = messages[0].get("content") or ""
        if kwargs.get("json_mode"):
            if "意图分析节点" in system:
                return json.dumps({"label": "规范查询", "reason": "问标准"}, ensure_ascii=False)
            if "查询路由节点" in system:
                return json.dumps({"mode": "multi_query",
                                   "queries": ["住宿标准", "加班餐补"],
                                   "reason": "两个主题"}, ensure_ascii=False)
            if "覆盖度评估节点" in system:
                return json.dumps({"sufficient": False,
                                   "missing_queries": ["加班餐补"],
                                   "reason": "缺少餐补资料"}, ensure_ascii=False)
            if "查询重写节点" in system:
                return json.dumps({"queries": []}, ensure_ascii=False)
        return "住宿上限 600 元每晚[1]。"

    monkeypatch.setattr(llm, "chat", fake_chat)
    question = "住宿标准和加班餐补"
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, content[:200]
    assert data["refusal_reason"]
    assert "住宿上限 600 元每晚[1]" in content
    assert "补充说明：" in content
    assert "加班餐补" in content
    assert not content.startswith(REFUSAL_LEAD), "部分回答不强制加固定前置句"
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"], original=question,
                                topics=MODEL_TOPICS)


# ---------------------------------------------------------------- R1-7
def test_empty_kb_refusal_has_fallback_and_no_suggestions(
        app_client, admin_headers, offline_llm):
    """R1-7 空库提问 → 前置句 + 兜底提示。"""
    kb = app_client.post("/api/kbs", headers=admin_headers,
                         json={"name": _unique("离线空库"), "description": "",
                               "mode": "basic"}).json()
    data = _ask(app_client, admin_headers, kb, "公司年假有几天")

    assert data["insufficient"] is True
    assert data["refusal_reason"]
    assert data["content"].startswith(REFUSAL_LEAD)
    assert answering.FALLBACK_HINT in data["content"]
    assert data["evidence"] == []
    assert data["suggestions"] == []


# ---------------------------------------------------------------- R1-8
def test_model_failure_degrades_to_offline_for_related_and_unrelated(
        app_client, admin_headers, db_session, monkeypatch):
    """R1-8 生成模型不可用降级离线（相关 vs 无关）。

    库内真的配了默认对话模型配置，但 `llm.chat` 抛 ModelUnavailable（供应商 429），
    向量仍然走离线哈希（embedding 无配置），确保不会发出真实网络请求。
    """
    kb = _offline_kb(app_client, admin_headers)
    provider = models.Provider(
        name=_unique("离线降级供应商"), base_url="http://127.0.0.1:9/v1",
        enabled=True, protocol=models.DEFAULT_PROTOCOL)
    db_session.add(provider)
    db_session.flush()
    model_cfg = models.ModelConfig(
        provider_id=provider.id, purpose=models.ModelPurpose.llm.value,
        model="broken-chat-model", label="不可用对话模型", is_default=True, enabled=True)
    db_session.add(model_cfg)
    db_session.commit()

    def broken_chat(db, messages, **kwargs):
        raise llm.ModelUnavailable("供应商返回 429: too many requests")

    monkeypatch.setattr(llm, "chat", broken_chat)

    related = _ask(app_client, admin_headers, kb, "一线城市住宿上限是多少？")
    content = related["content"]
    assert related["insufficient"] is False, content[:200]
    assert "生成模型调用失败" in content
    assert "供应商返回 429" in content, "失败原因不能丢"
    assert "一线城市住宿上限 600 元每晚" in content
    assert related["usage"]["mode"] == "offline"
    assert related["usage"]["offline_reason"]
    for fragment in OTHER_DOC_FRAGMENTS:
        assert fragment not in content, f"降级抽取混入了无关文档片段「{fragment}」"

    unrelated = _ask(app_client, admin_headers, kb, "公司股票期权怎么行权？")
    content = unrelated["content"]
    assert unrelated["insufficient"] is True, content[:200]
    assert unrelated["refusal_reason"]
    _assert_structured_refusal(content)
    assert "住宿上限" not in content and "600 元每晚" not in content
    assert unrelated["usage"]["mode"] == "offline"
    assert unrelated["usage"]["offline_reason"], "生成失败原因不能因为拒答而丢失"


# ---------------------------------------------------------------- R1-9
def test_stream_offline_refusal_uses_answer_replace_and_matches_ask(
        app_client, admin_headers, offline_llm):
    """R1-9 流式 SSE 拒答：answer_replace、无片段增量、done 一致。"""
    kb = _offline_kb(app_client, admin_headers)
    question = "火星上有没有液态水？"
    plain = _ask(app_client, admin_headers, kb, question)
    assert plain["insufficient"] is True, "前置条件：普通 /ask 已是结构化拒答"

    cid = _conversation(app_client, admin_headers, kb, title="流式拒答")
    events = _stream(app_client, admin_headers, cid, question)
    types = [e["type"] for e in events]
    assert types[-1] == "done", types[-5:]
    replaces = [e for e in events if e["type"] == "answer_replace"]
    assert replaces, f"拒答必须通过 answer_replace 给出最终正文：{types}"
    done = events[-1]
    replace_index = max(i for i, e in enumerate(events) if e["type"] == "answer_replace")
    assert replace_index < len(events) - 1, "answer_replace 必须在 done 之前"
    final = replaces[-1]["content"]
    assert final == done["content"]
    assert final.startswith(REFUSAL_LEAD)
    assert done["insufficient"] is True
    assert done["refusal_reason"] and done["refusal_reason"] == plain["refusal_reason"]
    assert done["suggestions"] == plain["suggestions"]
    assert done["content"] == plain["content"]
    assert done["message"]["content"] == done["content"]

    for event in events:
        if event["type"] != "answer":
            continue
        delta = event.get("delta") or ""
        assert "（离线演示模式" not in delta, "流里不能先推抽取式抬头再替换"
        assert "住宿上限" not in delta and "600 元每晚" not in delta, (
            "流里不能先推送无关片段正文再替换")

    # 落库后的历史消息与 done 一致
    history = _assistant_history(app_client, admin_headers, cid)
    last = history[-1]
    assert last["status"] == "ok"
    assert last["content"] == done["content"]
    assert last["insufficient"] is True
    assert last["suggestions"] == done["suggestions"]
    assert last["refusal_reason"] == done["refusal_reason"]


# ---------------------------------------------------------------- R1-10
def test_offline_refusal_history_and_legacy_rows(app_client, admin_headers,
                                                 db_session, offline_llm):
    """R1-10 历史持久化与老数据兼容。"""
    kb = _offline_kb(app_client, admin_headers)
    question = "火星上有没有液态水？"
    cid = _conversation(app_client, admin_headers, kb, title="历史一致性")
    r = app_client.post(f"/api/conversations/{cid}/ask", headers=admin_headers,
                        json={"question": question})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["insufficient"] is True

    history = _assistant_history(app_client, admin_headers, cid)
    last = history[-1]
    assert last["content"] == data["content"]
    assert last["insufficient"] == data["insufficient"]
    assert last["suggestions"] == data["suggestions"]
    assert last["refusal_reason"] == data["refusal_reason"]
    assert last["refusal_reason"], "拒答原因必须能从历史读回"

    legacy_cid = _conversation(app_client, admin_headers, kb, title="老数据")
    db_session.add(models.Message(
        conversation_id=legacy_cid, role="assistant", content="旧版本写下的拒答回答",
        kb_ids="[]", evidence="[]",
        route=json.dumps({"insufficient": True, "usage": {}, "kb_routes": []}),
    ))
    db_session.add(models.Message(
        conversation_id=legacy_cid, role="assistant", content="route 不是合法 JSON",
        kb_ids="[]", evidence="", route="{not json",
    ))
    db_session.add(models.Message(
        conversation_id=legacy_cid, role="assistant", content="字段类型不对",
        kb_ids="[]", evidence="[]",
        route=json.dumps({"insufficient": False, "suggestions": "坏值",
                          "refusal_reason": 7}),
    ))
    db_session.commit()

    detail = app_client.get(f"/api/conversations/{legacy_cid}", headers=admin_headers)
    assert detail.status_code == 200, detail.text
    by_content = {m["content"]: m for m in detail.json()["messages"]}
    legacy = by_content["旧版本写下的拒答回答"]
    assert legacy["suggestions"] == []
    assert legacy["refusal_reason"] == ""
    assert legacy["insufficient"] is True
    for content in ("route 不是合法 JSON", "字段类型不对"):
        msg = by_content[content]
        assert msg["suggestions"] == []
        assert msg["refusal_reason"] == ""


# ------------------------------------------------- Build 第 2 轮：跨边界伪词回归（评审补充）
REVIEW_DOC = "# 报销标准说明\n\n报销标准说明：差旅住宿上限 600 元每晚。\n"


def _single_doc_kb(app_client, admin_headers, filename: str, text: str) -> dict:
    kb = app_client.post("/api/kbs", headers=admin_headers,
                         json={"name": _unique("跨边界测试库"), "description": "",
                               "mode": "basic"}).json()
    up = app_client.post(f"/api/kbs/{kb['id']}/documents", headers=admin_headers,
                         files=[("files", (filename, text.encode(), "text/markdown"))])
    assert up.status_code == 200, up.text
    _drain()
    return kb


@pytest.mark.parametrize("question", [
    "财务报销标准是什么？",
    "工作下住宿上限是多少？",
])
def test_offline_cross_boundary_question_gives_structured_refusal(
        app_client, admin_headers, offline_llm, question):
    """评审回归：财务报销标准 / 工作下住宿上限 不能靠跨词边界碎片命中报销住宿文档。"""
    kb = _single_doc_kb(app_client, admin_headers, "报销标准说明.md", REVIEW_DOC)
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"跨边界拼接问题不能输出无关片段：{content[:200]}"
    assert data["refusal_reason"]
    _assert_structured_refusal(content)
    assert "600 元每晚" not in content
    _assert_real_question_items(data["suggestions"], kb_name=kb["name"],
                                original=question, topics={"报销标准说明"})


@pytest.mark.parametrize("question, decoy_text", [
    # 干扰正文里恰好出现「务报」（服务报表）和「财务」二字，但没有「报销标准」这件事
    ("财务报销标准是什么？",
     "# 行政报表通知\n\n工作日需提交财务服务报表与季度任务报表，填写完成后交行政部门汇总归档。\n"),
    # 干扰正文里恰好出现「下住」（上下住宿）和「工作」「住宿」二字，但没说住宿上限
    ("工作下住宿上限是多少？",
     "# 宿舍行政通知\n\n工作日宿舍管理处发布通知，上下住宿安排由行政统一协调。\n"),
])
def test_offline_cross_boundary_bigrams_inside_unrelated_text_do_not_match(
        app_client, admin_headers, offline_llm, question, decoy_text):
    """即使无关正文里真的存在「务报」「下住」字样，也不能被当成原问题实质词命中。"""
    kb = _single_doc_kb(app_client, admin_headers, "行政通知.md", decoy_text)
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"跨边界二元组不能算实质相关：{content[:200]}"
    _assert_structured_refusal(content)
    assert data["refusal_reason"]


@pytest.mark.parametrize("question", [
    "财务报销标准是什么？",
    "工作下住宿上限是多少？",
])
def test_substantive_terms_have_no_cross_boundary_fragments(question):
    """实质词提取不得在泛词/虚词两侧之间切出「务报」「下住」「限是」「是什」等碎片。"""
    terms = answering._substantive_terms(question)
    for bad in ("务报", "下住", "作下", "限是", "是什", "销标"):
        assert bad not in terms, f"{question} 产生了跨边界碎片词 {bad}：{terms}"


# ------------------------------------------------- Build 第 3 轮：整段主题边界回归（评审补充）
@pytest.mark.parametrize("doc_text", [
    # 评审原例：文档讲「护照类型」分类，不是「和尚护照」这件事的规定
    "和尚护照类型有哪些？审核和注册路径 14 年。",
    # 更长复合概念同理：「和尚护照类型说明」里嵌了「和尚护照」，但讲仍是分类说明
    "和尚护照类型说明：按寺院所属地区分为三类，审批路径各不同。",
])
def test_offline_substring_topic_in_other_topic_gives_refusal(
        app_client, admin_headers, offline_llm, doc_text):
    """「和尚护照」只是更长主题「和尚护照类型」的子串时，不算问「和尚护照」的实质命中。"""
    kb = _single_doc_kb(app_client, admin_headers, "说明.md", f"# 说明\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, "和尚护照？")
    content = data["content"]

    assert data["insufficient"] is True, f"子串撞上其它主题不能输出抽取片段：{content[:200]}"
    assert data["refusal_reason"]
    _assert_structured_refusal(content)
    assert "审核和注册路径" not in content and "寺院所属地区" not in content


@pytest.mark.parametrize("question, doc_text", [
    ("和尚护照类型有哪些？", "和尚护照亮灯，证件其他说明。"),
    # 同机制变体：主题中间被其它实义字隔开，残余字里即使混有「有 / 的 / 在」等字也不能跳字拼接命中
    ("护照领取条件是什么？", "护照的领取条件已另行张贴。"),
    ("住宿上限是多少？", "住宿的上限标准另行通知。"),
])
def test_offline_segment_with_gap_characters_does_not_match(
        app_client, admin_headers, offline_llm, question, doc_text):
    """实质短语段中间隔着非连续字时，不能靠忽略中间残余字强行拼出命中。"""
    kb = _single_doc_kb(app_client, admin_headers, "通知.md", f"# 通知\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"段内跳字拼接命中不能输出抽取片段：{content[:200]}"
    _assert_structured_refusal(content)
    assert data["refusal_reason"]


@pytest.mark.parametrize("question, doc_text", [
    # 正面对照：文档确实在讲这个主题本身（标题/句首完整出现，或紧接制度类后缀），仍正常抽取
    ("和尚护照？", "和尚护照说明：首次申领需持寺院证明，审核和注册路径共 14 年。"),
    ("和尚护照类型有哪些？", "和尚护照类型说明：按用途分为公务与普通两类。"),
    ("一线城市住宿上限是多少？", "一线城市住宿上限 600 元每晚，其他城市 400 元每晚。"),
])
def test_offline_whole_segment_match_still_answers_relevant(
        app_client, admin_headers, offline_llm, question, doc_text):
    """整段主题完整出现在证据中（或紧接说明/规定/流程等制度后缀）时保持正常抽取回答。"""
    kb = _single_doc_kb(app_client, admin_headers, "规定.md", f"# 规定\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is False, f"主题完整相关时不应误拒：{content[:200]}"
    assert "（离线演示模式：" in content
    assert "[1]" in content
    assert not content.startswith(REFUSAL_LEAD)


# ------------------------------------------------- Build 第 4 轮：自然问法防误拒回归（评审补充）
@pytest.mark.parametrize("question, doc_text, expected_text", [
    # 评审原例 1：同主题属性词「标准」与文档的「上限」说法不同，但核心主题「一线城市住宿」相同
    ("一线城市住宿标准是多少？", "一线城市住宿上限 600 元每晚。", "600 元每晚"),
    # 评审原例 2：「怎么规定的」是查词尾缀，证据陈述规定内容而不必出现「规定」二字
    ("住宿标准是怎么规定的？", "住宿标准：一线城市住宿上限 600 元每晚。", "一线城市住宿上限"),
    # 评审原例 3：「是怎么样的」是问法，不应切出「是」或要求证据出现「怎么样」
    ("审批流程是怎么样的？", "审批流程：由部门负责人审批后报销。", "部门负责人审批"),
    # 「怎么规定」直接连接在主题后、中间不带「是」：证据陈述额度数值而不复述「怎么规定」
    ("住宿标准怎么规定？", "差旅住宿上限为 600 元每晚，超标部分自理。", "600 元每晚"),
    # 自然口语化问法（带请问/公司/和…呢等自然成分）对真实给出的政策证据不误拒
    ("请问公司的年假有几天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
])
def test_offline_natural_question_phrasing_matches_policy_evidence(
        app_client, admin_headers, offline_llm, question, doc_text, expected_text):
    """自然问法中的疑问尾缀与属性近义说法不应被当成必须逐字命中的独立主题段。"""
    kb = _single_doc_kb(app_client, admin_headers, "制度.md", f"# 制度\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is False, f"有政策依据的自然问法不应误拒：{content[:240]}"
    assert data["refusal_reason"] == ""
    assert "（离线演示模式：" in content
    assert expected_text in content, content[:240]
    assert not content.startswith(REFUSAL_LEAD)


def test_offline_natural_phrasing_partial_multi_question_keeps_relevant_part(
        app_client, admin_headers, offline_llm):
    """R1-3 类部分回答：自然问法的已答子问题正常保留相关证据，未覆盖子问题进补充说明。"""
    kb = _offline_kb(app_client, admin_headers)
    question = "住宿标准是怎么规定的？加班餐补标准是多少？"
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True
    assert "一线城市住宿上限 600 元每晚" in content
    assert "[1]" in content
    assert "补充说明：" in content
    assert "加班餐补标准是多少" in content
    assert "[2]" not in content and "[3]" not in content
    assert not content.startswith(REFUSAL_LEAD)


# ------------------------------------------------- Build 第 5 轮：疑问句法框架与数值混排回归（评审补充）
@pytest.mark.parametrize("question, doc_text, expected_text", [
    # 评审原例 1：数值后面带「吗」，不能切出带「有」尾巴的「差旅住宿标准有」去硬匹配
    ("差旅住宿标准有 600 元吗？", "差旅住宿标准：一线城市 600 元。", "600 元"),
    # 数值后的其他普通是非疑问形式
    ("差旅住宿标准是 600 元吗？", "差旅住宿标准：一线城市 600 元。", "600 元"),
    ("差旅住宿标准是不是 600 元？", "差旅住宿标准：一线城市 600 元。", "600 元"),
    ("一线城市住宿上限有 600 元吗？", "一线城市住宿上限 600 元每晚。", "600 元每晚"),
])
def test_offline_yes_no_after_value_matches_policy_evidence(
        app_client, admin_headers, offline_llm, question, doc_text, expected_text):
    """数值后接「吗 / 是不是 / 是…吗」的是非问句应识别主题，不因中间数值而误拒。"""
    kb = _single_doc_kb(app_client, admin_headers, "标准.md", f"# 标准\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is False, f"有依据的是非问句不应误拒：{content[:240]}"
    assert data["refusal_reason"] == ""
    assert expected_text in content
    assert not content.startswith(REFUSAL_LEAD)


@pytest.mark.parametrize("question, doc_text, expected_text", [
    # 评审原例 2：疑问尾缀「有吗」紧跟在主题后
    ("年假有吗？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    # 评审原例 3：疑问框架「是不是」被数值隔开（不应当切成「年假是不」）
    ("年假是不是 5 天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    # 同族：「有没有 / 能不能 / 是否」被数值或补充成分隔开
    ("差旅住宿标准有没有 600 元？", "差旅住宿标准：一线城市 600 元。", "600 元"),
    ("年假是不是每年 5 天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("年假能不能达到 5 天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    # 疑问框架在句首，后面跟主题（如「怎么报销差旅费」对应报销制度）
    ("怎么报销差旅费？", "差旅报销规定：差旅费需在返回后十个工作日内提交报销。", "十个工作日"),
])
def test_offline_interrogative_phrase_separated_from_topic_matches(
        app_client, admin_headers, offline_llm, question, doc_text, expected_text):
    """疑问短语（有吗 / 是不是 / 有没有 / 能不能 / 怎么）与主题被数值或小句隔开时不误拒。"""
    kb = _single_doc_kb(app_client, admin_headers, "制度.md", f"# 制度\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is False, f"疑问框架隔开不应误拒有依据主题：{content[:240]}"
    assert data["refusal_reason"] == ""
    assert expected_text in content
    assert not content.startswith(REFUSAL_LEAD)


@pytest.mark.parametrize("question, doc_text", [
    # 反例保护：剥掉「有 600 元吗」等疑问框架后主题本身不支持，仍然必须拒答，不能只因数字相同就抽取
    ("加班餐补有 600 元吗？", "差旅住宿标准：一线城市 600 元。"),
    ("财务报销标准有 600 元吗？", "报销标准说明：差旅住宿上限 600 元每晚。"),
    ("股票期权行权是不是 5 天？", "年假管理办法：正式员工每年享有带薪年假 5 天。"),
])
def test_offline_yes_no_unrelated_topic_still_refuses(
        app_client, admin_headers, offline_llm, question, doc_text):
    """疑问框架被正确剥离后，主题本身无实质相关证据时仍走结构化拒答（不能因数值相同误判相关）。"""
    kb = _single_doc_kb(app_client, admin_headers, "说明.md", f"# 说明\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"无关主题不能因 yes/no 问法误答：{content[:200]}"
    _assert_structured_refusal(content)
    assert data["refusal_reason"]


@pytest.mark.parametrize("question, doc_text, expected_text", [
    ("年假可以休几天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("年假能休几天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("公司没有年假吗？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("公司有年假吗？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("年假最多可以休几天？", "年假管理办法：正式员工每年享有带薪年假 5 天。", "5 天"),
    ("差旅住宿标准可以报销多少？", "差旅住宿标准：一线城市 600 元。", "600 元"),
    ("住宿标准有规定吗？", "住宿标准：一线城市住宿上限 600 元每晚。", "一线城市住宿上限"),
    ("住宿标准为 600 元吗？", "住宿标准：一线城市 600 元。", "600 元"),
    ("加班餐补没有吗？", "加班餐补标准：每餐 30 元。", "30 元"),
    ("为什么没有加班餐补？", "加班餐补标准：每餐 30 元。", "30 元"),
    ("有什么住宿标准？", "住宿标准：一线城市 600 元。", "600 元"),
])
def test_offline_modal_and_negated_question_frames_match(
        app_client, admin_headers, offline_llm, question, doc_text, expected_text):
    """情态/否定/动作疑问框架（可以休、能休、有规定、没有、最多、为…吗）不进入主题。"""
    kb = _single_doc_kb(app_client, admin_headers, "制度.md", f"# 制度\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is False, f"有依据的自然问法不应误拒：{content[:240]}"
    assert data["refusal_reason"] == ""
    assert expected_text in content
    assert not content.startswith(REFUSAL_LEAD)


@pytest.mark.parametrize("question, doc_text", [
    ("财务报销标准可以报销多少？", "报销标准说明：差旅住宿上限 600 元每晚。"),
    ("股票期权可以休几天？", "年假管理办法：正式员工每年享有带薪年假 5 天。"),
    ("加班餐补有规定吗？", "差旅住宿标准：一线城市 600 元。"),
])
def test_offline_modal_frames_do_not_match_unrelated_topic(
        app_client, admin_headers, offline_llm, question, doc_text):
    """剥离疑问框架后仍按主题匹配，不能因为「可以休 / 有规定」通用词而误答无关主题。"""
    kb = _single_doc_kb(app_client, admin_headers, "说明.md", f"# 说明\n\n{doc_text}\n")
    data = _ask(app_client, admin_headers, kb, question)
    content = data["content"]

    assert data["insufficient"] is True, f"无关主题不能因疑问框架误答：{content[:200]}"
    _assert_structured_refusal(content)
    assert data["refusal_reason"]
