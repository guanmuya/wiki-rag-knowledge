"""问答生成：证据组织 → 提示词 → 回答 + 引用校验。

原则：证据不足时明确说不知道，不让模型编造企业内部信息。
离线模式下退化为「抽取式回答 + 原文引用」，仍然可追溯。

拒答结构（k55 决策，方案 B：模型判定 + 统一文案，**不引入覆盖率硬阈值**）：

    现有资料不足以回答这个问题。

    <可选：缺什么 / 哪些库当前不可检索>

    本次检索到这些资料：          ← 本次真实命中的证据（heading / doc_name / page_title 去重）
    - 《知识库》文档 · 小节

    你可以试试这样问：            ← 从库内真实标题生成，默认 5 条
    1. 住宿标准是怎么规定的？

全部取不到时退化为「可以补充上传相关文档，或换一个更具体的问题。」——
建议必须来自库内真实内容，取不到就明说，不生成通用话术。
"""
from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config, models, wiki_visibility
from . import retrieval

log = logging.getLogger("wrk.answer")

SYSTEM_PROMPT = """你是企业内部知识库问答助手。严格遵守：
1. 只依据「资料」作答，不使用资料外的知识，不编造数字、人名、流程或承诺。
2. 每个结论后面用 [编号] 标注依据的资料；编号必须来自资料列表，
   不得为了凑格式而编造引用编号——编造编号比不标更糟。
3. 资料无法支撑这个问题时，必须先原样输出这一句：「现有资料不足以回答这个问题。」
   然后再用一两句话说明缺什么（缺哪类文档、缺哪个字段），
   不要用资料外的知识给出推测性答案，也不要半答半猜。
4. 只要资料确实能回答，就不要拒答；「资料里没提到某个细节」不等于整题无法回答，
   能回答的部分照常回答，缺的那一点在末尾说明即可。
5. 用中文回答，结构清晰；涉及流程时用有序步骤；涉及对比时用表格。
6. 不要复述资料原文的大段内容，要归纳。"""

# 拒答判定用的语气标记。顺序上把最具体的放在前面，便于在原因里写出命中的是哪一句。
REFUSAL_MARKERS = (
    "现有资料不足以回答",
    "资料不足以回答",
    "不足以回答这个问题",
    "不足以回答该问题",
    "资料不足",
    "未收录",
    "没有收录",
    "知识库中没有",
    "知识库未收录",
    "知识库里没有",
    "资料中没有",
    "资料里没有",
    "资料未提及",
    "资料未涉及",
    "没有相关资料",
    "无相关资料",
    "没有相关记录",
    "只提到",
    "无法回答",
    "无法确定",
    "无法提供",
    "未找到",
    "没有找到",
    "暂无相关",
)

# 固定前置句。用户明确要求「拒答答案可以有通用的前置文本」，
# 因此所有拒答路径（模型拒答 / 无证据 / 空库）都必须以这一句开头。
REFUSAL_LEAD = "现有资料不足以回答这个问题。"

# 完全取不到真实资源与真实标题时的兜底文案（明确、可执行，不假装有内容）。
FALLBACK_HINT = "可以补充上传相关文档，或换一个更具体的问题。"


def _env_int(name: str, default: int) -> int:
    try:
        return max(1, int(os.getenv(name, "") or default))
    except (TypeError, ValueError):
        return default


# 建议问题条数上限（任务要求「默认 5，可配」）。
# 放在 answering 本地而不是 config.py：config.py 由别的任务维护，这里不越界改动。
SUGGESTION_LIMIT = _env_int("WRK_SUGGESTION_LIMIT", 5)
# 「本次检索到这些资料」最多列几条，避免拒答文案比正常回答还长。
RESOURCE_LIMIT = _env_int("WRK_SUGGESTION_RESOURCE_LIMIT", 6)
# 判定「开头就是拒答」时看多少字符：模型被要求在回答最前面原样输出前置句，
# 所以只检查开头，避免正文里一句「资料里没写」把正常回答误判成拒答。
_LEAD_WINDOW = 80


# ------------------------------------------------------------------ 结构定义
@dataclass
class SuggestionBlock:
    """拒答正文 + 结构化建议。

    items 每项的字段语义（接口契约，只加字段不删）：
      kb_name  来源知识库名，前端用于标注「这条建议出自哪个库」；
      kind     "resource" = 本次检索命中的资料；"question" = 可点击填入输入框的建议问题；
      title    资料来源名（文档名 / Wiki 页面名 / 章节 heading），**一定是库内真实文本**；
      question 仅 kind="question" 时有值，前端点击后填入输入框。
    """

    text: str
    items: list[dict] = field(default_factory=list)


