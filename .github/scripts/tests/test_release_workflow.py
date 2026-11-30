import unittest
from pathlib import Path

import yaml


class ReleaseWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = Path(__file__).resolve().parents[2] / "workflows" / "ci.yml"
        cls.jobs = yaml.safe_load(workflow.read_text(encoding="utf-8"))["jobs"]

    def assert_gate(self, job, needs, *clauses):
        self.assertIn(job, self.jobs)
        self.assertEqual(self.jobs[job]["needs"], needs)
        condition = self.jobs[job].get("if", "").removeprefix("${{").removesuffix("}}")
        self.assertEqual(condition.split(), " && ".join(clauses).split())

    def test_package_requires_preflight_success_even_when_tag_ci_is_skipped(self):
        # An explicit status function prevents Actions from adding the default
        # success() check, which skipped package on v1.0.25 despite a green preflight.
        self.assert_gate("package", "release-check", "!cancelled()", "needs.release-check.result == 'success'")

    def test_only_tag_push_with_successful_package_can_publish(self):
        self.assert_gate("publish", "package", "!cancelled()", "needs.package.result == 'success'",
                         "github.event_name == 'push'", "startsWith(github.ref, 'refs/tags/v')")

    def test_tag_run_checks_that_publish_was_not_skipped(self):
        self.assert_gate("verify-release", "publish", "!cancelled()",
                         "github.event_name == 'push'", "startsWith(github.ref, 'refs/tags/v')")
        self.assertEqual(self.jobs["verify-release"]["env"]["PUBLISH_RESULT"], "${{ needs.publish.result }}")
