from __future__ import annotations

import heapq
import stat
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Literal

from dulwich.index import commit_tree
from dulwich.object_store import BaseObjectStore, iter_tree_contents
from dulwich.objects import Blob, Commit, ObjectID, Tree

from modules.repository.textmerge import merge_text

Files = dict[str, str]
ChangeKind = Literal["added", "modified", "deleted"]
FILE_MODE = 0o100644


@dataclass(frozen=True)
class CommitInfo:
    sha: str
    tree: str
    parents: list[str]
    author: str
    message: str
    time: int


@dataclass
class MergeResult:
    files: Files
    conflicts: list[str] = field(default_factory=list)


FileMerger = Callable[[str, str | None, str | None, str | None], tuple[str | None, bool] | None]


def put_blob(store: BaseObjectStore, data: bytes) -> str:
    blob = Blob.from_string(data)
    store.add_object(blob)
    return blob.id.decode()


def get_blob(store: BaseObjectStore, sha: str) -> bytes:
    obj = store[ObjectID(sha.encode())]
    if not isinstance(obj, Blob):
        raise KeyError(sha)
    return obj.data


def write_tree(store: BaseObjectStore, files: Files) -> str:
    entries = [
        (path.encode(), ObjectID(sha.encode()), FILE_MODE) for path, sha in sorted(files.items())
    ]
    if not entries:
        empty = Tree()
        store.add_object(empty)
        return empty.id.decode()
    return commit_tree(store, entries).decode()


def read_tree(store: BaseObjectStore, tree: str) -> Files:
    return {
        entry.path.decode(): entry.sha.decode()
        for entry in iter_tree_contents(store, ObjectID(tree.encode()))
        if entry.path is not None and entry.sha is not None
    }


def read_commit(store: BaseObjectStore, sha: str) -> CommitInfo:
    obj = store[ObjectID(sha.encode())]
    if not isinstance(obj, Commit):
        raise KeyError(sha)
    return CommitInfo(
        sha=sha,
        tree=obj.tree.decode(),
        parents=[p.decode() for p in obj.parents],
        author=obj.author.decode(errors="replace"),
        message=obj.message.decode(errors="replace"),
        time=obj.commit_time,
    )


def files_at(store: BaseObjectStore, commit: str) -> Files:
    return read_tree(store, read_commit(store, commit).tree)


def create_commit(
    store: BaseObjectStore,
    *,
    tree: str,
    parents: list[str],
    author: str,
    message: str,
    when: int | None = None,
) -> str:
    commit = Commit()
    commit.tree = ObjectID(tree.encode())
    commit.parents = [ObjectID(p.encode()) for p in parents]
    commit.author = commit.committer = author.encode()
    commit.author_time = commit.commit_time = int(time.time()) if when is None else when
    commit.author_timezone = commit.commit_timezone = 0
    commit.message = message.encode()
    store.add_object(commit)
    return commit.id.decode()


def log(store: BaseObjectStore, head: str, limit: int) -> list[CommitInfo]:

    out: list[CommitInfo] = []
    seen = {head}
    first = read_commit(store, head)
    queue = [(-first.time, head, first)]
    while queue and len(out) < limit:
        _, _, info = heapq.heappop(queue)
        out.append(info)
        for parent in info.parents:
            if parent not in seen:
                seen.add(parent)
                p = read_commit(store, parent)
                heapq.heappush(queue, (-p.time, parent, p))
    return out


def _ancestors(store: BaseObjectStore, sha: str) -> set[str]:
    seen, stack = {sha}, [sha]
    while stack:
        for parent in read_commit(store, stack.pop()).parents:
            if parent not in seen:
                seen.add(parent)
                stack.append(parent)
    return seen


def ancestors(store: BaseObjectStore, sha: str) -> set[str]:

    return _ancestors(store, sha)


def reachable(store: BaseObjectStore, commits: Iterable[str]) -> set[str]:

    seen: set[str] = set()
    stack = list(commits)
    while stack:
        sha = stack.pop()
        if sha in seen:
            continue
        try:
            obj = store[ObjectID(sha.encode())]
        except KeyError:
            continue
        seen.add(sha)
        if isinstance(obj, Commit):
            stack.append(obj.tree.decode())
            stack.extend(parent.decode() for parent in obj.parents)
        elif isinstance(obj, Tree):
            for entry in obj.iteritems():
                if entry.mode is not None and stat.S_ISDIR(entry.mode):
                    stack.append(entry.sha.decode())
                else:
                    seen.add(entry.sha.decode())
    return seen


def is_ancestor(store: BaseObjectStore, ancestor: str, descendant: str) -> bool:

    return ancestor in _ancestors(store, descendant)


def merge_bases(store: BaseObjectStore, a: str, b: str) -> list[str]:

    common = _ancestors(store, a) & _ancestors(store, b)

    redundant = {p for sha in common for p in read_commit(store, sha).parents}
    return sorted(common - redundant)


def diff(old: Files, new: Files) -> list[tuple[str, ChangeKind]]:
    out: list[tuple[str, ChangeKind]] = []
    for path in sorted(old.keys() | new.keys()):
        before, after = old.get(path), new.get(path)
        if before == after:
            continue
        out.append(
            (path, "added" if before is None else "deleted" if after is None else "modified")
        )
    return out


def _text(store: BaseObjectStore, sha: str | None) -> str:
    return "" if sha is None else get_blob(store, sha).decode()


def merge(
    store: BaseObjectStore,
    base: Files,
    ours: Files,
    theirs: Files,
    *,
    ours_label: str,
    theirs_label: str,
    merger: FileMerger | None = None,
) -> MergeResult:

    files: Files = {}
    conflicts: list[str] = []
    for path in sorted(base.keys() | ours.keys() | theirs.keys()):
        b, o, t = base.get(path), ours.get(path), theirs.get(path)
        if o == t:
            result = o
        elif o == b:
            result = t
        elif t == b:
            result = o
        elif (handled := merger(path, b, o, t) if merger else None) is not None:
            result, bad = handled
            if bad:
                conflicts.append(path)
        elif o is None or t is None:
            result = o or t
            conflicts.append(path)
        else:
            text, conflict = merge_text(
                _text(store, b),
                _text(store, o),
                _text(store, t),
                ours_label=ours_label,
                theirs_label=theirs_label,
            )
            result = put_blob(store, text.encode())
            if conflict:
                conflicts.append(path)
        if result is not None:
            files[path] = result
    clashes = [p for p in files if any(q.startswith(p + "/") for q in files)]
    if clashes:
        for path in clashes:
            del files[path]
        conflicts = sorted({*conflicts, *clashes})
    return MergeResult(files=files, conflicts=conflicts)


def merge_commits(
    store: BaseObjectStore,
    ours: str,
    theirs: str,
    *,
    ours_label: str,
    theirs_label: str,
    theirs_files: Files | None = None,
    merger: FileMerger | None = None,
) -> MergeResult:

    bases = merge_bases(store, ours, theirs)
    if not bases:
        base: Files = {}
    elif len(bases) == 1:
        base = files_at(store, bases[0])
    else:
        base = merge_commits(
            store, bases[0], bases[1], ours_label="base", theirs_label="base"
        ).files

        for other in bases[2:]:
            base = merge(
                store, {}, base, files_at(store, other), ours_label="base", theirs_label="base"
            ).files
    return merge(
        store,
        base,
        files_at(store, ours),
        files_at(store, theirs) if theirs_files is None else theirs_files,
        ours_label=ours_label,
        theirs_label=theirs_label,
        merger=merger,
    )