# ------------------------------------------------------------------ 拒答判定
def _strip_lead_noise(text: str) -> str:
    """去掉开头的空白、引用符、列表符、加粗符，便于判断「是不是以拒答开头」。"""
    return re.sub(r"^[\s>#*\-\u3000\"'“”‘’「」【】]+", "", text or "")


def _refusal_verdict(text: str, citations: dict) -> str:
    """判定这段回答是不是拒答，返回可读原因；返回空字符串表示「不是拒答」。

    为什么要重写判定（这是本次要修的漏洞）：
    旧逻辑 `(not cited) and any(marker in text)` 只要模型带一个合法引用编号就
    永远不会被判 insufficient——模型只要在硬答后面补个 [1]，拒答检测就失效了。

    新逻辑分两级，都不依赖覆盖率阈值：
    1. **开头就是拒答**：开头 80 字内命中拒答语句 → 一律判拒答，**不看引用**。
       模型被要求在回答最前面原样输出前置句，所以「带引用但开头就拒答」必须拦住。
    2. **没有任何有效引用 + 全文有拒答语气** → 判拒答（覆盖模型没按格式开头的情况）。

    已知取舍：像「资料中没有提到加班餐补，但住宿标准是 600 元[1]」这种半答半拒的
    回答也会被判为拒答（因为拒答语句出现在开头）。这是刻意选择的保守方向——
    宁可多提示一次「证据不足」，也不要放过模型用资料外知识硬答。
    """
    body = _strip_lead_noise(text)
    if not body:
        return ""
    lead = body[:_LEAD_WINDOW]
    for marker in REFUSAL_MARKERS:
        if marker in lead:
            return f"回答开头即声明资料不足（命中「{marker}」）"
    if not citations.get("cited"):
        for marker in REFUSAL_MARKERS:
            if marker in body:
                return f"没有有效引用且含拒答语气（命中「{marker}」）"
    return ""


# 可以整句剥掉的「纯拒答句式」前缀（不含携带具体缺失对象的「资料里没有…」等）。
REFUSAL_LEAD_MARKERS = (
    "现有资料不足以回答这个问题",
    "现有资料不足以回答该问题",
    "资料不足以回答这个问题",
    "资料不足以回答该问题",
    "不足以回答这个问题",
    "不足以回答该问题",
    "资料不足",
    "没有相关资料",
    "无相关资料",
    "没有相关记录",
    "暂无相关资料",
    "知识库中没有相关资料",
    "知识库未收录相关资料",
)


def _strip_refusal_lead(text: str) -> str:
    """把模型回答开头的固定拒答句剥掉，只留下「缺什么 / 已给出的依据」说明。

    否则拼出来的文案会变成「现有资料不足以回答这个问题。现有资料不足以回答这个问题。」。
    注意：只剥纯拒答句式；「资料里没有提到加班餐补」这类带具体缺失对象的句子要保留。
    """
    body = (text or "").strip()
    for _ in range(4):
        stripped = _strip_lead_noise(body)
        cut_to = None
        for marker in REFUSAL_LEAD_MARKERS:
            if not stripped.startswith(marker):
                continue
            tail = stripped[len(marker):]
            # 前缀后面紧跟分隔符（或已到句尾）才整句剥掉；否则只剥前缀本身，
            # 保留紧随其后的「：缺少 XX」之类的实质内容。
            if tail and tail[0] not in "。！？!?\n，,：:；; ":
                cut_to = len(marker)
            else:
                m = re.search(r"[。！？!?\n]", tail)
                cut_to = len(marker) + (m.end() if m else len(tail))
            break
        if cut_to is None:
            break
        rest = stripped[cut_to:].lstrip(" ，,：:；;\n")
        if rest == stripped:
            break
        body = rest
    return body.replace(REFUSAL_LEAD, " ").strip()


# ------------------------------------------------------------------ 建议来源
def _route_notes(routes: list[retrieval.KbRoute]) -> list[str]:
    """知识库层面的可读说明：哪些库当前不可检索 / 发生了检索方式回退。"""
    lines: list[str] = []
    unusable = [r for r in routes if r.used == "none"]
    fallback = [r for r in routes if r.fallback]
    if unusable:
        lines.append("以下知识库当前不可检索：")
        lines.extend(f"- 《{r.kb_name}》：{r.reason}" for r in unusable)
    if fallback:
        lines.append("以下知识库发生了检索方式回退：")
        lines.extend(f"- 《{r.kb_name}》：{r.reason}" for r in fallback)
    return lines


