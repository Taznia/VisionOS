"""Local storage for the Gesture Lab."""

import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, Field, FiniteFloat, StringConstraints

DATABASE = Path(__file__).resolve().parent / "data" / "gestures.sqlite3"
LOCAL_PROFILE = "local"
GestureId = Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")]
Example = Annotated[list[FiniteFloat], Field(min_length=40, max_length=40)]


class GestureBinding(BaseModel):
    id: GestureId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]
    context: Literal["All gesture views", "Workspace only", "3D studio only"]
    action: Literal["Open workspace", "Open air canvas", "Open 3D studio", "Disarm controls"]
    examples: Annotated[list[Example], Field(min_length=3, max_length=20)]


@contextmanager
def database():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DATABASE)) as connection, connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS gestures (
                account TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY (account, id)
            )
        """)
        yield connection


def migrate_local_profile() -> None:
    """Carry over a single previous profile without mixing separate users' data."""
    with database() as connection:
        connection.execute("""
            UPDATE gestures SET account = ?
            WHERE account != ? AND (SELECT COUNT(DISTINCT account) FROM gestures) = 1
        """, (LOCAL_PROFILE, LOCAL_PROFILE))


def load(account: str) -> list[GestureBinding]:
    with database() as connection:
        rows = connection.execute("SELECT payload FROM gestures WHERE account = ? ORDER BY rowid", (account,))
        return [GestureBinding.model_validate_json(row[0]) for row in rows]


def save(account: str, binding: GestureBinding) -> None:
    with database() as connection:
        connection.execute("""
            INSERT INTO gestures (account, id, payload) VALUES (?, ?, ?)
            ON CONFLICT(account, id) DO UPDATE SET payload = excluded.payload
        """, (account, binding.id, binding.model_dump_json()))


def import_browser(account: str, bindings: list[GestureBinding]) -> None:
    with database() as connection:
        connection.executemany(
            "INSERT OR IGNORE INTO gestures (account, id, payload) VALUES (?, ?, ?)",
            ((account, binding.id, binding.model_dump_json()) for binding in bindings),
        )


def delete(account: str, gesture_id: str) -> None:
    with database() as connection:
        connection.execute("DELETE FROM gestures WHERE account = ? AND id = ?", (account, gesture_id))
