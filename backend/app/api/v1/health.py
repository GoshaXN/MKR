from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import require_roles
from app.core.config import settings
from app.db.session import get_db
from app.schemas.schemas import HealthResponse

router = APIRouter(tags=["health"])
admin_router = APIRouter(
    prefix="/admin",
    tags=["admin"],
    dependencies=[Depends(require_roles("ADMIN"))],
)


@router.get("/health", response_model=dict[str, str])
def public_health() -> dict[str, str]:
    return {"status": "ok"}


@admin_router.get("/health", response_model=HealthResponse)
def admin_health(db: Session = Depends(get_db)) -> HealthResponse:
    db_status = "ok"
    try:
        db.scalar(select(1))
    except Exception:
        db_status = "error"

    storage_status = "ok"
    try:
        settings.FILE_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        if not settings.FILE_STORAGE_DIR.is_dir():
            storage_status = "error"
    except OSError:
        storage_status = "error"

    overall = "ok" if db_status == "ok" and storage_status == "ok" else "degraded"
    return HealthResponse(status=overall, database=db_status, storage=storage_status)