def _resource_items(evidence: list[retrieval.Evidence],
                    limit: int = RESOURCE_LIMIT) -> list[dict]:
    """本次真实命中的资料：page_title / doc_name / heading 去重后列出。"""
    out: list[dict] = []
    seen: set[str] = set()
    for ev in evidence:
        page = (ev.page_title or "").strip()
        doc = (ev.doc_name or "").strip()
        head = (ev.heading or "").strip()
        name = page or doc
        # Wiki 章节的 heading 在建索引时已经拼上了页面名（wiki.py 里 page.title + " / " + heading），
        # 再拼一次会出现「差旅报销 · 差旅报销 / 住宿标准」这种重复。
        parts = [head] if (page and head.startswith(page)) else [p for p in (name, head) if p]
        title = " · ".join(parts)
        if not title:
            continue
        key = f"{ev.kb_id}|{title}"
        if key in seen:
            continue
        seen.add(key)
        out.append({"kb_name": ev.kb_name, "kind": "resource", "title": title})
        if len(out) >= limit:
            break
    return out


_TOPIC_NOISE = re.compile(
    r"^(?:第[0-9一二三四五六七八九十百]+[章节条部分篇]\s*"
    r"|[0-9]+(?:\.[0-9]+)*[.、)）]\s*"
    r"|[一二三四五六七八九十]+[、.．]\s*"
    r"|[（(][0-9一二三四五六七八九十]+[)）]\s*)"
)


def _topic_label(raw: str) -> str:
    """把标题清洗成可读题材：取 heading_path 最末一级，去掉编号前缀。"""
    text = (raw or "").strip()
    if not text:
        return ""
    if " / " in text:
        text = text.split(" / ")[-1].strip()
    text = _TOPIC_NOISE.sub("", text).strip(" ：:。·-—")
    return text


def _topic_to_question(topic: str) -> str:
    """由真实标题生成一句能直接发出去的问题（不引入标题里没有的信息）。"""
    t = topic.strip()
    if not t:
        return ""
    if t.endswith(("？", "?")):
        return t
    if any(k in t for k in ("流程", "步骤", "手续", "环节")):
        return f"{t}的流程是什么？"
    if any(k in t for k in ("标准", "要求", "规定", "规范", "制度", "政策", "办法", "细则")):
        return f"{t}是怎么规定的？"
    if any(k in t for k in ("时间", "期限", "时限", "周期", "截止")):
        return f"{t}的时限要求是什么？"
    if any(k in t for k in ("清单", "列表", "目录", "名单", "范围")):
        return f"{t}包含哪些内容？"
    return f"关于「{t}」，资料里是怎么规定的？"


def _per_kb_rows(db: Session, kb_ids: list[int], stmt_factory, per_kb_limit: int) -> list[tuple[int, str]]:
    """按 `kb_ids` 给定顺序逐库查询标题候选，库内按自然顺序排列。

    调用方传入的 `kb_ids` 顺序即优先级（如首页建议按最新创建的知识库优先），
    避免全局按 `kb_id` 升序排序时只有最早创建的几个库能出现在建议里。
    """
    out: list[tuple[int, str]] = []
    for kb_id in kb_ids:
        rows = db.execute(stmt_factory(kb_id).limit(per_kb_limit)).all()
        out.extend((r[0], r[1] or "") for r in rows)
    return out


def _wiki_page_titles(db: Session, kb_ids: list[int], limit: int) -> list[tuple[int, str]]:
    if not kb_ids or limit <= 0:
        return []

    def stmt(kb_id: int):
        return (
            select(models.WikiPage.kb_id, models.WikiPage.title).where(
                models.WikiPage.kb_id == kb_id,
                models.WikiPage.status != models.WikiPageStatus.draft.value,
                models.WikiPage.current_version_id.is_not(None),
                wiki_visibility.visible_page(),
            ).order_by(models.WikiPage.order_index, models.WikiPage.id)
        )

    return _per_kb_rows(db, kb_ids, stmt, limit)


def _wiki_section_topics(db: Session, kb_ids: list[int], limit: int) -> list[tuple[int, str]]:
    if not kb_ids or limit <= 0:
        return []

    def stmt(kb_id: int):
        live = select(models.WikiPage.current_version_id).where(
            models.WikiPage.kb_id == kb_id,
            models.WikiPage.status != models.WikiPageStatus.draft.value,
            models.WikiPage.current_version_id.is_not(None),
            wiki_visibility.visible_page(),
        )
        return (
            select(models.WikiSection.kb_id, models.WikiSection.heading_path).where(
                models.WikiSection.kb_id == kb_id,
                models.WikiSection.page_version_id.in_(live),
                models.WikiSection.heading_path != "",
            ).order_by(models.WikiSection.page_id, models.WikiSection.ordinal)
        )

    return _per_kb_rows(db, kb_ids, stmt, limit)


