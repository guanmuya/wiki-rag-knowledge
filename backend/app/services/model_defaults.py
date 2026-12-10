"""模型默认标记的统一维护，避免各调用方各自清默认留下多个 is_default。"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models


def clear_default(db: Session, purpose: str, keep_id: int | None = None) -> None:
    """清除指定用途的全部默认标记，可选保留一行。"""
    rows = db.execute(
        select(models.ModelConfig).where(
            models.ModelConfig.purpose == purpose,
            models.ModelConfig.is_default.is_(True),
        )
    ).scalars().all()
    for row in rows:
        if keep_id is not None and row.id == keep_id:
            continue
        row.is_default = False
        db.add(row)
