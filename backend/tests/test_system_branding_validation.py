from __future__ import annotations

import base64

import pytest

from contracts.errors import InvalidRequestError
from contracts.system_branding import CUSTOM_LOGO_MAX_BYTES
from modules.governance.system_branding import sniff_image_type, validate_custom_logo, version_of

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHcSVXQAAAABJRU5ErkJggg=="
)
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 32
SVG_OK = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 30">'
    b'<path d="M2 3h30v6H8v17H2z" fill="#292234"/></svg>'
)


def svg(body: str) -> bytes:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">{body}</svg>'.encode()


def test_accepts_the_four_supported_formats() -> None:
    assert validate_custom_logo(PNG) == "image/png"
    assert validate_custom_logo(JPEG) == "image/jpeg"
    assert validate_custom_logo(WEBP) == "image/webp"
    assert validate_custom_logo(SVG_OK) == "image/svg+xml"

    assert validate_custom_logo(b"\xef\xbb\xbf<?xml version='1.0'?>" + SVG_OK) == "image/svg+xml"


def test_type_comes_from_the_bytes_not_from_what_the_client_claims() -> None:

    with pytest.raises(InvalidRequestError):
        validate_custom_logo(b"<html><script>alert(1)</script></html>")
    with pytest.raises(InvalidRequestError):
        validate_custom_logo(b"GIF89a" + b"\x00" * 20)
    assert sniff_image_type(b"MZ\x90\x00") is None


def test_rejects_empty_and_oversized_images() -> None:
    with pytest.raises(InvalidRequestError):
        validate_custom_logo(b"")
    with pytest.raises(InvalidRequestError, match="太大"):
        validate_custom_logo(PNG + b"\x00" * CUSTOM_LOGO_MAX_BYTES)

    exact = PNG + b"\x00" * (CUSTOM_LOGO_MAX_BYTES - len(PNG))
    assert len(exact) == CUSTOM_LOGO_MAX_BYTES
    assert validate_custom_logo(exact) == "image/png"


@pytest.mark.parametrize(
    "payload",
    [
        svg("<script>alert(1)</script>"),
        svg('<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>'),
        svg('<rect width="1" height="1" onload="alert(1)"/>'),
        svg('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>'),
        svg('<image href="https://evil.example/x.png"/>'),
        svg(
            '<image xlink:href="http://evil.example/x.png" xmlns:xlink="http://www.w3.org/1999/xlink"/>'
        ),
        b'<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>',
        b"<svg xmlns='http://www.w3.org/2000/svg'><unclosed></svg>",
        b"<?xml version='1.0'?><html xmlns='http://www.w3.org/1999/xhtml'/>",
    ],
    ids=[
        "script",
        "foreignObject",
        "onload",
        "javascript-href",
        "external-image",
        "external-xlink",
        "entity-bomb",
        "malformed",
        "not-svg-root",
    ],
)
def test_rejects_active_or_external_svg(payload: bytes) -> None:
    with pytest.raises(InvalidRequestError):
        validate_custom_logo(payload)


def test_svg_may_reference_its_own_fragments_and_embedded_bitmaps() -> None:
    ok = svg(
        '<defs><linearGradient id="g"/></defs><rect fill="url(#g)" width="1" height="1"/>'
        '<use href="#g"/>'
        '<image href="data:image/png;base64,iVBORw0KGgo="/>'
    )
    assert validate_custom_logo(ok) == "image/svg+xml"


def test_version_changes_with_content_only() -> None:
    assert version_of(PNG) == version_of(PNG)
    assert version_of(PNG) != version_of(JPEG)
    assert len(version_of(PNG)) == 12