def _chunk_topics(db: Session, kb_ids: list[int], limit: int) -> list[tuple[int, str]]:
    if not kb_ids or limit <= 0:
        return []

    def stmt(kb_id: int):
        return (
            select(models.Chunk.kb_id, models.Chunk.heading)
            .join(models.Document, models.Document.id == models.Chunk.doc_id).where(
                models.Chunk.kb_id == kb_id,
                models.Document.deleted.is_(False),
                models.Chunk.heading != "",
            ).order_by(models.Chunk.doc_id, models.Chunk.ordinal, models.Chunk.id)
        )

    # 每个库多取一些候选（主题去重后仍可能不够），保持各库按传入顺序、库内按文档顺序。
    return _per_kb_rows(db, kb_ids, stmt, max(limit * 4, 20))


def _topics_from_evidence(db: Session, kbs: list[models.KnowledgeBase],
                          evidence: list[retrieval.Evidence], *, limit: int,
                          skip_question: str = "") -> list[dict]:
    """优先从本次命中证据所在文档的其它真实分块标题里补建议主题。

    用于多子问题部分回答等场景：库内前几篇文档的标题若恰好与本次原问题相同
    被跳过，命中证据所属文档的后续小节标题能提供更贴题的真实建议。
    """
    if limit <= 0 or not evidence:
        return []
    name_of = {kb.id: kb.name for kb in kbs}
    doc_ids = list(dict.fromkeys(ev.doc_id for ev in evidence if ev.doc_id))[:8]
    candidates: list[tuple[int, str]] = []
    if doc_ids:
        rows = db.execute(
            select(models.Chunk.kb_id, models.Chunk.heading, models.Chunk.doc_id)
            .join(models.Document, models.Document.id == models.Chunk.doc_id).where(
                models.Chunk.doc_id.in_(doc_ids),
                models.Document.deleted.is_(False),
                models.Chunk.heading != "",
            ).order_by(models.Chunk.doc_id, models.Chunk.ordinal, models.Chunk.id)
        ).all()
        candidates = [(r[0], r[1] or "") for r in rows]

    out: list[dict] = []
    seen_topic: set[str] = set()
    seen_question: set[str] = set()
    skip = (skip_question or "").strip()
    for kb_id, raw in candidates:
        if len(out) >= limit:
            break
        topic = _topic_label(raw)
        if len(topic) < 2 or len(topic) > 40 or topic in seen_topic:
            continue
        question = _topic_to_question(topic)
        if not question or question in seen_question or question == skip:
            continue
        seen_topic.add(topic)
        seen_question.add(question)
        out.append({
            "kb_name": name_of.get(kb_id, ""),
            "kind": "question",
            "title": topic,
            "question": question,
        })
    return out


def _question_items(db: Session, kbs: list[models.KnowledgeBase], *, limit: int,
                    skip_question: str = "") -> list[dict]:
    """从库内真实标题生成建议问题。

    单库内优先级：Wiki 页面标题 → Wiki 章节 → 分块 heading（页面标题最像可问的主题）。
    多库时先为每个库各自按上述优先级排出主题队列，再跨库轮转挑选，避免早创建的
    Wiki 库把所有名额占满、导致其它可访问知识库完全不出现在建议里。
    """
    if limit <= 0 or not kbs:
        return []
    kb_ids = [kb.id for kb in kbs]
    name_of = {kb.id: kb.name for kb in kbs}
    skip = (skip_question or "").strip()

    # 每个知识库各自的有序去重主题列表（不跨库去重，最后再统一去重）。
    per_kb_topics: list[list[tuple[int, str]]] = []
    for kid in kb_ids:
        seen_local: set[str] = set()
        queue: list[tuple[int, str]] = []
        for fetch in (_wiki_page_titles, _wiki_section_topics, _chunk_topics):
            for kb_id, raw in fetch(db, [kid], max(limit, SUGGESTION_LIMIT) * 4):
                topic = _topic_label(raw)
                if len(topic) < 2 or len(topic) > 40 or topic in seen_local:
                    continue
                seen_local.add(topic)
                queue.append((kb_id, topic))
        per_kb_topics.append(queue)

    out: list[dict] = []
    seen_topic: set[str] = set()
    seen_question: set[str] = set()
    cursors = [0] * len(per_kb_topics)
    while len(out) < limit:
        added = False
        for i, queue in enumerate(per_kb_topics):
            while cursors[i] < len(queue):
                kb_id, topic = queue[cursors[i]]
                cursors[i] += 1
                question = _topic_to_question(topic)
                if (topic in seen_topic or not question
                        or question in seen_question or question == skip):
                    continue
                seen_topic.add(topic)
                seen_question.add(question)
                out.append({
                    "kb_name": name_of.get(kb_id, ""),
                    "kind": "question",
                    "title": topic,
                    "question": question,
                })
                added = True
                break
            if len(out) >= limit:
                break
        if not added:
            break
    return out[:limit]


