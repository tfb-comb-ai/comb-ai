from __future__ import annotations

import hashlib
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.system_branding import (
    CUSTOM_LOGO_MAX_BYTES,
    DEFAULT_LOGO,
    BrandLogoId,
    SystemBrandingOut,
)
from db.models import SystemBranding

_SVG_NS = "{http://www.w3.org/2000/svg}"
_FORBIDDEN_TAGS = {"script", "foreignobject", "iframe", "object", "embed", "audio", "video"}


_SAFE_HREF = re.compile(r"^(#|data:image/(png|jpeg|webp|gif);base64,)", re.IGNORECASE)


@dataclass(frozen=True)
class CustomLogo:
    data: bytes
    content_type: str
    version: str


def sniff_image_type(data: bytes) -> str | None:

    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    head = data[:2048].lstrip(b"\xef\xbb\xbf").lstrip()
    if head.startswith(b"<?xml") or head.startswith(b"<svg"):
        return "image/svg+xml"
    return None


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def validate_svg(data: bytes) -> None:

    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise InvalidRequestError("SVG 必须是 UTF-8 编码", code=ErrorCode.INVALID_CONFIG) from exc
    lowered = text.lower()
    if "<!doctype" in lowered or "<!entity" in lowered:
        raise InvalidRequestError("SVG 不能包含 DOCTYPE 或实体声明", code=ErrorCode.INVALID_CONFIG)
    try:
        root = ET.fromstring(text)  # nosec
    except ET.ParseError as exc:
        raise InvalidRequestError("SVG 格式不正确", code=ErrorCode.INVALID_CONFIG) from exc
    if root.tag not in (f"{_SVG_NS}svg", "svg"):
        raise InvalidRequestError("文件不是 SVG 图片", code=ErrorCode.INVALID_CONFIG)
    for element in root.iter():
        if _local(element.tag) in _FORBIDDEN_TAGS:
            raise InvalidRequestError(
                f"SVG 不能包含 <{_local(element.tag)}> 元素", code=ErrorCode.INVALID_CONFIG
            )
        for name, value in element.attrib.items():
            attr = _local(name)
            if attr.startswith("on"):
                raise InvalidRequestError("SVG 不能包含事件处理属性", code=ErrorCode.INVALID_CONFIG)
            if attr == "href" and not _SAFE_HREF.match(value.strip()):
                raise InvalidRequestError("SVG 不能引用外部资源", code=ErrorCode.INVALID_CONFIG)
            if "javascript:" in value.lower():
                raise InvalidRequestError("SVG 不能包含脚本", code=ErrorCode.INVALID_CONFIG)


def validate_custom_logo(data: bytes) -> str:

    if not data:
        raise InvalidRequestError("没有收到图片内容", code=ErrorCode.INVALID_CONFIG)
    if len(data) > CUSTOM_LOGO_MAX_BYTES:
        raise InvalidRequestError(
            f"图片太大了（上限 {CUSTOM_LOGO_MAX_BYTES // 1024} KB）", code=ErrorCode.INVALID_CONFIG
        )
    kind = sniff_image_type(data)
    if kind is None:
        raise InvalidRequestError(
            "只支持 PNG、JPEG、WebP 和 SVG 图片", code=ErrorCode.INVALID_CONFIG
        )
    if kind == "image/svg+xml":
        validate_svg(data)
    return kind


def version_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


def to_out(row: SystemBranding | None) -> SystemBrandingOut:
    if row is None:
        return SystemBrandingOut()
    return SystemBrandingOut(
        logo=row.logo,
        custom_version=row.custom_version,
        updated_at=row.updated_at,
    )


def _row(session: Session) -> SystemBranding:
    row = session.get(SystemBranding, 1)
    if row is None:
        row = SystemBranding(id=1, logo=DEFAULT_LOGO)
        session.add(row)
    return row


def _stamp(row: SystemBranding, actor: str) -> None:
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)


def select_logo(session: Session, logo: BrandLogoId, *, actor: str) -> SystemBranding:
    row = _row(session)
    if logo == "custom" and row.custom_image is None:
        raise InvalidRequestError("还没有上传自定义图片，不能选用它", code=ErrorCode.INVALID_CONFIG)
    row.logo = logo
    _stamp(row, actor)
    session.flush()
    session.refresh(row)
    return row


def set_custom_logo(session: Session, data: bytes, *, actor: str) -> tuple[SystemBranding, str]:

    kind = validate_custom_logo(data)
    row = _row(session)
    row.custom_image = data
    row.custom_content_type = kind
    row.custom_version = version_of(data)
    _stamp(row, actor)
    session.flush()
    session.refresh(row)
    return row, kind


def clear_custom_logo(session: Session, *, actor: str) -> SystemBranding:
    row = _row(session)
    row.custom_image = None
    row.custom_content_type = None
    row.custom_version = None
    if row.logo == "custom":
        row.logo = DEFAULT_LOGO
    _stamp(row, actor)
    session.flush()
    session.refresh(row)
    return row


def custom_logo(session: Session) -> CustomLogo | None:
    row = session.get(SystemBranding, 1)
    if row is None or row.custom_image is None or not row.custom_content_type:
        return None
    return CustomLogo(
        data=bytes(row.custom_image),
        content_type=row.custom_content_type,
        version=row.custom_version or version_of(bytes(row.custom_image)),
    )
