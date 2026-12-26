from __future__ import annotations

from alembic import context
from sqlalchemy import create_engine, text

from shuzi_assistant.config import get_settings
from shuzi_assistant.models import SCHEMA, Base

target_metadata = Base.metadata


def run() -> None:

    engine = create_engine(context.config.attributes.get("url") or get_settings().database_url)
    with engine.connect() as connection:
        if connection.execute(text("select to_regnamespace(:s) is null"), {"s": SCHEMA}).scalar():
            connection.execute(text(f"CREATE SCHEMA {SCHEMA}"))

        connection.commit()
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            version_table_schema=SCHEMA,
            include_schemas=False,
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


run()