def _suggestion_block(db: Session, kbs: list[models.KnowledgeBase],
                      evidence: list[retrieval.Evidence],
                      routes: list[retrieval.KbRoute], *,
                      detail: str = "", question: str = "") -> SuggestionBlock:
    """构造「前置拒答句 → 空行 → 你可以问什么」的完整文本与结构化建议。

    detail   插在前置句与建议之间的补充说明（模型自己说缺什么 / 哪些库不可检索）。
    question 本次用户提问，用于避免把原问题原样再推荐一遍。
    """
    resources = _resource_items(evidence)
    questions = _question_items(db, kbs, limit=SUGGESTION_LIMIT, skip_question=question)

    lines: list[str] = [REFUSAL_LEAD, ""]
    extra = (detail or "").strip()
    if extra:
        lines.extend([extra, ""])
    if resources:
        lines.append("本次检索到这些资料：")
        for item in resources:
            kb_name = item.get("kb_name") or ""
            title = item.get("title") or ""
            lines.append(f"- 《{kb_name}》{title}" if kb_name else f"- {title}")
        lines.append("")
    if questions:
        lines.append("你可以试试这样问：")
        for idx, item in enumerate(questions, start=1):
            lines.append(f"{idx}. {item['question']}")
        lines.append("")
    if not resources and not questions:
        lines.append(FALLBACK_HINT)
    return SuggestionBlock(text="\n".join(lines).strip() + "\n", items=resources + questions)


# ------------------------------------------------------------------ 抽取式降级
def _looks_like_table_row(text: str) -> bool:
    """判断一句话是不是 Markdown 表格行。

    离线抽取式回答会把整段原文按句切分后挑一句贴进列表项。表格行贴进去
    只会得到一长串 `| 假期类型 | 天数 |` 的竖线噪音（实测截图里就是这样），
    既不可读也不像回答，所以候选句里先把表格行排掉。
    """
    s = (text or "").strip()
    return s.count("|") >= 3 or bool(re.match(r"^\|?[\s:\-]*\|", s))


