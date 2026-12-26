from pathlib import Path
from unittest import TestCase

from modules.demo.access import _repository_root


class DemoRepositoryPathTest(TestCase):
    def test_checkout_excludes_the_whole_repository(self):
        self.assertEqual(
            _repository_root(Path("/workspace/shuzi/backend/modules/demo/access.py")),
            Path("/workspace/shuzi"),
        )

    def test_container_excludes_app_without_excluding_private_storage(self):
        root = _repository_root(Path("/app/modules/demo/access.py"))
        self.assertEqual(root, Path("/app"))
        self.assertFalse(Path("/var/lib/shuzi-demo/credentials.json").is_relative_to(root))
