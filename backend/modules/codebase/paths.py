from __future__ import annotations

import unicodedata

from contracts.errors import InvalidRequestError

MAX_PATH = 400
MAX_DEPTH = 20
MAX_SEGMENT = 255
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_FILES = 5000


def normalize_path(raw: str) -> str:
    path = unicodedata.normalize("NFC", raw.strip())
    if not path or len(path) > MAX_PATH:
        raise InvalidRequestError(f"文件路径不能为空，且不超过 {MAX_PATH} 个字符")
    if path.startswith("/") or path.endswith("/") or "\\" in path:
        raise InvalidRequestError("文件路径必须是 / 分隔的相对路径")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in path):
        raise InvalidRequestError("文件路径不能包含控制字符")
    segments = path.split("/")
    if len(segments) > MAX_DEPTH:
        raise InvalidRequestError(f"目录层级不能超过 {MAX_DEPTH} 层")
    for segment in segments:
        if segment in ("", ".", "..") or segment.lower() == ".git" or len(segment) > MAX_SEGMENT:
            raise InvalidRequestError("文件路径包含不允许的目录名")
    return path


def normalize_content(text: str) -> bytes:
    if "\x00" in text:
        raise InvalidRequestError("只能保存文本文件")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    try:
        data = text.encode("utf-8")
    except UnicodeEncodeError:
        raise InvalidRequestError("文件内容不是有效的 UTF-8 文本") from None
    if len(data) > MAX_FILE_BYTES:
        raise InvalidRequestError("单个文件不能超过 2 MiB")
    return data