# 句首礼貌/范围修饰语：属于问法包装而非主题本身（剥掉后剩余部分仍须完整匹配主题）。
_QUESTION_LEAD_RE = re.compile(
    r"^(?:请问|请问一下|麻烦问一下|麻烦|帮我查一下|帮我|帮忙|我想知道|想问一下|想问下|"
    r"想知道|查一下|找一下|有什么|有哪些|关于|有关|公司)+"
)
# 句首疑问框架：情态、否定、范围词在句首时是问法包装，不是主题名词。裸「能 / 要 / 会」
# 只在后接动作或疑问成分时剥离，避免伤到「能源标准」「要求」「会计」这类以该字开头的名词。
_QUESTION_FRAME_LEAD_RE = re.compile(
    r"^(?:没有|没|不是|难道|到底|究竟|可以|可不可以|能不能|能够|是否|能否|可否|需要|应该|应当|"
    r"能(?:休|请|报|报销|用|申请|办理|享受|领取|拿|达到|超过|提|提交|审批|审|算|计算|发)|"
    r"要(?:提前|休|请|报|报销|申请|办理|提交|审批|多|几|多少|多久|多长时间)|"
    r"会(?:休|过期|作废|清零|失效|影响|扣|算|有|被|需要|要求))"
)
# 强疑问标记（疑问词、正反疑问框架与句末语气词）：在一个中文子句里，主题名词短语通常
# 位于第一个强疑问标记之前（如「年假是不是 5 天」的「年假」、「一线城市住宿上限是多少」的
# 「一线城市住宿上限」）。按标记位置截取，疑问词后面的数值、「吗」「规定」等都不再进入主题。
_STRONG_QUESTION_RE = re.compile(
    r"是不是|有没有|有没|可不可以|能不能|是否|能否|可否|"
    r"怎么样|什么样|怎么|怎样|如何|什么|多少|多久|多长时间|"
    r"几(?:天|号|次|件|个|折|点|年|月|周|小时|分钟|元|块|项|条|人|位|名|张|页|套|台|本|份)|"
    r"哪些|哪个|哪里|哪儿|为什么|为啥|为何|吗|呢"
)
# 弱谓语助动词（有 / 是 / 为 / 会 / 能）：后接数字、空格、「不 / 的 / 几 / 吗 / 呢」或子句末尾时，
# 是引出数值或判断的疑问谓语（如「差旅住宿标准有 600 元吗」的「有」），从这里截断主题。
_WEAK_PREDICATE_RE = re.compile(r"[有是为会能](?=\s|\d|不|的|吗|呢|几|$)")
# 句中疑问框架（主题之后的问法成分）：截断在「可以休 / 能报销 / 有规定 / 没有 / 最多 /
# 通常」等之前，不把它们当成主题名词必须逐字命中的一部分。
_QUESTION_FRAME_RE = re.compile(
    r"可不可以|可以|能不能|能够|能否|可否|是否|需要|应该|应当|"
    r"允许(?:休|请|报|报销|用|申请|办理|享受|领取|提交|审批|达到|超过)|"
    r"必须(?:休|请|报|报销|用|申请|办理|享受|领取|提交|审批|达到|超过)|"
    r"能(?:休|请|报|报销|用|申请|办理|享受|领取|拿|达到|超过|提|提交|审批|审|算|计算|发)|"
    r"可(?:休|请|报|报销|用|申请|办理|享受|领取|拿|达到|超过|提|提交|审批|审|算|计算|发)|"
    r"要(?:提前|休|请|报|报销|申请|办理|提交|审批|多|几|多少|多久|多长时间)|"
    r"会(?:休|过期|作废|清零|失效|影响|扣|算|有|被|需要|要求)|"
    r"没有|"
    r"有(?=规定|要求|限制|条件|流程|制度|政策|办法|说明|相关|什么|哪些|多少)|"
    r"最多|最少|至少|至多|大约|大概|一般|通常|最长|最短|最高|最低"
)
# 纯数字（含数字+量词）token 是被询问的数值或条件参数，不是主题名词本身。
_NUMBER_VALUE_RE = re.compile(r"^\d+(?:\.\d+)?(?:元|块|天|号|年|月|日|小时|分钟|次|件|个|折|%|％)?$")
# 「怎么报销差旅费」这类疑问词在句首的问句：疑问词后紧接常见动作动词且后面还有宾语时，
# 跳过领起动作动词，取后面的名词宾语作为主题。
_LEADING_VERB_RE = re.compile(
    r"^(?:规定|办理|报销|申请|申领|领取|开具|提交|查询|计算|预约|退款|退货|付款|缴费|休)(.+)$"
)
_EN_FILLERS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "will", "have", "has", "not", "can", "could", "would", "is", "it", "to",
    "of", "in", "on", "what", "how", "much", "many", "does", "do", "why", "when",
})
_SUBQUESTION_SPLIT_RE = re.compile(r"[?？;；,，。!！、\n]+")
_CLAUSE_TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_\-]*|[\u4e00-\u9fff]+")
_CN_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")
# 「护照类型」与「护照」是两个不同主题：紧接类别扩展词时不算命中该短语段本身。
_CATEGORY_HEADS = ("类型", "种类", "分类", "类别", "品种", "型号", "款式")
# 同一主题的制度/属性说法常互换（如用户问「住宿标准」、文档写「住宿上限」）：
# 只允许「核心词 + 同组属性词」的完整连续词组互换，绝不退化成裸核心词去撞无关句。
_ATTR_DIM_WORDS = (
    "管理办法", "管理规定", "管理制度", "实施细则",
    "标准", "上限", "限额", "额度", "规定", "办法", "制度",
    "流程", "要求", "条件", "手续", "说明",
)
_QUANTITY_ASK_RE = re.compile(r"多少|几|多久|限额|上限|标准|比例|折扣|费用|金额|天数")


def _strip_polite_lead(s: str) -> str:
    prev = None
    while s and s != prev:
        prev = s
        s = _QUESTION_LEAD_RE.sub("", s)
        s = _QUESTION_FRAME_LEAD_RE.sub("", s)
        s = re.sub(r"[吗呢嘛吧啊呀的]+$", "", s)
    return s


def _topic_np_from_run(run: str) -> str:
    """从一个中文连续片段中提取主题名词短语（截断在第一个疑问标记/弱谓语之前）。"""
    yes_no = bool(re.search(r"[吗呢]$", (run or "").strip()))
    s = _strip_polite_lead((run or "").strip())
    cut = len(s)
    m = _STRONG_QUESTION_RE.search(s)
    if m:
        cut = min(cut, m.start())
    m2 = _WEAK_PREDICATE_RE.search(s)
    if m2:
        cut = min(cut, m2.start())
    for m3 in _QUESTION_FRAME_RE.finditer(s):
        if m3.start() >= 2:
            cut = min(cut, m3.start())
            break
    head = re.sub(r"[是为有会能]+$", "", s[:cut])
    head = _strip_polite_lead(head)
    if yes_no:
        head = re.sub(r"^(?:没有|没|不是|有|是)+", "", head)
        head = _strip_polite_lead(head)
    # 「公司的年假」之类带「的」定语：取右侧中心语（长度 ≥2 时），保留完整名词边界。
    if "的" in head:
        tail = _strip_polite_lead(head.split("的")[-1])
        if len(tail) >= 2:
            head = tail
    return head


