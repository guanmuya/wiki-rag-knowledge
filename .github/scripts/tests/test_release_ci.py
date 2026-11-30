import copy
import sys
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from release_checks import ReleaseError
from release_ci import JOB, REQUIRED_STEPS, WORKFLOW, require_master_ci


REPO = "guanmuya/wiki-rag-knowledge"
SHA = "a" * 40
RUN_ID = 42


class MasterCITests(unittest.TestCase):
    def setUp(self):
        self.run = dict(id=RUN_ID, run_attempt=1, head_sha=SHA, head_branch="master", event="push",
                        path=WORKFLOW, repository={"full_name": REPO}, head_repository={"full_name": REPO},
                        status="completed", conclusion="success")
        self.job = dict(name=JOB, run_id=RUN_ID, run_attempt=1, head_sha=SHA,
                        status="completed", conclusion="success", steps=[
                            dict(name=name, status="completed", conclusion="success")
                            for name in sorted(REQUIRED_STEPS)])
        self.runs = [self.run]
        self.jobs = [self.job]

    def api(self, path):
        parsed = urlsplit(path)
        if parsed.path == f"/repos/{REPO}/actions/workflows/ci.yml/runs":
            self.assertEqual(parse_qs(parsed.query), {"branch": ["master"], "event": ["push"],
                                                     "head_sha": [SHA], "per_page": ["1"]})
            return {"workflow_runs": self.runs}
        self.assertEqual(parsed.path, f"/repos/{REPO}/actions/runs/{RUN_ID}/jobs")
        self.assertEqual(parse_qs(parsed.query), {"filter": ["all"], "per_page": ["100"]})
        return {"jobs": self.jobs, "total_count": len(self.jobs)}

    def test_passes_for_exact_commit_and_test_steps(self):
        self.assertEqual(require_master_ci(REPO, SHA, self.api), RUN_ID)

    def test_no_run_blocks_release(self):
        self.runs.clear()
        with self.assertRaisesRegex(ReleaseError, "No master push CI evidence"):
            require_master_ci(REPO, SHA, self.api)

    def test_wrong_commit_workflow_event_branch_repo_or_non_success_blocks_release(self):
        for field, value in [("head_sha", "b" * 40), ("path", ".github/workflows/other.yml"),
                             ("event", "pull_request"), ("head_branch", "release/example"),
                             ("head_repository", {"full_name": "other/wiki-rag-knowledge"}),
                             ("status", "in_progress"), ("conclusion", "failure"), ("conclusion", "skipped")]:
            with self.subTest(field=field, value=value):
                self.runs = [{**self.run, field: value}]
                with self.assertRaisesRegex(ReleaseError, "did not pass"):
                    require_master_ci(REPO, SHA, self.api)

    def test_skipped_required_step_blocks_even_in_successful_job(self):
        self.job["steps"][0]["conclusion"] = "skipped"
        with self.assertRaisesRegex(ReleaseError, "did not pass required step"):
            require_master_ci(REPO, SHA, self.api)

    def test_job_for_different_commit_blocks_release(self):
        self.job["head_sha"] = "b" * 40
        with self.assertRaisesRegex(ReleaseError, "test job did not pass"):
            require_master_ci(REPO, SHA, self.api)

    def test_rerun_can_reuse_jobs_but_old_success_cannot_mask_new_failure(self):
        self.run["run_attempt"] = 2
        self.assertEqual(require_master_ci(REPO, SHA, self.api), RUN_ID)
        self.jobs.append({**copy.deepcopy(self.job), "run_attempt": 2, "conclusion": "failure"})
        with self.assertRaisesRegex(ReleaseError, "test job did not pass"):
            require_master_ci(REPO, SHA, self.api)

    def test_missing_or_duplicate_required_step_blocks_release(self):
        step = self.job["steps"].pop()
        with self.assertRaisesRegex(ReleaseError, "did not pass required step"):
            require_master_ci(REPO, SHA, self.api)
        self.job["steps"].extend([step, step])
        with self.assertRaisesRegex(ReleaseError, "did not pass required step"):
            require_master_ci(REPO, SHA, self.api)
