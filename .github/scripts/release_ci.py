"""Require a passing master push CI run for the exact release commit."""

import json
import re
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from release_checks import ReleaseError


WORKFLOW = ".github/workflows/ci.yml"
JOB = "后端测试 + 前端类型检查、构建与自动化测试"
REQUIRED_STEPS = {
    "检出代码",
    "检查 1/5｜全量后端测试",
    "检查 2/5｜前后端契约一致性",
    "检查 3/5｜前端类型检查",
    "检查 4/5｜前端 Web 构建",
    "检查 5/5｜前端自动化测试",
    "测试发布校验逻辑",
    "测试安装包冒烟检查逻辑",
}


def _public_api(path):
    # The desktop update repository is public. Read public Actions metadata
    # without giving the release job another token scope.
    request = Request("https://api.github.com" + path, headers={
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wiki-rag-release-ci",
    })
    try:
        with urlopen(request, timeout=15) as response:
            payload = json.load(response)
    except (URLError, TimeoutError, ValueError) as exc:
        raise ReleaseError(f"Could not read public master CI evidence: {exc}") from exc
    if not isinstance(payload, dict):
        raise ReleaseError("Invalid master CI evidence response")
    return payload


def _positive_int(value):
    return type(value) is int and value > 0


def _repo_name(value):
    return value.get("full_name") if isinstance(value, dict) else None


def require_master_ci(repo, sha, api=_public_api):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ReleaseError("Invalid repository or commit for master CI lookup")
    base = f"/repos/{repo}/actions"
    query = urlencode({"branch": "master", "event": "push", "head_sha": sha, "per_page": 1})
    runs = api(f"{base}/workflows/ci.yml/runs?{query}").get("workflow_runs")
    if not isinstance(runs, list) or len(runs) != 1 or not isinstance(runs[0], dict):
        raise ReleaseError(f"No master push CI evidence for {sha}; wait for CI or rerun it")
    run = runs[0]
    if not (run.get("head_sha") == sha and run.get("head_branch") == "master"
            and run.get("event") == "push" and run.get("path") == WORKFLOW
            and _repo_name(run.get("repository")) == repo and _repo_name(run.get("head_repository")) == repo
            and run.get("status") == "completed" and run.get("conclusion") == "success"
            and _positive_int(run.get("id")) and _positive_int(run.get("run_attempt"))):
        raise ReleaseError(f"Latest master push CI run did not pass for {sha}")

    run_id, attempt = run["id"], run["run_attempt"]
    # A successful rerun can contain only previously failed jobs. This endpoint
    # lists all jobs for the run including successful jobs reused by this attempt.
    # Check the most recent instance of the test job, not a prior success.
    payload = api(f"{base}/runs/{run_id}/jobs?filter=all&per_page=100")
    jobs, total = payload.get("jobs"), payload.get("total_count")
    if (not isinstance(jobs, list) or not _positive_int(total) or total != len(jobs)
            or any(not isinstance(job, dict) for job in jobs)):
        raise ReleaseError("Could not check all master CI jobs")
    matches = [job for job in jobs if job.get("name") == JOB]
    if not matches or any(not _positive_int(job.get("run_attempt")) for job in matches):
        raise ReleaseError("Master CI test job evidence is missing or invalid")
    newest_attempt = max(job["run_attempt"] for job in matches)
    newest = [job for job in matches if job["run_attempt"] == newest_attempt]
    if len(newest) != 1 or newest_attempt > attempt:
        raise ReleaseError("Master CI test job evidence is ambiguous; try again after CI completes")
    job = newest[0]
    if not (job.get("run_id") == run_id and job.get("head_sha") == sha
            and job.get("status") == "completed" and job.get("conclusion") == "success"):
        raise ReleaseError("The master CI test job did not pass for the release commit")
    steps = job.get("steps")
    if not isinstance(steps, list) or any(not isinstance(step, dict) for step in steps):
        raise ReleaseError("Master CI test step evidence is missing or invalid")
    for name in sorted(REQUIRED_STEPS):
        checks = [step for step in steps if step.get("name") == name]
        if len(checks) != 1 or checks[0].get("status") != "completed" or checks[0].get("conclusion") != "success":
            raise ReleaseError(f"Master CI did not pass required step: {name}")
    return run_id
