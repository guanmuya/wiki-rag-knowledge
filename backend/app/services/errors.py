"""面向用户的失败原因文案：去掉异常类名前缀、历史遗留串归一化。

只依赖标准库，供 ingest / worker / taskflow / serializers / 路由共同调用，
不反向 import 业务模块，避免循环依赖。完整异常类名与堆栈只写服务端日志。
"""
from __future__ import annotations

import re

SHORT_DOCUMENT_MESSAGE = "文档内容过短，无法生成有效分块"
GENERIC_ERROR_MESSAGE = "处理失败，请重试"
LEGACY_EMPTY_TEXT = "解析后没有可索引的文本"

# Python 内置或常见自定义异常类名前缀，如 `RuntimeError: ...`、`ParseError: ...`
_CLASS_PREFIX_RE = re.compile(
    r"(?:(?<=^)|(?<=[：:])\s*|(?<=[（(\s]))(?:[A-Za-z_][A-Za-z0-9_]*\.)*"
    r"[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\s*:\s*"
)


class ShortDocumentError(RuntimeError):
    """解析后没有可索引的有效分块（文档内容过短 / 空白文档）。"""


def _strip_class_prefix(text: str) -> str:
    prev = None
    cur = text.strip()
    while cur and cur != prev:
        prev = cur
        cur = re.sub(
            r"^(?:[A-Za-z_][A-Za-z0-9_]*\.)*[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\s*:\s*",
            "", cur).strip()
    return cur


def format_exception(exc: BaseException | str) -> str:
    """把异常对象格式化为面向用户的可读原因（不带异常类名、不含 traceback）。"""
    raw = str(exc or "").strip()
    if isinstance(exc, ShortDocumentError) or LEGACY_EMPTY_TEXT in raw:
        return SHORT_DOCUMENT_MESSAGE
    cleaned = _strip_class_prefix(raw)
    cleaned = " ".join(cleaned.split())
    if not cleaned or cleaned in (":", "-"):
        return GENERIC_ERROR_MESSAGE
    return cleaned


def normalize_public_error(text) -> str:
    """把数据库里已存的历史错误串归一化为用户可见文案（保留外层说明结构）。

    例如：
    - `RuntimeError: 解析后没有可索引的文本` → `文档内容过短，无法生成有效分块`
    - `部分文档处理失败，仍有 12 个索引单元可用；最近错误：RuntimeError: 解析后没有可索引的文本`
      → `部分文档处理失败，仍有 12 个索引单元可用；最近错误：文档内容过短，无法生成有效分块`
    """
    if not text or not isinstance(text, str):
        return ""
    out = text.replace(f"RuntimeError: {LEGACY_EMPTY_TEXT}", SHORT_DOCUMENT_MESSAGE)
    out = out.replace(LEGACY_EMPTY_TEXT, SHORT_DOCUMENT_MESSAGE)
    out = _CLASS_PREFIX_RE.sub("", out)
    return out.strip()
