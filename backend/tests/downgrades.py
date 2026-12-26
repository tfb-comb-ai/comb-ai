from __future__ import annotations

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text


def downgrade(config: Config, revision: str) -> None:

    url = config.get_main_option("sqlalchemy.url")
    assert url
    engine = create_engine(url)
    with engine.begin() as db:
        if any(column["name"] == "code" for column in inspect(db).get_columns("workspace")):
            db.execute(
                text("UPDATE workspace SET code = left(md5(id), 12) WHERE length(code) > 12")
            )
    engine.dispose()
    command.downgrade(config, revision)
