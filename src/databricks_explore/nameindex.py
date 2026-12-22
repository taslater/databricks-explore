"""The name index behind Search: every catalog, schema, table, view and function name, read once and kept in the cache.

Names come from Unity Catalog's REST lists (one `table-summaries` read per catalog), so building the index and searching
it never use a warehouse. Column names and comments are not in it: `search_details` asks the warehouse for those, and
only when the user presses the button.
"""
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor

from . import dbx, search_terms

FILE = "names.json"
READERS = 8  # catalogs read at the same time
MAX_DETAILS = 500  # rows one search of columns and comments returns
_BUILD = threading.Lock()  # two tabs opening Search together share one build

FUNCTIONS_SQL = """SELECT routine_catalog, routine_schema, routine_name
FROM system.information_schema.routines
WHERE routine_schema <> 'information_schema'"""


def _functions(explorer):
    """(rows, complete). All functions when the selected warehouse is already running, else those of the schemas opened before.

    REST lists functions one schema at a time, which is too many calls; opening Search must not start a stopped warehouse either.
    """
    if explorer.warehouse_id:
        try:
            state = explorer.w.warehouses.get(explorer.warehouse_id).state
            if state and state.value == "RUNNING":
                rows = explorer.sql(FUNCTIONS_SQL)
                return [[f"{r['routine_catalog']}.{r['routine_schema']}.{r['routine_name']}", "FUNCTION"] for r in rows], True
        except Exception:  # noqa: BLE001 - the names of tables are still worth having; the call is in the log
            pass
    return [[f["full_name"], "FUNCTION"] for f in dbx._cached_functions(explorer)], False


def build(explorer, known_functions=()):
    """Reads every name in the metastore. A catalog that cannot be read is listed in `errors` and does not stop the rest.

    `known_functions` are the rows of an earlier complete read, kept when the warehouse is not running now.
    """
    catalogs = [c["name"] for c in explorer._catalogs(True)["data"]]

    def read(catalog):
        schemas, objects, errors = [], [], []
        try:
            schemas = [f"{catalog}.{s['name']}" for s in explorer._schemas(catalog, True)["data"]]
            objects = explorer._call("tables.list_summaries", lambda: [
                [t.full_name, t.table_type.value if t.table_type else None]
                for t in explorer.w.tables.list_summaries(catalog_name=catalog, max_results=0)
                if t.full_name and not dbx.is_internal(t.full_name)], catalog=catalog)
        except Exception as e:  # noqa: BLE001 - shown next to the results
            errors.append({"catalog": catalog, "error": dbx.clean_error(e)})
        return schemas, objects, errors

    with ThreadPoolExecutor(READERS) as pool:
        parts = list(pool.map(read, catalogs))
    functions, complete = _functions(explorer)
    if not complete and known_functions:
        functions, complete = known_functions, True
    objects = [o for p in parts for o in p[1]] + [f for f in functions if not dbx.is_internal(f[0])]
    return {"catalogs": catalogs, "schemas": sorted(s for p in parts for s in p[0]), "objects": sorted(objects, key=lambda o: o[0]),
            "all_functions": complete, "errors": [e for p in parts for e in p[2]]}


def _newer_listings(explorer, since):
    """({schema: rows}, [row]) read from the workspace after the index was: whole schemas listed, and single tables opened."""
    schemas, tables = {}, []
    for kind in ("objects", "functions"):
        for p in explorer.root.glob(f"*/*/{kind}.json"):
            if p.stat().st_mtime <= since:
                continue
            for o in _rows(p) or []:
                schema = o["full_name"].rsplit(".", 1)[0]
                schemas.setdefault((schema, kind), []).append([o["full_name"], o.get("type")])
    for p in explorer.root.glob("*/*/obj/*.json"):
        if p.stat().st_mtime > since:
            info = _rows(p) or {}
            if info.get("full_name") and not dbx.is_internal(info["full_name"]):
                tables.append([info["full_name"], info.get("table_type")])
    return schemas, tables


def _rows(path):
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("data")
    except (OSError, ValueError):
        return None


