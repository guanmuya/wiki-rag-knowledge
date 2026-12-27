"""强制改密后的自动重新登录：后端安全不变量回归（R6-5）。

产品决定（规格 §6.1）：保留「改密即撤销旧令牌」；前端改密成功后用登录用户名
与新密码自动调用 `/auth/login` 拿新令牌。这里固定后端配合的契约：
改密成功 → 旧 token 调 `/auth/me` 与业务接口 401 → 新密码登录拿到新 token，
`must_change_password` 为 false，业务接口恢复可用。
"""
from __future__ import annotations

import uuid

INIT_PW = "Init#Passw0rd26"
NEW_PW = "New#Passw0rd2027"


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_change_password_revokes_old_token_and_new_password_can_login(
        app_client, admin_headers):
    username = "emp_chgpw_" + uuid.uuid4().hex[:8]
    created = app_client.post("/api/users", headers=admin_headers, json={
        "username": username, "display_name": "自动重登员工",
        "password": INIT_PW, "role": "employee", "grants": [],
    })
    assert created.status_code == 201, created.text
    assert created.json()["must_change_password"] is True

    login_a = app_client.post("/api/auth/login",
                              json={"username": username, "password": INIT_PW})
    assert login_a.status_code == 200, login_a.text
    body_a = login_a.json()
    assert body_a["user"]["must_change_password"] is True
    token_a = body_a["token"]
    assert app_client.get("/api/auth/me", headers=_auth(token_a)).status_code == 200
    blocked = app_client.get("/api/kbs", headers=_auth(token_a))
    assert blocked.status_code == 403, "待改密账号改密前业务接口应被强制改密挡下"

    changed = app_client.post("/api/auth/change-password", headers=_auth(token_a),
                              json={"old_password": INIT_PW, "new_password": NEW_PW})
    assert changed.status_code == 200, changed.text
    assert changed.json().get("ok") is True

    # 改密即撤销：旧令牌调认证接口与业务接口都 401
    assert app_client.get("/api/auth/me", headers=_auth(token_a)).status_code == 401
    assert app_client.get("/api/kbs", headers=_auth(token_a)).status_code == 401

    # 前端自动重登用的就是「用户名 + 新密码」再登录一次
    login_b = app_client.post("/api/auth/login",
                              json={"username": username, "password": NEW_PW})
    assert login_b.status_code == 200, login_b.text
    body_b = login_b.json()
    assert body_b["user"]["must_change_password"] is False
    token_b = body_b["token"]
    assert token_b and token_b != token_a

    me = app_client.get("/api/auth/me", headers=_auth(token_b))
    assert me.status_code == 200, me.text
    assert me.json()["user"]["must_change_password"] is False
    assert app_client.get("/api/kbs", headers=_auth(token_b)).status_code == 200

    # 改密后初始密码不再能登录
    stale = app_client.post("/api/auth/login",
                            json={"username": username, "password": INIT_PW})
    assert stale.status_code == 401, stale.text
