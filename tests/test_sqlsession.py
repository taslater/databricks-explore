"""SQL sessions: a statement sent with a session id shares that session's state, over the routes and the demo workspace."""
import time

import pytest
from databricks.sdk.errors import NotFound, PermissionDenied

from databricks_explore import app as app_module
from databricks_explore import dbx, demo, sqlsession


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(dbx, "LOGS", tmp_path)
    monkeypatch.setattr(dbx, "WorkspaceClient", demo.FakeWorkspaceClient)
    monkeypatch.setattr(demo, "NORMAL_DELAY", 0)
    ex = dbx.Explorer("demo")
    ex.warehouse_id = "demo-wh-1"
    monkeypatch.setitem(app_module.STATE, "ex", ex)
    return app_module.app.test_client()


def run(client, sql, **body):
    """Submit and poll, as the page does."""
    r = client.post("/api/query/async", json={"sql": sql, **body})
    assert r.status_code == 200, r.get_json()
    while (st := client.get(f"/api/query/{r.get_json()['statement_id']}").get_json())["state"] in ("PENDING", "RUNNING"):
        time.sleep(0.01)
    return st


def test_a_variable_lasts_between_statements_of_a_session_and_not_without_one(client):
    assert run(client, "DECLARE VARIABLE v INT DEFAULT 5")["state"] == "SUCCEEDED"
    lost = run(client, "SET VAR v = 7")
    assert (lost["state"], "UNRESOLVED_VARIABLE" in lost["error"]) == ("FAILED", True)

    sid = client.post("/api/sql-session", json={}).get_json()["session_id"]
    run(client, "DECLARE OR REPLACE VARIABLE v INT DEFAULT 5", session_id=sid)
    assert run(client, "SET VAR v = 7", session_id=sid)["state"] == "SUCCEEDED"
    assert run(client, "SELECT v", session_id=sid)["rows"] == [["7"]]

    other = client.post("/api/sql-session", json={}).get_json()["session_id"]
    assert run(client, "SET VAR v = 7", session_id=other)["state"] == "FAILED"


def test_a_closed_session_is_409_and_closing_it_again_is_fine(client):
    sid = client.post("/api/sql-session", json={}).get_json()["session_id"]
    for _ in range(2):
        assert client.delete(f"/api/sql-session/{sid}").status_code == 200
    r = client.post("/api/query/async", json={"sql": "SELECT 1", "session_id": sid})
    assert r.status_code == 409
    assert "did not run" in r.get_json()["error"]


def test_a_session_needs_a_warehouse(client):
    app_module.STATE["ex"].warehouse_id = None
    r = client.post("/api/sql-session", json={})
    assert (r.status_code, r.get_json()["error"]) == (500, "No SQL warehouse selected.")


class Api:
    """Records calls; answers with `reply`, or raises it."""

    def __init__(self, reply):
        self.reply, self.calls, self.api_client = reply, [], self

    def do(self, method, path, query=None, body=None):
        self.calls.append((method, path, query, body))
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def test_requests():
    w = Api({"session_id": "s 1", "statement_id": "x", "status": {"state": "PENDING"}})
    assert sqlsession.open_session(w, "wh") == "s 1"
    sqlsession.close_session(w, "wh", "a/b")
    r = sqlsession.execute(w, "s1", "wh", "SELECT 1", "0s", [])
    assert r.statement_id == "x" and r.status.state.value == "PENDING"
    assert w.calls == [
        ("POST", "/api/2.0/sql/sessions/", None, {"warehouse_id": "wh"}),
        ("DELETE", "/api/2.0/sql/sessions/a%2Fb", {"warehouse_id": "wh"}, None),
        ("POST", "/api/2.0/sql/statements/", None, {"statement": "SELECT 1", "warehouse_id": "wh", "session_id": "s1", "wait_timeout": "0s"}),
    ]


def test_only_a_session_error_means_the_session_is_lost():
    with pytest.raises(sqlsession.SessionLost):
        sqlsession.execute(Api(NotFound("Session does not exist: s1")), "s1", "wh", "SELECT 1", "0s", [])
    with pytest.raises(PermissionDenied):
        sqlsession.execute(Api(PermissionDenied("no access to the warehouse")), "s1", "wh", "SELECT 1", "0s", [])
    with pytest.raises(PermissionDenied):
        sqlsession.close_session(Api(PermissionDenied("no access to the warehouse")), "wh", "s1")
