"""应用入口：初始化数据库、引导管理员、启动 Worker。"""
from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select

from . import config, models, security
from .db import SessionLocal, init_db
# 线程池补丁必须在 routers 之前打：FastAPI 注册同步端点时会把
# `run_in_threadpool` 抓成 functools.partial，晚一步就只改了名字、抓走的还是
# anyio 那个「懒建线程」的版本。见 services/threadpool.py 的事故说明。
from .services import threadpool

threadpool.install()

from .routers import (  # noqa: E402
    agent as agent_router, auth, chat, diagnostics, kbs, settings, setup, usage, wiki,
)
from .services import model_catalog, warmup, watchdog, worker  # noqa: E402
from .services.agent import runtime as agent_runtime  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
# HTTPX 的 INFO 请求日志包含完整供应商 URL；桌面端日志对登录用户可见。
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("wrk")

APP_NAME = "企业知识库文档整理与问答系统"
VERSION = "1.0.29"


def bootstrap_admin() -> None:
    """首次部署时准备管理员。

    行为分两种，取决于是否显式配置了初始密码：

    1. 配置了 `WRK_ADMIN_PASSWORD`（开发/测试/自动化部署）：直接建号。
       这样脚本、CI、seed 流程可以无人值守跑起来。

    2. 没配置（真实用户首次安装）：**不建号**，等用户在前端引导页自己设。
       早期版本在这里随机生成密码并打印到日志，结果用户关掉弹窗就永久登录不了——
       桌面应用没有运维人员，这个设计是错的。

    已有管理员时永远直接返回，不会覆盖。
    """
    with SessionLocal() as db:
        exists = db.execute(
            select(func.count(models.User.id)).where(models.User.role == models.Role.admin.value)
        ).scalar() or 0
        if exists:
            return
        if not config.BOOTSTRAP_ADMIN_PASSWORD:
            log.info("尚未初始化管理员，等待用户通过引导页完成初始化")
            return
        admin = models.User(
            username=config.BOOTSTRAP_ADMIN_USERNAME,
            display_name="系统管理员",
            password_hash=security.hash_password(config.BOOTSTRAP_ADMIN_PASSWORD),
            role=models.Role.admin.value,
            status=models.UserStatus.active.value,
            must_change_password=True,
        )
        db.add(admin)
        db.commit()
        banner = (
            "\n" + "=" * 62 +
            f"\n首次部署：已创建管理员账号\n  用户名：{admin.username}"
            "\n  密码来自 WRK_ADMIN_PASSWORD 环境变量"
            "\n  首次登录后必须修改密码\n" + "=" * 62
        )
        log.warning(banner)
        print(banner, flush=True)


def needs_setup() -> bool:
    """是否需要走首次初始化引导。空库（无任何管理员）时为真。"""
    with SessionLocal() as db:
        admins = db.execute(
            select(func.count(models.User.id)).where(models.User.role == models.Role.admin.value)
        ).scalar() or 0
        return admins == 0


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 常驻线程池要在开始服务之前建好：之后所有同步端点/同步依赖都跑在
    # 这批线程上，事件循环再也不会在请求路径上 `Thread.start()`
    # （那正是「有任务在处理时整个软件卡住」的直接原因）。
    threadpool.start()
    init_db()
    # 看门狗要在任何业务写入之前起来：bootstrap_admin / 任务回收 / worker
    # 都可能撞上写锁，起来晚了这些阶段就仍然没有现场可查。
    watchdog.start()
    try:
        bootstrap_admin()
        # 上个进程里没写完的回答不可能再完成了：先收尾成 failed，再开始服务。
        # 否则用户打开应用会看到一条永远「正在生成」的消息。
        recovered_answers = chat.recover_pending_messages()
        if recovered_answers:
            log.info("已把 %d 条未完成的回答标记为失败（上次退出时仍在生成）", recovered_answers)
        # 个人 Agent 的 pending 消息同理：进程没了就不可能再跑完。
        recovered_agent = agent_runtime.recover_pending()
        if recovered_agent:
            log.info("已把 %d 条未完成的 Agent 执行标记为失败", recovered_agent)
        # 先回收上次被强杀留下的「处理中」任务，再启动 worker：
        # 否则这些任务永远不会被领取，用户看到文档一直卡在「处理中」。
        recovered = worker.recover_interrupted()
        if recovered:
            log.info("已恢复 %d 个上次未完成的任务", recovered)
        # 再校正「任务已成功、知识库仍停在索引中」的陈旧状态：旧版本在换模型
        # / 重建成功后没有刷新知识库，升级后必须自动恢复，不能等用户再点一次。
        stale_kbs = worker.reconcile_kb_statuses()
        if stale_kbs:
            log.info("已校正 %d 个知识库的陈旧状态", stale_kbs)
        # 预热重模块：daemon 线程，不阻塞启动、不碰数据库。
        # 目的是让用户第一次上传文档时不必现场加载原生 DLL
        # （打包版首次加载要拿 Windows loader lock，杀软扫描时能到几十秒）。
        warmup.start()
        worker.start()
        model_catalog.start()
        log.info("%s v%s 启动完成", APP_NAME, VERSION)
        yield
    finally:
        model_catalog.stop()
        worker.stop()
        watchdog.stop()


app = FastAPI(title=APP_NAME, version=VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api")
app.include_router(setup.router, prefix="/api")
app.include_router(kbs.router, prefix="/api")
app.include_router(wiki.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(usage.router, prefix="/api")
app.include_router(settings.router, prefix="/api")
# 个人 Agent（可更换核心）：v1 仅管理员可用，见 routers/agent.py 顶部说明。
if config.AGENT_ENABLED:
    app.include_router(agent_router.router, prefix="/api")
# 诊断接口（admin）：卡住时用来取证，见 routers/diagnostics.py
app.include_router(diagnostics.router, prefix="/api")


@app.get("/api/meta")
def meta():
    with SessionLocal() as db:
        admins = db.execute(
            select(func.count(models.User.id)).where(models.User.role == models.Role.admin.value)
        ).scalar() or 0
        initialized = admins > 0
        has_llm = db.execute(
            select(models.ModelConfig.id).where(
                models.ModelConfig.purpose == models.ModelPurpose.llm.value,
                models.ModelConfig.enabled.is_(True)).limit(1)
        ).first()
        has_embed = db.execute(
            select(models.ModelConfig.id).where(
                models.ModelConfig.purpose == models.ModelPurpose.embedding.value,
                models.ModelConfig.enabled.is_(True)).limit(1)
        ).first()
        org = db.get(models.AppSetting, "org_name")
    return {
        "app_name": APP_NAME, "version": VERSION, "initialized": initialized,
        # 前端据此决定是否跳首次初始化引导页
        "needs_setup": not initialized,
        "org_name": org.value if org else "",
        "offline_models": not (has_llm and has_embed),
        "capabilities": {
            "llm_configured": bool(has_llm),
            "embedding_configured": bool(has_embed),
            "worker_enabled": config.WORKER_ENABLED,
            "agent_enabled": config.AGENT_ENABLED,
        },
    }


@app.get("/api/health")
def health():
    return {"ok": True, "version": VERSION}
