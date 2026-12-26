from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from modules.repository import engine
from modules.repository.store import open_store
from modules.repository.textmerge import merge_text


def _merge(base: str, ours: str, theirs: str) -> tuple[str, bool]:
    return merge_text(base, ours, theirs, ours_label="change", theirs_label="main")


def test_disjoint_edits_merge_cleanly() -> None:
    base = "a\nb\nc\nd\ne\n"
    text, conflict = _merge(base, "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n")
    assert (text, conflict) == ("A\nb\nc\nd\nE\n", False)


def test_identical_edits_are_not_a_conflict() -> None:
    text, conflict = _merge("a\nb\n", "a\nB\n", "a\nB\n")
    assert (text, conflict) == ("a\nB\n", False)


def test_overlapping_edits_get_conflict_markers() -> None:
    text, conflict = _merge("a\nb\nc\n", "a\nX\nc\n", "a\nY\nc\n")
    assert conflict
    assert text == "a\n<<<<<<< change\nX\n=======\nY\n>>>>>>> main\nc\n"


def test_conflict_on_last_line_without_newline_keeps_markers_on_their_own_lines() -> None:
    text, conflict = _merge("a\nb", "a\nX", "a\nY")
    assert conflict
    assert text == "a\n<<<<<<< change\nX\n=======\nY\n>>>>>>> main\n"


def test_one_side_deleting_lines_while_other_edits_elsewhere() -> None:
    text, conflict = _merge("a\nb\nc\nd\n", "a\nc\nd\n", "a\nb\nc\nD\n")
    assert (text, conflict) == ("a\nc\nD\n", False)


@pytest.fixture()
def store(tmp_path: Path):
    return open_store(tmp_path, "t1", "r1")


def _files(store, mapping: dict[str, str]) -> engine.Files:
    return {path: engine.put_blob(store, text.encode()) for path, text in mapping.items()}


def _text(store, files: engine.Files, path: str) -> str:
    return engine.get_blob(store, files[path]).decode()


def test_store_rejects_path_like_segments(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        open_store(tmp_path, "../other", "r1")
    with pytest.raises(ValueError):
        open_store(tmp_path, "t1", "a/b")


def test_tree_round_trip_and_log(store) -> None:
    files = _files(store, {"shuzi.yaml": "format: 1\n", "a/b/c.sql": "select 1\n"})
    tree = engine.write_tree(store, files)
    assert engine.read_tree(store, tree) == files
    c1 = engine.create_commit(store, tree=tree, parents=[], author="u <u>", message="one", when=1)
    files2 = {**files, "a/d.py": engine.put_blob(store, b"print(1)\n")}
    c2 = engine.create_commit(
        store,
        tree=engine.write_tree(store, files2),
        parents=[c1],
        author="u <u>",
        message="two",
        when=2,
    )
    assert [c.message for c in engine.log(store, c2, 10)] == ["two", "one"]
    assert engine.diff(engine.files_at(store, c1), engine.files_at(store, c2)) == [
        ("a/d.py", "added")
    ]
    assert engine.read_tree(store, engine.write_tree(store, {})) == {}


def test_tree_merge_cases(store) -> None:
    base = _files(
        store, {"keep.sql": "1\n", "both.sql": "a\nb\nc\n", "del_mod.sql": "x\n", "gone.sql": "g\n"}
    )
    ours = {
        **base,
        "both.sql": engine.put_blob(store, b"A\nb\nc\n"),
        "added_same.sql": engine.put_blob(store, b"same\n"),
        "added_diff.sql": engine.put_blob(store, b"ours\n"),
    }
    del ours["del_mod.sql"]
    del ours["gone.sql"]
    theirs = {
        **base,
        "both.sql": engine.put_blob(store, b"a\nb\nC\n"),
        "del_mod.sql": engine.put_blob(store, b"changed\n"),
        "added_same.sql": engine.put_blob(store, b"same\n"),
        "added_diff.sql": engine.put_blob(store, b"theirs\n"),
    }
    result = engine.merge(store, base, ours, theirs, ours_label="change", theirs_label="main")
    assert result.conflicts == ["added_diff.sql", "del_mod.sql"]
    assert _text(store, result.files, "both.sql") == "A\nb\nC\n"
    assert _text(store, result.files, "keep.sql") == "1\n"
    assert "gone.sql" not in result.files

    assert _text(store, result.files, "del_mod.sql") == "changed\n"
    assert "<<<<<<< change" in _text(store, result.files, "added_diff.sql")


def test_file_directory_clash_is_a_conflict(store) -> None:
    ours = _files(store, {"a": "file\n"})
    theirs = _files(store, {"a/b.sql": "dir\n"})
    result = engine.merge(store, {}, ours, theirs, ours_label="change", theirs_label="main")
    assert result.conflicts == ["a"]
    assert list(result.files) == ["a/b.sql"]


def _commit(store, parents: list[str], mapping: dict[str, str], when: int) -> str:
    tree = engine.write_tree(store, _files(store, mapping))
    return engine.create_commit(
        store, tree=tree, parents=parents, author="u <u>", message=str(when), when=when
    )


def test_merge_bases_linear_and_criss_cross(store) -> None:
    root = _commit(store, [], {"f": "0\n"}, 1)
    a = _commit(store, [root], {"f": "0\n", "a": "a\n"}, 2)
    b = _commit(store, [root], {"f": "0\n", "b": "b\n"}, 3)
    assert engine.merge_bases(store, a, b) == [root]

    a2 = _commit(store, [a, b], {"f": "0\n", "a": "a\n", "b": "b\n"}, 4)
    b2 = _commit(store, [b, a], {"f": "0\n", "a": "a\n", "b": "b\n"}, 5)
    assert engine.merge_bases(store, a2, b2) == sorted([a, b])
    a3 = _commit(store, [a2], {"f": "A\n", "a": "a\n", "b": "b\n"}, 6)
    b3 = _commit(store, [b2], {"f": "0\n", "a": "a\n", "b": "B\n"}, 7)
    result = engine.merge_commits(store, a3, b3, ours_label="change", theirs_label="main")
    assert result.conflicts == []
    assert {p: _text(store, result.files, p) for p in result.files} == {
        "f": "A\n",
        "a": "a\n",
        "b": "B\n",
    }


@pytest.mark.skipif(shutil.which("git") is None, reason="需要系统 git 做 fsck")
def test_objects_are_valid_git(store, tmp_path: Path) -> None:
    head = _commit(store, [], {"shuzi.yaml": "format: 1\n", "x/y.sql": "select 1\n"}, 1)
    bare = tmp_path / "check.git"
    subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True)

    shutil.copytree(store.root, bare / "objects", dirs_exist_ok=True)
    subprocess.run(
        ["git", "--git-dir", str(bare), "update-ref", "refs/heads/main", head], check=True
    )
    fsck = subprocess.run(
        ["git", "--git-dir", str(bare), "fsck", "--strict", "--no-dangling"],
        capture_output=True,
        text=True,
    )
    assert fsck.returncode == 0, fsck.stderr
    listed = subprocess.run(
        ["git", "--git-dir", str(bare), "ls-tree", "-r", "--name-only", "main"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    assert listed == ["shuzi.yaml", "x/y.sql"]


def test_object_keys_cannot_escape_the_store(store) -> None:

    for bad in ("../../../../etc/passwd", "ab/../../x", "A" * 40):
        assert not store.contains_loose(bad)
        with pytest.raises(KeyError):
            store.get_raw(bad.encode())
