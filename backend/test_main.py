import os

os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"

from fastapi.testclient import TestClient

from backend.main import app


def test_state_round_trip_and_delete():
    key = "nettara_records"
    records = [
        {
            "id": "record-1",
            "name": "Emergency fund",
            "type": "asset",
            "amount": 1250,
            "currency": "KES",
        }
    ]

    with TestClient(app) as client:
        assert client.get("/api/health").json()["database"] == "connected"
        assert client.put(f"/api/state/{key}", json={"value": records}).status_code == 200
        assert client.get("/api/state").json()[key] == records
        assert client.delete(f"/api/state/{key}").status_code == 204
        assert key not in client.get("/api/state").json()


def test_state_rejects_unknown_keys():
    with TestClient(app) as client:
        response = client.put("/api/state/not-allowed", json={"value": "anything"})
        assert response.status_code == 404


def test_state_rejects_large_payloads():
    with TestClient(app) as client:
        response = client.put(
            "/api/state/nettara_records",
            json={"value": "x" * 1_000_001},
        )
        assert response.status_code == 413


def test_state_rejects_invalid_financial_records():
    with TestClient(app) as client:
        response = client.put(
            "/api/state/nettara_records",
            json={
                "value": [
                    {
                        "id": "bad",
                        "name": " ",
                        "type": "loan",
                        "amount": -1,
                        "currency": "XYZ",
                    }
                ]
            },
        )
        assert response.status_code == 422


def test_only_allowlisted_frontend_files_are_served():
    with TestClient(app) as client:
        assert client.get("/").status_code == 200
        assert client.get("/app.js").status_code == 200
        assert client.get("/manifest.webmanifest").status_code == 200
        assert client.get("/icons/icon-192.png").status_code == 200
        assert client.get("/icons/icon-512.png").status_code == 200
        assert client.get("/icons/apple-touch-icon.png").status_code == 200
        assert client.get("/README.md").status_code == 404