def names(explorer, refresh=False):
    """{"fetched_at", "data"}: the index, built on first use or on `refresh`, brought up to date with anything browsed since."""
    path = explorer.root / FILE
    with _BUILD:
        before = (_rows(path) if refresh else None) or {}
        known = [o for o in before.get("objects", ()) if o[1] == "FUNCTION"] if before.get("all_functions") else []
        payload = explorer._cached(FILE, lambda: build(explorer, known), refresh)
        data = payload["data"]
        if not data["all_functions"] and explorer.warehouse_id and not refresh:
            functions, complete = _functions(explorer)  # a warehouse was picked, or came up, after the index was read
            if complete:
                data["objects"] = sorted([o for o in data["objects"] if o[1] != "FUNCTION"] + functions, key=lambda o: o[0])
                data["all_functions"] = True
                stat = path.stat()
                path.write_text(json.dumps(payload), encoding="utf-8")
                os.utime(path, (stat.st_atime, stat.st_mtime))  # its age still says when the tables were read
        since = path.stat().st_mtime
    listed, opened = _newer_listings(explorer, since)
    if listed or opened:
        def replaced(o):
            return (o[0].rsplit(".", 1)[0], "functions" if o[1] == "FUNCTION" else "objects") in listed
        merged = {o[0]: o for o in data["objects"] if not replaced(o)}
        for o in [*(o for rows in listed.values() for o in rows), *opened]:
            merged.setdefault(o[0], o)
        data["objects"] = sorted(merged.values(), key=lambda o: o[0])
    return payload


def _rank(needle, name):
    """0 the whole name, 1 its start, 2 the start of a `_` part, 3 elsewhere in it, 4 only the path matches. As in pickerMatch.ts."""
    name = name.lower()
    if name == needle:
        return 0
    if name.startswith(needle):
        return 1
    return 2 if f"_{needle}" in name else 3 if needle in name else 4


def find(explorer, q, limit=300):
    """Tables, views and functions whose name or path matches, best match first: {"source", "total", "data": [{"full_name", "name", "type"}]}.

    `q` is plain text, a `catalog.schema.name` path or a `*`/`?` glob, as in `search_terms`.
    """
    needle, term = q.strip().lower(), search_terms.parse_term(q)
    hits = []
    if needle:
        for full, kind in names(explorer)["data"]["objects"]:
            if needle in full.lower() if term.simple else dbx._path_matches(term, full):
                hits.append({"full_name": full, "name": full.split(".", 2)[-1], "type": kind})
    leaf = term.name.lower()
    hits.sort(key=lambda h: (_rank(leaf, h["name"]) if leaf else 0, h["name"], h["full_name"]))
    return {"source": "all names", "total": len(hits), "data": hits[:limit]}


def _details_tests(text, regex):
    """(name test, comment test, scope test, params): each test turns a column expression, or a view's prefix, into SQL."""
    if regex:
        def rlike(col):
            return f"{col} RLIKE :q"
        return rlike, rlike, lambda prefix: "", {"q": f"(?i){text}"}
    params = {"q": "%", **search_terms.parse_term(text).patterns()}
    scope = {key: col for key, col in (("cat", "catalog"), ("sch", "schema")) if key in params}
    params["c"] = f"%{params['q']}%"  # a comment is prose: a glob is looked for inside it, not matched against all of it
    esc = f"ESCAPE '{search_terms.ESCAPE}'"
    return (lambda col: f"{col} ILIKE :q {esc}", lambda col: f"{col} ILIKE :c {esc}",
            lambda prefix: "".join(f" AND {prefix}_{col} LIKE :{key} {esc}" for key, col in scope.items()), params)


def search_details(explorer, text, regex=False):
    """Columns whose name or comment matches, and tables, views and functions whose comment does. One warehouse query.

    Returns {"data": [{"table", "type", "column", "data_type", "comment"}], "truncated"}: `column` is None for a comment on
    the table or function itself. Column names keep their case in Unity Catalog, so the match ignores case.
    """
    text = text.strip()
    if not text:
        return {"data": [], "truncated": False}
    by_name, by_comment, scope, params = _details_tests(text, regex)

    def part(view, prefix, obj, kind, column="CAST(NULL AS STRING)", data_type="CAST(NULL AS STRING)", named=False):
        name_hit = by_name(column) if named else "false"
        return (f"SELECT {prefix}_catalog AS cat, {prefix}_schema AS sch, {obj} AS obj, {kind} AS type, {column} AS col, "
                f"{data_type} AS data_type, comment, CASE WHEN {name_hit} THEN 0 ELSE 1 END AS rank\n"
                f"FROM system.information_schema.{view}\n"
                f"WHERE {prefix}_schema <> 'information_schema'{scope(prefix)} AND ({name_hit} OR {by_comment('comment')})")

    rows = explorer.sql("\nUNION ALL\n".join([
        part("columns", "table", "table_name", "CAST(NULL AS STRING)", "column_name", "data_type", named=True),
        part("tables", "table", "table_name", "table_type"),
        part("routines", "routine", "routine_name", "'FUNCTION'"),
    ]) + f"\nORDER BY rank, cat, sch, obj, col\nLIMIT {MAX_DETAILS + 1}", **params)
    data = [{"table": f"{r['cat']}.{r['sch']}.{r['obj']}", "type": r["type"], "column": r["col"],
             "data_type": r["data_type"], "comment": r["comment"]} for r in rows if not dbx.is_internal(r["obj"])]
    return {"data": data[:MAX_DETAILS], "truncated": len(rows) > MAX_DETAILS}
