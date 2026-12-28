from app.api.documentation import NOTES
from app.core.config import settings
from app.main import create_app


def test_openapi_notes_and_references():
    schema = create_app().openapi()
    routes = {
        f"{method.upper()} {path.removeprefix(settings.API_V1_PREFIX)}": op
        for path, methods in schema["paths"].items() for method, op in methods.items()
    }
    assert set(NOTES) == set(routes)
    for key, op in routes.items():
        assert op["summary"] == NOTES[key][0] and op["description"]
        if op.get("security"):
            assert "401" in op["responses"]

    def visit(value):
        if isinstance(value, dict):
            if "$ref" in value:
                obj = schema
                for token in value["$ref"].removeprefix("#/").split("/"):
                    obj = obj[token]
            for child in value.values():
                visit(child)
        elif isinstance(value, list):
            for child in value:
                visit(child)

    visit(schema)
    assert "413" in routes["POST /applications/{application_id}/files"]["responses"]
    assert "409" in routes["PATCH /applications/{application_id}"]["responses"]
