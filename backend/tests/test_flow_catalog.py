from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.api.deps import get_principal
from apps.api.errors import register_error_handlers
from apps.api.routers.flows import router
from modules.governance.tokens import Principal


def test_catalog_allows_definition_discovery_for_users_without_execution_access():
    app = FastAPI()
    app.include_router(router)
    register_error_handlers(app)
    principal = Principal(actor_type="user", actor_id="catalog-test", role="viewer")
    app.dependency_overrides[get_principal] = lambda: principal
    with TestClient(app) as client:
        assert client.get("/flows/node-types").status_code == 200
        principal = Principal(actor_type="client", actor_id="catalog-client", role="viewer")
        assert client.get("/flows/node-types").status_code == 403
        principal = Principal(actor_type="user", actor_id="catalog-test", role="admin")
        response = client.get("/flows/node-types")
        assert response.status_code == 200
        http = next(item for item in response.json() if item["kind"] == "http")
        assert http["version"] == "1"
        assert http["default_config"]["method"] == "GET"
        assert http["config_schema"]["properties"]["url"]["type"] == "string"
        assert http["repeatable"] == "read_only_method"
