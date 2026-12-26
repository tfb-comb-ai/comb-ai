


import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts import build_agent_skills as build


class BuildAgentSkillsTest(unittest.TestCase):
    def test_one_zip_per_skill_with_the_folder_at_root(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            built = build.build(Path(tmp))
            again = build.build(Path(tmp) / "again")
            self.assertEqual(
                sorted(p.stem for p in built),
                [
                    "shuzi-analyze",
                    "shuzi-edit-model",
                    "shuzi-edit-report",
                    "shuzi-explore-model",
                    "shuzi-find-report",
                    "shuzi-run-query",
                    "shuzi-start",
                ],
            )
            for path in built:
                with zipfile.ZipFile(path) as archive:
                    names = archive.namelist()
                self.assertIn(f"{path.stem}/SKILL.md", names)
                self.assertTrue(all(n.startswith(f"{path.stem}/") for n in names))
            for a, b in zip(built, again):
                self.assertEqual(
                    a.read_bytes(), b.read_bytes(), "同样的内容打出来要逐字节相同"
                )

    def test_name_must_match_the_folder(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            skill = Path(tmp) / "good-name"
            skill.mkdir()
            (skill / "SKILL.md").write_text(
                "---\nname: other\ndescription: x\n---\n正文"
            )
            with self.assertRaises(SystemExit):
                build.build(Path(tmp) / "out", root=Path(tmp))


if __name__ == "__main__":
    unittest.main()
