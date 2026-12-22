"""Databricks SQL sessions over REST: open, close, and run a statement in one.

A statement sent to the Statement Execution API on its own gets a fresh session, so variables, temporary views and
tables, USE and SET are gone by the next statement. `POST /api/2.0/sql/sessions` opens one that lasts. The endpoint is
what Databricks' own SQL drivers use, but it is not in the public REST reference and the Python SDK does not wrap it,
so every use of it stays in this file.
"""
from urllib.parse import quote

from databricks.sdk.errors import DatabricksError
from databricks.sdk.service.sql import StatementResponse

SESSIONS = "/api/2.0/sql/sessions"
STATEMENTS = "/api/2.0/sql/statements"

LOST = ("This canvas's SQL session has ended, so its variables, temporary views and tables, and current catalog and schema "
        "are gone. The statement did not run. Run the statements that set them up again; the next run uses a new session.")


class SessionLost(RuntimeError):
    """The session a statement asked for no longer exists. The statement did not run."""


def open_session(w, warehouse_id):
    """Opens a session on the warehouse and returns its id."""
    return w.api_client.do("POST", f"{SESSIONS}/", body={"warehouse_id": warehouse_id})["session_id"]


def close_session(w, warehouse_id, session_id):
    """Ends a session. One that is already gone is not an error."""
    try:
        w.api_client.do("DELETE", f"{SESSIONS}/{quote(session_id, safe='')}", query={"warehouse_id": warehouse_id})
    except DatabricksError as e:
        if not _names_session(e):
            raise


def execute(w, session_id, warehouse_id, statement, wait_timeout, parameters):
    """`statement_execution.execute_statement`, in a session. Raises SessionLost when the session is gone."""
    body = {"statement": statement, "warehouse_id": warehouse_id, "session_id": session_id, "wait_timeout": wait_timeout}
    if parameters:
        body["parameters"] = [p.as_dict() for p in parameters]
    try:
        return StatementResponse.from_dict(w.api_client.do("POST", f"{STATEMENTS}/", body=body))
    except DatabricksError as e:
        if _names_session(e):
            raise SessionLost(LOST) from e
        raise


def _names_session(e):
    """True for "Session does not exist: ..." and its kin. Submitting raises only request errors, never SQL ones."""
    return "session" in str(e).lower()
