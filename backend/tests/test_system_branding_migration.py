from datetime import datetime, timezone
from importlib import import_module
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from core.settings import get_settings

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("logo", ["comb", "seal", "valuation", "custom"])
def test_brand_choice_renames_without_changing_uploaded_image_or_audit_fields(logo: str) -> None:
    original = import_module("db.migrations.versions.0103_system_branding")
    migration = import_module("db.migrations.versions.0104_brand_logo_shuzi")
    engine = create_engine(get_settings().database_url)
    schema = "branding_migration_" + uuid4().hex[:12]
    try:
        with engine.connect() as connection:
            transaction = connection.begin()
            try:
                connection.execute(text(f'CREATE SCHEMA "{schema}"'))
                connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
                with Operations.context(MigrationContext.configure(connection)):
                    original.upgrade()
                connection.execute(
                    text(
                        "UPDATE system_branding SET logo=:logo, custom_image=:image, "
                        "custom_content_type='image/png', custom_version='image-version', "
                        "updated_by='original-admin', updated_at=:updated_at WHERE id=1"
                    ),
                    {
                        "logo": logo,
                        "image": b"original-uploaded-image",
                        "updated_at": datetime(2026, 10, 1, tzinfo=timezone.utc),
                    },
                )
                before = dict(
                    connection.execute(text("SELECT * FROM system_branding")).mappings().one()
                )
                expected = {**before, "logo": "shuzi" if logo == "valuation" else logo}
                with Operations.context(MigrationContext.configure(connection)):
                    migration.upgrade()
                    migration.upgrade()
                after = dict(
                    connection.execute(text("SELECT * FROM system_branding")).mappings().one()
                )
                assert after == expected

                with pytest.raises(IntegrityError), connection.begin_nested():
                    connection.execute(text("UPDATE system_branding SET logo='valuation'"))

                with Operations.context(MigrationContext.configure(connection)):
                    migration.downgrade()
                reverted = dict(
                    connection.execute(text("SELECT * FROM system_branding")).mappings().one()
                )
                assert reverted == before
            finally:
                transaction.rollback()
    finally:
        engine.dispose()
