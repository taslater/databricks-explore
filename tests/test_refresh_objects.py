"""A refresh of a catalog, schema or object list also drops the cached column reads in its scope."""
from types import SimpleNamespace

import pytest

from databricks_explore import dbx


class Live:
    """A workspace whose table columns can change between reads."""

    def __init__(self, names):
        self.cols = {n: ["id"] for n in names}
        self.gets = 0
        parts = [n.split(".") for n in names]
        self.catalogs = SimpleNamespace(list=lambda: [SimpleNamespace(name=c, catalog_type=None, comment=None) for c in sorted({p[0] for p in parts})])
        self.schemas = SimpleNamespace(list=lambda catalog_name: [SimpleNamespace(name=p[1], comment=None) for p in parts if p[0] == catalog_name])
        self.tables = SimpleNamespace(
            list=lambda catalog_name, schema_name: [SimpleNamespace(name=n.split(".")[2], full_name=n, table_type=None, comment=None)
                                                    for n in names if n.startswith(f"{catalog_name}.{schema_name}.")],
            get=self._get)
        self.config = SimpleNamespace(host="https://h")

    def _get(self, full_name):
        self.gets += 1
        return SimpleNamespace(as_dict=lambda: {"full_name": full_name, "columns": [{"name": c} for c in self.cols[full_name]]})


TABLES = ["a.b.t", "a.b.u", "a.c.t", "ab.c.t"]


@pytest.fixture
def ex(monkeypatch, tmp_path):
    monkeypatch.setattr(dbx, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(dbx, "LOGS", tmp_path)
    live = Live(TABLES)
    monkeypatch.setattr(dbx, "WorkspaceClient", lambda profile=None: live)
    e = dbx.Explorer("p")
    e.live = live
    for t in TABLES:
        e.object(t)  # fill the cache with ["id"]
    for t in TABLES:
        live.cols[t] = ["id", "new"]
    return e


def columns(ex, name):
    return [c["name"] for c in ex.object(name)["data"]["columns"]]


def test_a_cached_object_stays_until_something_refreshes(ex):
    assert columns(ex, "a.b.t") == ["id"]


def test_refreshing_a_schema_drops_that_schemas_columns_only(ex):
    ex.objects("a", "b", True)
    assert columns(ex, "a.b.t") == ["id", "new"] and columns(ex, "a.b.u") == ["id", "new"]
    assert columns(ex, "a.c.t") == ["id"] and columns(ex, "ab.c.t") == ["id"]


def test_refreshing_a_catalog_drops_its_schemas_but_not_a_catalog_with_a_longer_name(ex):
    ex.schemas("a", True)
    assert columns(ex, "a.b.t") == ["id", "new"] and columns(ex, "a.c.t") == ["id", "new"]
    assert columns(ex, "ab.c.t") == ["id"]


def test_refreshing_the_catalogs_drops_everything(ex):
    ex.catalogs(True)
    assert all(columns(ex, t) == ["id", "new"] for t in TABLES)


def test_a_read_without_refresh_drops_nothing(ex):
    ex.catalogs()
    ex.schemas("a")
    ex.objects("a", "b")
    assert columns(ex, "a.b.t") == ["id"]
