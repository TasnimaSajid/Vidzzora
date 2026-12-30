from __future__ import annotations

import threading

from sqlalchemy import Engine, inspect, text
from sqlmodel import Session, SQLModel, create_engine

from vidforge.config import Settings
from vidforge.models import OK, CostEvent

_engines: dict[str, Engine] = {}
_engine_lock = threading.Lock()


def _sql_literal(value) -> str:
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def _add_missing_columns(eng: Engine) -> None:
    """Additive migration: a column added to a model appears in an existing database.
    Plain ALTER TABLE ... ADD COLUMN, so it also works on Postgres later."""
    insp = inspect(eng)
    with eng.begin() as conn:
        for table in SQLModel.metadata.sorted_tables:
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                ddl = f"ALTER TABLE {table.name} ADD COLUMN {col.name} {col.type.compile(eng.dialect)}"
                default = col.default.arg if col.default is not None and not callable(col.default.arg) else None
                if default is not None:
                    ddl += f" DEFAULT {_sql_literal(default)}"
                conn.execute(text(ddl))


def engine(settings: Settings) -> Engine:
    url = f"sqlite:///{settings.db_path.as_posix()}"
    with _engine_lock:  # the image stage records costs from several threads
        if url not in _engines:
            settings.data_dir.mkdir(parents=True, exist_ok=True)
            eng = create_engine(url)
            SQLModel.metadata.create_all(eng)
            _add_missing_columns(eng)
            _engines[url] = eng
        return _engines[url]


def record_cost(
    settings: Settings,
    *,
    provider: str,
    cost_usd: float,
    project_id: str | None = None,
    user_id: str | None = None,
    scene_index: int | None = None,
    units: float = 1,
    unit: str = "image",
    estimated: bool = False,
    attempt: int = 1,
    outcome: str = OK,
    content_key: str | None = None,
    note: str | None = None,
) -> None:
    with Session(engine(settings)) as s:
        s.add(
            CostEvent(
                owner_id=settings.owner_id,
                user_id=user_id,
                project_id=project_id,
                scene_index=scene_index,
                provider=provider,
                units=units,
                unit=unit,
                estimated=estimated,
                cost_usd=cost_usd,
                attempt=attempt,
                outcome=outcome,
                content_key=content_key,
                note=note[:300] if note else None,
            )
        )
        s.commit()
