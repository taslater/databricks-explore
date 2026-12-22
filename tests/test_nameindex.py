"""The name index behind Search: built from REST lists, never by starting a warehouse, kept current by later browsing."""
import json
import os
from types import SimpleNamespace

import pytest

from databricks_explore import app as app_module
from databricks_explore import dbx, demo, nameindex


@pytest.fixture
def ex(tmp_path, monkeypatch):
    """A demo Explorer with an empty cache of its own, recording the SQL it sends."""
    monkeypatch.setattr(dbx, "WorkspaceClient", demo.FakeWorkspaceClient)
    monkeypatch.setattr(dbx, "CACHE", tmp_path)
    e = dbx.Explorer("demo")
    e.sent = []
    real = e.sql
    monkeypatch.setattr(e, "sql", lambda s, **p: (e.sent.append(s), real(s, **p))[1])
    return e


def full_names(result):
    return [h["full_name"] for h in result["data"]]


def write(path, data, newer_by):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"fetched_at": "x", "data": data}))
    t = path.parents[2 if path.parent.name != "obj" else 3].joinpath("names.json").stat().st_mtime + newer_by
    os.utime(path, (t, t))


def test_the_index_has_every_catalog_schema_and_object_without_a_warehouse(ex):
    got = nameindex.names(ex)["data"]
    assert set(got["catalogs"]) == {"demo", "samples", "demo_lake"} and "demo_lake.gold" in got["schemas"]
    assert ["demo_lake.gold.dim_store", "MANAGED"] in got["objects"]
    assert ex.sent == [] and got["all_functions"] is False and got["errors"] == []


def test_functions_are_read_only_from_a_warehouse_that_is_already_running(ex):
    ex.warehouse_id = "demo-wh-2"  # stopped
    assert nameindex.names(ex)["data"]["all_functions"] is False and ex.sent == []
    ex.warehouse_id = "demo-wh-1"  # running, picked after the index was read: the functions are added, the age stays
    before = nameindex.names(ex)["fetched_at"]
    got = nameindex.names(ex)
    assert ["demo.hr.full_name", "FUNCTION"] in got["data"]["objects"] and got["data"]["all_functions"] and got["fetched_at"] == before
    assert len(ex.sent) == 1
    ex.warehouse_id = "demo-wh-2"  # a refresh while it is stopped keeps the functions already known
    assert ["demo.hr.full_name", "FUNCTION"] in nameindex.names(ex, refresh=True)["data"]["objects"] and len(ex.sent) == 1


def test_a_catalog_that_cannot_be_read_is_reported_and_the_rest_is_kept(ex, monkeypatch):
    real = ex.w.tables.list_summaries

    def summaries(catalog_name, max_results=None):
        if catalog_name == "samples":
            raise RuntimeError("no USE CATALOG")
        return real(catalog_name)

    monkeypatch.setattr(ex.w.tables, "list_summaries", summaries)
    got = nameindex.names(ex)["data"]
    assert got["errors"] == [{"catalog": "samples", "error": "no USE CATALOG"}]
    assert any(o[0].startswith("demo_lake.") for o in got["objects"])


def test_what_was_browsed_after_the_index_wins_and_what_was_browsed_before_does_not(ex):
    nameindex.names(ex)
    row = {"name": "new_table", "full_name": "demo.hr.new_table", "type": "MANAGED"}
    write(ex.root / "demo/hr/objects.json", [row], newer_by=5)
    write(ex.root / "demo/sales/objects.json", [{**row, "full_name": "demo.sales.dropped_long_ago"}], newer_by=-5)
    write(ex.root / "demo/sales/obj/demo.sales.opened.json", {"full_name": "demo.sales.opened", "table_type": "VIEW"}, newer_by=5)
    objects = [o[0] for o in nameindex.names(ex)["data"]["objects"]]
    assert [o for o in objects if o.startswith("demo.hr.")] == ["demo.hr.new_table"]  # the newer listing replaces the schema
    assert "demo.sales.opened" in objects and "demo.sales.orders" in objects and "demo.sales.dropped_long_ago" not in objects


def test_find_puts_the_exact_name_first_and_counts_what_it_cuts(monkeypatch):
    objects = [[f"c.s.a{i}_orders", "MANAGED"] for i in range(400)] + [["c.s.orders", "MANAGED"], ["c.s.orders_x", "VIEW"], ["c.orders.z", "VIEW"]]
    monkeypatch.setattr(nameindex, "names", lambda e: {"data": {"objects": objects}})
    got = nameindex.find(None, "ORDERS")
    assert full_names(got)[:2] == ["c.s.orders", "c.s.orders_x"] and len(got["data"]) == 300 and got["total"] == 403
    assert full_names(nameindex.find(None, "orders."))[:1] == []  # `orders.` is a catalog
    assert full_names(nameindex.find(None, "c.orders.")) == ["c.orders.z"]
    assert nameindex.find(None, "  ")["data"] == []


def test_details_find_columns_first_then_comments_and_take_paths_globs_and_regex(ex):
    ex.warehouse_id = "demo-wh-1"

    def hits(q, regex=False):
        return [(r["table"], r["column"]) for r in nameindex.search_details(ex, q, regex)["data"]]

    got = hits("customer_id")
    assert ("demo.sales.orders", "customer_id") in got and any(t.startswith("demo_lake.") for t, _ in got)
    assert {t.split(".")[0] for t, _ in hits("demo.sales.customer_id")} == {"demo"}
    assert ("demo.sales.net_price", None) in hits("price after")  # a function's comment
    assert hits("CUSTOMER_ID") == got
    assert {c for _, c in hits("^customer_id$", regex=True)} == {"customer_id"}
    assert hits(" ") == []


def test_details_send_user_text_only_as_a_parameter_and_say_when_they_are_cut():
    row = {"cat": "c", "sch": "s", "obj": "t", "type": None, "col": "x", "data_type": "INT", "comment": None}
    sent = []

    def sql(statement, **params):
        sent.append((statement, params))
        return [row] * (nameindex.MAX_DETAILS + 1)

    e = SimpleNamespace(sql=sql)
    got = nameindex.search_details(e, "main.s*.100%'; DROP")
    assert got["truncated"] and len(got["data"]) == nameindex.MAX_DETAILS
    statement, params = sent[0]
    assert "DROP" not in statement and params == {"cat": "main", "sch": "s%", "q": "%100!%'; drop%", "c": "%%100!%'; drop%%"}
    nameindex.search_details(e, "a.b|c", regex=True)
    assert sent[1][1] == {"q": "(?i)a.b|c"} and ":cat" not in sent[1][0]


def test_the_routes(ex, monkeypatch):
    monkeypatch.setitem(app_module.STATE, "ex", ex)
    c = app_module.app.test_client()
    assert "demo_lake" in c.get("/api/names").json["data"]["catalogs"]
    assert "demo_lake.gold.dim_store" in full_names(c.get("/api/search?q=dim_store").json)
    assert "No SQL warehouse" in c.get("/api/search/details?q=store").json["error"]
    ex.warehouse_id = "demo-wh-1"
    assert c.get("/api/search/details?q=^store_id$&regex=1").json["data"]
