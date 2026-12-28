from fastapi.testclient import TestClient

from app.db.session import engine
from app.main import create_app


def test_sql_logs_hide_parameters():
    assert engine.hide_parameters


def test_validation_error_omits_input():
    with TestClient(create_app()) as client:
        response = client.post("/api/v1/auth/register", json={"login": "student", "password": "short7"})
    assert response.status_code == 422
    assert "short7" not in response.text
    assert response.json()["detail"][0]["loc"] == ["body", "password"]
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_bearer_required_in_api_contract():
    operations = create_app().openapi()["paths"]
    public = {
        ("get", "/api/v1/health"),
        ("get", "/api/v1/auth/email/verify"),
        ("post", "/api/v1/auth/register"),
        ("post", "/api/v1/auth/login"),
        ("get", "/api/v1/auth/email/verify"),
    }
    for path, methods in operations.items():
        for method, operation in methods.items():
            if (method, path) not in public:
                assert operation.get("security") == [{"HTTPBearer": []}], (method, path)


def test_api_headers_and_documentation():
    with TestClient(create_app()) as client:
        response = client.get("/api/v1/health")
        docs = client.get("/api/v1/docs")
    assert response.json() == {"status": "ok"}
    assert response.headers["content-type"] == "application/json"
    assert "default-src 'none'" in response.headers["content-security-policy"]
    assert docs.status_code == 200
    assert "content-security-policy" not in docs.headers