def _after_leading_question(s_lead: str, match_end: int) -> str:
    """疑问词在句首时，提取疑问词后的名词性宾语作为主题。"""
    rest = s_lead[match_end:]
    rest = re.split(r"[吗呢的]", rest)[0]
    rest = re.sub(r"^(?:没有|没|是|有|来|说)+", "", rest)
    rest = _strip_polite_lead(rest)
    m_verb = _LEADING_VERB_RE.match(rest)
    if m_verb and len(m_verb.group(1)) >= 2:
        return m_verb.group(1)
    return rest


def _question_clauses(text: str) -> list[list[str]]:
    """按问号/标点拆子句，每个子句提取一个完整的主题名词短语（或一个英文主题词）。

    每个子句取一个完整的主题段参与匹配，而不是把子句拆成多个碎片再 AND：
    - 既不会把「吗 / 有 / 是不是 / 数值」等疑问成分留在主题里造成误拒；
    - 也不会把「财务报销标准」「工作下住宿上限」切碎成二元组或跨边界拼接；
    - 多个子句（如「住宿标准是多少？加班餐补标准是多少？」）各自带自己的主题段，
      由 `relevant_evidence_for_question` 按子句粒度筛选各自相关的证据。
    """
    clauses: list[list[str]] = []
    for raw in _SUBQUESTION_SPLIT_RE.split(text or ""):
        raw = raw.strip()
        if not raw:
            continue
        for tok in _CLAUSE_TOKEN_RE.findall(raw):
            if tok[0].isascii():
                if _NUMBER_VALUE_RE.match(tok):
                    continue
                tl = tok.lower()
                if len(tl) >= 2 and tl not in _EN_FILLERS:
                    clauses.append([tl])
                    break
                continue
            s_lead = _strip_polite_lead(tok)
            m_q = _STRONG_QUESTION_RE.match(s_lead)
            if m_q and m_q.start() == 0:
                cand = _after_leading_question(s_lead, m_q.end())
                if len(cand) >= 2:
                    clauses.append([cand])
                    break
                continue
            cand = _topic_np_from_run(tok)
            if len(cand) >= 2:
                clauses.append([cand])
                break
    return clauses


def _substantive_terms(text: str) -> list[str]:
    """去掉句首/句尾疑问包装与句中泛词、且不跨边界拼接后的实质短语段。"""
    out: list[str] = []
    for segs in _question_clauses(text):
        for seg in segs:
            if seg not in out:
                out.append(seg)
    return out


def _whole_phrase_in(phrase: str, hay: str) -> bool:
    """`phrase` 在证据某段连续中文里完整连续出现，且后面不紧跟类别扩展词。"""
    for run in _CN_RUN_RE.findall(hay):
        start = 0
        while True:
            idx = run.find(phrase, start)
            if idx < 0:
                break
            after = run[idx + len(phrase):]
            if not after or not after.startswith(_CATEGORY_HEADS):
                return True
            start = idx + 1
    return False


def _segment_hit(seg: str, hay: str) -> bool:
    """单个实质短语段是否在证据中被同一主题的完整表述覆盖（零跳字、不做段内部分覆盖）。

    1. 英文段：整词匹配；
    2. 中文段优先要求短语段自身完整连续出现且不紧跟「类型 / 种类」等类别词；
    3. 若短语段以制度/属性词结尾（如 `住宿标准`、`一线城市住宿标准`），允许同一核心词
       后接同组另一属性词（如 `住宿上限`）的完整连续词组命中——核心词 + 属性词的边界
       仍完整保留，既容得下「问标准、文档写上限」的自然表述，也不会退化成裸二字词乱撞。
    """
    if seg.isascii():
        return re.search(
            r"(?<![a-z0-9_])" + re.escape(seg) + r"(?![a-z0-9_])", hay) is not None
    if _whole_phrase_in(seg, hay):
        return True
    for dim in _ATTR_DIM_WORDS:
        if seg.endswith(dim) and len(seg) > len(dim):
            core = seg[: len(seg) - len(dim)]
            for alt in _ATTR_DIM_WORDS:
                if alt != dim and _whole_phrase_in(core + alt, hay):
                    return True
            break
    return False


def _evidence_haystack(ev: retrieval.Evidence) -> str:
    return " ".join(filter(None, (
        ev.heading or "", ev.page_title or "", ev.doc_name or "", ev.text or "",
    ))).lower()


