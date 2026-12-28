from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.documentation import install_documentation
from app.api.v1 import admin, applications, auth, health, notifications, reference, telegram, users
from app.core.config import settings
from app.services.teacher_reviews import lifespan


def create_app(*, run_worker: bool = False) -> FastAPI:
    app = FastAPI(
        title=settings.PROJECT_NAME,
        version="0.4.0",
        lifespan=lifespan if run_worker else None,
        docs_url=f"{settings.API_V1_PREFIX}/docs",
        openapi_url=f"{settings.API_V1_PREFIX}/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    docs_paths = {app.docs_url, app.redoc_url, app.swagger_ui_oauth2_redirect_url}

    @app.middleware("http")
    async def protect_responses(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        # Swagger и ReDoc используют собственные скрипты и стили.
        if request.scope.get("path") not in docs_paths:
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; base-uri 'none'; form-action 'none'"
            )
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        # Не возвращаем input и ctx, которые могут содержать пароль или тело запроса.
        detail = [
            {"loc": error["loc"], "type": error["type"], "msg": error["msg"]}
            for error in exc.errors()
        ]
        return JSONResponse(status_code=422, content={"detail": detail})

    api_v1 = APIRouter(prefix=settings.API_V1_PREFIX)
    api_v1.include_router(health.router)
    api_v1.include_router(health.admin_router)
    api_v1.include_router(admin.router)
    api_v1.include_router(auth.router)
    api_v1.include_router(users.router)
    api_v1.include_router(telegram.router)
    api_v1.include_router(notifications.router)
    api_v1.include_router(reference.router)
    api_v1.include_router(applications.router)

    app.include_router(api_v1)
    install_documentation(app, settings.API_V1_PREFIX)
    return app


app = create_app(run_worker=True)
