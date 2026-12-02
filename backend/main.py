import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    TypeAdapter,
    ValidationError,
    field_validator,
)
from sqlalchemy import JSON, String, create_engine, select, text
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import StaticPool


ROOT = Path(__file__).resolve().parent.parent
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://nettara:nettara-local-only@127.0.0.1:5432/nettara",
)
STATE_KEYS = {
    "nettara_records",
    "nettara_history",
    "nettara_net_worth_goal",
    "nettara_budget_data",
    "nettara_currency",
    "nettara_dashboard_view",
}
MAX_STATE_BYTES = 1_000_000
WEB_ASSETS = {
    "app.js",
    "index.html",
    "style.css",
    "Budget.css",
    "manifest.webmanifest",
    "sw.js",
}

engine_options: dict[str, Any] = {"pool_pre_ping": True}
if DATABASE_URL.startswith("sqlite"):
    engine_options["connect_args"] = {"check_same_thread": False}
    if ":memory:" in DATABASE_URL:
        engine_options["poolclass"] = StaticPool

engine = create_engine(DATABASE_URL, **engine_options)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class StateEntry(Base):
    __tablename__ = "app_state"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON, nullable=False)


class StatePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: JsonValue


class FinancialRecord(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=120)
    type: str
    amount: float = Field(gt=0, allow_inf_nan=False)
    currency: str = "KES"
    category: str | None = Field(default=None, max_length=60)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Record name cannot be blank.")
        return normalized

    @field_validator("type")
    @classmethod
    def valid_record_type(cls, value: str) -> str:
        if value not in {"asset", "investment", "liability"}:
            raise ValueError("Unsupported record type.")
        return value

    @field_validator("currency")
    @classmethod
    def valid_currency(cls, value: str) -> str:
        if value not in {"KES", "USD", "EUR", "GBP"}:
            raise ValueError("Unsupported currency.")
        return value


records_adapter = TypeAdapter(list[FinancialRecord])


def validate_state_value(key: str, value: JsonValue) -> JsonValue:
    if key == "nettara_records":
        try:
            records = records_adapter.validate_python(value)
        except ValidationError as error:
            raise HTTPException(
                status_code=422,
                detail="Invalid financial records.",
            ) from error
        if len(records) > 500:
            raise HTTPException(status_code=422, detail="A maximum of 500 records is allowed.")
        ids = [record.id for record in records]
        if len(ids) != len(set(ids)):
            raise HTTPException(status_code=422, detail="Record IDs must be unique.")
        return [record.model_dump(mode="json", exclude_none=True) for record in records]

    if key == "nettara_history" and not isinstance(value, list):
        raise HTTPException(status_code=422, detail="Wealth history must be a list.")
    if key == "nettara_budget_data" and not isinstance(value, dict):
        raise HTTPException(status_code=422, detail="Budget data must be an object.")
    if key == "nettara_net_worth_goal" and value is not None and not isinstance(value, dict):
        raise HTTPException(status_code=422, detail="Net worth goal must be an object or null.")
    if key == "nettara_currency" and (
        not isinstance(value, str) or value not in {"KES", "USD", "EUR", "GBP"}
    ):
        raise HTTPException(status_code=422, detail="Unsupported currency.")
    if key == "nettara_dashboard_view" and (
        not isinstance(value, str) or value not in {"simple", "advanced"}
    ):
        raise HTTPException(status_code=422, detail="Unsupported dashboard view.")
    return value


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    yield


app = FastAPI(
    title="NETTARA local API",
    description="Local-only persistence for the NETTARA wealth management app.",
    version="1.0.0",
    lifespan=lifespan,
)


def get_db():
    with SessionLocal() as session:
        yield session


@app.get("/api/health")
def health(session: Session = Depends(get_db)):
    session.execute(text("SELECT 1"))
    return {"status": "ok", "database": "connected"}


@app.get("/api/state")
def get_state(session: Session = Depends(get_db)) -> dict[str, JsonValue]:
    entries = session.scalars(select(StateEntry)).all()
    return {entry.key: entry.value for entry in entries}


@app.put("/api/state/{key}")
def put_state(
    key: str,
    payload: StatePayload,
    session: Session = Depends(get_db),
):
    if key not in STATE_KEYS:
        raise HTTPException(status_code=404, detail="Unknown app state key.")

    value = validate_state_value(key, payload.value)
    serialized = json.dumps(value, separators=(",", ":"))
    if len(serialized.encode("utf-8")) > MAX_STATE_BYTES:
        raise HTTPException(status_code=413, detail="App state value is too large.")

    entry = session.get(StateEntry, key)
    if entry is None:
        entry = StateEntry(key=key, value=value)
        session.add(entry)
    else:
        entry.value = value

    session.commit()
    return {"key": key, "saved": True}


@app.delete("/api/state/{key}", status_code=204)
def delete_state(key: str, session: Session = Depends(get_db)):
    if key not in STATE_KEYS:
        raise HTTPException(status_code=404, detail="Unknown app state key.")

    entry = session.get(StateEntry, key)
    if entry is not None:
        session.delete(entry)
        session.commit()
    return Response(status_code=204)


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(ROOT / "index.html")


@app.get("/icons/{asset_name}", include_in_schema=False)
def app_icon(asset_name: str):
    if asset_name not in {
        "icon.svg",
        "icon-192.png",
        "icon-512.png",
        "apple-touch-icon.png",
    }:
        raise HTTPException(status_code=404, detail="Not found.")
    return FileResponse(ROOT / "icons" / asset_name)


@app.get("/{asset_name}", include_in_schema=False)
def web_asset(asset_name: str):
    if asset_name not in WEB_ASSETS:
        raise HTTPException(status_code=404, detail="Not found.")
    return FileResponse(ROOT / asset_name)
