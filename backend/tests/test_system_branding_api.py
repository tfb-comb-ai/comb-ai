from __future__ import annotations

import base64
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import AuditLog, SystemBranding
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHcSVXQAAAABJRU5ErkJggg=="
)
SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 30">'
    b'<path d="M2 3h30v6H8v17H2z"/></svg>'
)
ACTIONS = (
    "system_branding.update",
    "system_branding.custom_logo.upload",
    "system_branding.custom_logo.delete",
)


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM system_branding LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture(autouse=True)
def clean_setting(engine: Engine) -> Iterator[None]:

    def wipe() -> None:
        with Session(engine) as session:
            session.execute(delete(AuditLog).where(AuditLog.action.in_(ACTIONS)))
            session.execute(delete(SystemBranding))
            session.commit()

    wipe()
    yield
    wipe()


def client_for(engine: Engine, principal: Principal | None) -> TestClient:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    app = create_app()

    def session_dependency():  # noqa: ANN202
        with factory() as session:
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise

    app.dependency_overrides[get_session] = session_dependency
    if principal is not None:
        app.dependency_overrides[get_principal] = lambda: principal
    return TestClient(app, raise_server_exceptions=False)


def upload(client: TestClient, data: bytes, name: str = "logo.png", kind: str = "image/png"):  # noqa: ANN201
    return client.put("/api/v1/system-branding/custom-logo", files={"file": (name, data, kind)})


def test_reading_needs_no_login_and_defaults_to_the_comb(engine: Engine) -> None:

    response = client_for(engine, None).get("/api/v1/system-branding")
    assert response.status_code == 200
    body = response.json()
    assert body["logo"] == "comb"
    assert body["custom_version"] is None
    assert "updated_by" not in body
    assert client_for(engine, None).get("/api/v1/system-branding/logo").status_code == 404


def test_only_admin_can_change_the_logo(engine: Engine) -> None:
    assert (
        client_for(engine, VIEWER).put("/api/v1/system-branding", json={"logo": "seal"}).status_code
        == 403
    )
    assert (
        client_for(engine, None).put("/api/v1/system-branding", json={"logo": "seal"}).status_code
        == 401
    )
    assert upload(client_for(engine, VIEWER), PNG).status_code == 403
    assert (
        client_for(engine, VIEWER).delete("/api/v1/system-branding/custom-logo").status_code == 403
    )

    assert client_for(engine, None).get("/api/v1/system-branding").json()["logo"] == "comb"

    saved = client_for(engine, ADMIN).put("/api/v1/system-branding", json={"logo": "seal"})
    assert saved.status_code == 200 and saved.json()["logo"] == "seal"

    assert client_for(engine, None).get("/api/v1/system-branding").json()["logo"] == "seal"


@pytest.mark.parametrize("logo", ["rainbow", "valuation"])
def test_unknown_logo_is_rejected(engine: Engine, logo: str) -> None:
    response = client_for(engine, ADMIN).put("/api/v1/system-branding", json={"logo": logo})
    assert response.status_code == 422


def test_custom_cannot_be_selected_before_an_image_exists(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)
    response = admin.put("/api/v1/system-branding", json={"logo": "custom"})
    assert response.status_code == 400
    assert "上传" in response.json()["error"]["message"]
    assert admin.get("/api/v1/system-branding").json()["logo"] == "comb"


def test_database_refuses_custom_without_an_image(engine: Engine) -> None:

    with Session(engine) as session, pytest.raises(IntegrityError):
        session.add(SystemBranding(id=1, logo="custom"))
        session.commit()


def test_upload_select_serve_and_remove_round_trip(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)
    uploaded = upload(admin, PNG)
    assert uploaded.status_code == 200
    version = uploaded.json()["custom_version"]
    assert version and len(version) == 12

    assert uploaded.json()["logo"] == "comb"

    assert admin.put("/api/v1/system-branding", json={"logo": "custom"}).json()["logo"] == "custom"

    anonymous = client_for(engine, None)
    image = anonymous.get("/api/v1/system-branding/logo")
    assert image.status_code == 200
    assert image.content == PNG
    assert image.headers["content-type"] == "image/png"
    assert image.headers["etag"] == f'"{version}"'

    assert "sandbox" in image.headers["content-security-policy"]
    assert image.headers["x-content-type-options"] == "nosniff"

    not_modified = anonymous.get(
        "/api/v1/system-branding/logo", headers={"If-None-Match": f'"{version}"'}
    )
    assert not_modified.status_code == 304 and not_modified.content == b""

    replaced = upload(admin, SVG, "logo.svg", "image/svg+xml")
    assert replaced.json()["custom_version"] != version
    svg = anonymous.get("/api/v1/system-branding/logo", headers={"If-None-Match": f'"{version}"'})
    assert svg.status_code == 200 and svg.headers["content-type"] == "image/svg+xml"

    removed = admin.delete("/api/v1/system-branding/custom-logo")
    assert removed.status_code == 200
    assert removed.json()["logo"] == "comb" and removed.json()["custom_version"] is None
    assert anonymous.get("/api/v1/system-branding/logo").status_code == 404


def test_removing_an_unused_image_keeps_the_current_choice(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)
    upload(admin, PNG)
    saved = admin.put("/api/v1/system-branding", json={"logo": "shuzi"})
    assert saved.status_code == 200 and saved.json()["logo"] == "shuzi"
    assert admin.delete("/api/v1/system-branding/custom-logo").json()["logo"] == "shuzi"


def test_stored_type_follows_the_bytes_not_the_claimed_content_type(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)

    assert upload(admin, PNG, "photo.jpg", "image/jpeg").status_code == 200
    assert (
        client_for(engine, None).get("/api/v1/system-branding/logo").headers["content-type"]
        == "image/png"
    )


@pytest.mark.parametrize(
    ("data", "fragment"),
    [
        (b"<html><script>alert(1)</script></html>", "PNG、JPEG、WebP 和 SVG"),
        (b"", "没有收到"),
        (PNG + b"\x00" * (256 * 1024), "太大"),
        (b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "script"),
    ],
    ids=["html-as-image", "empty", "oversized", "svg-script"],
)
def test_bad_uploads_are_rejected_and_change_nothing(
    engine: Engine, data: bytes, fragment: str
) -> None:
    admin = client_for(engine, ADMIN)
    response = upload(admin, data)
    assert response.status_code == 400
    assert fragment in response.json()["error"]["message"]
    assert admin.get("/api/v1/system-branding").json()["custom_version"] is None
    assert client_for(engine, None).get("/api/v1/system-branding/logo").status_code == 404


def test_changes_are_audited_without_storing_the_image(engine: Engine) -> None:
    admin = client_for(engine, ADMIN)
    upload(admin, PNG)
    admin.put("/api/v1/system-branding", json={"logo": "custom"})
    admin.delete("/api/v1/system-branding/custom-logo")
    with Session(engine) as session:
        rows = session.scalars(
            select(AuditLog).where(AuditLog.action.in_(ACTIONS)).order_by(AuditLog.id)
        ).all()
    assert [r.action for r in rows] == [
        "system_branding.custom_logo.upload",
        "system_branding.update",
        "system_branding.custom_logo.delete",
    ]
    assert rows[0].detail["content_type"] == "image/png" and rows[0].detail["bytes"] == len(PNG)
    assert all(r.actor_id == "admin" for r in rows)
    assert "image" not in str(rows[0].detail).lower().replace("image/png", "")