def relevant_evidence_for_question(question: str,
                                   evidence: list[retrieval.Evidence]) -> list[retrieval.Evidence]:
    """按用户原始问题筛选有实质相关性的证据（不依赖补充检索改写词的覆盖率）。

    判据：原始问题每个子句的主题名词短语（`_question_clauses` 已剥离疑问框架与数值参数）
    有一个在证据标题或正文中按同一主题完整表述命中即可：整段连续匹配优先，同核心词的
    制度/属性词组可互换（如「住宿标准」匹配「住宿上限」），但不撞「类型」等类别扩展词，
    也不允许段内跳字拼接。没有任何子句主题命中时返回空，由上层走统一结构化拒答。
    """
    clauses = _question_clauses(question)
    if not clauses or not evidence:
        return []
    out: list[retrieval.Evidence] = []
    for ev in evidence:
        hay = _evidence_haystack(ev)
        if any(all(_segment_hit(seg, hay) for seg in segs) for segs in clauses):
            out.append(ev)
    return out


def _extractive_answer(question: str, evidence: list[retrieval.Evidence],
                       reason: str = "") -> str:
    """离线降级：从证据中抽取最相关句子拼装，不做生成。

    `reason` 是「模型配了但这次调用失败」的原因（如供应商 429 限流）；
    必须写进正文开头，否则用户会把「被限流降级」误认为「模型没配好」。
    """
    if not evidence:
        return REFUSAL_LEAD
    terms = _substantive_terms(question) or retrieval.query_terms(question)
    want_quantity = bool(_QUANTITY_ASK_RE.search(question or ""))
    if reason:
        header = (f"（离线演示模式：生成模型调用失败 —— {reason}；"
                  "以下内容由检索片段抽取整理）")
    else:
        header = "（离线演示模式：以下内容由检索片段抽取整理，未调用生成模型）"
    parts = [header, ""]
    for idx, ev in enumerate(evidence[:4], start=1):
        sentences = re.split(r"(?<=[。！？；\n])", ev.text)
        scored = []
        for order, s in enumerate(sentences):
            s = s.strip()
            if len(s) < 10:
                continue
            hit = sum(1 for t in terms if t in s)
            if hit:
                bonus = 2 if (want_quantity and re.search(r"\d", s)) else 0
                scored.append((hit + bonus, -order, s))
        scored.sort(key=lambda x: (-x[0], -x[1]))
        readable = [(score, s) for score, _o, s in scored if not _looks_like_table_row(s)]
        if readable:
            body = readable[0][1]
        elif scored:
            # 整段都是表格：把竖线压成空格，至少读得懂，不丢内容
            body = re.sub(r"\s*\|\s*", " · ", ev.text.strip())[:220]
        else:
            body = ev.text.strip()[:200]
        parts.append(f"- {body} [{idx}]")
    parts.append("")
    parts.append("以上内容来自检索到的资料片段，可在右侧来源面板核对原文。")
    return "\n".join(parts)


def _citation_check(answer: str, evidence: list[retrieval.Evidence]) -> dict:
    cited = {int(m) for m in re.findall(r"\[(\d{1,2})\]", answer)}
    valid = {i for i in cited if 1 <= i <= len(evidence)}
    return {
        "cited": sorted(valid),
        "invalid": sorted(cited - valid),
        "citation_ok": bool(valid) or not evidence,
    }


# ------------------------------------------------------------------ 主流程
def answer(db: Session, question: str, kbs: list[models.KnowledgeBase], *,
           top_k: int | None = None,
           cfg_override: models.ModelConfig | None = None) -> dict:
    """生成回答并返回完整成本快照（非流式入口）。

    实际执行的是 `qa_pipeline.iter_run()` 的完整检索链路：意图分析 → 查询路由
    → 多查询检索 → 覆盖度评估 → 缺失查询重写（最多 2 次）→ 回答生成。这里
    消费掉链路事件，只返回最终结果，保持旧接口形状不变，Agent 运行器与既有
    调用方不需要改动。

    `cfg_override` 只给「个人 Agent」用：用户在 Agent 会话里选了一条模型，
    这一轮回答就用它，而不是全局默认模型。检索与证据链不变。

    成本口径：一次问答的成本 = 分析节点 + 查询向量化 + 回答生成，全部累加到
    同一个 CallStats 上；返回的 usage 里 chat_calls / embed_calls 分列。

    拒答时额外返回（只加字段不删）：
      suggestions     [{kb_name, kind, title, question?}]，语义见 SuggestionBlock；
      refusal_reason  判定为拒答的可读原因，便于排查「为什么这次判成证据不足」。
    """
    from . import qa_pipeline

    return qa_pipeline.run(db, question, kbs, top_k=top_k,
                           cfg_override=cfg_override)
