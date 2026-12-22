"""Demo mode's query engine: runs a SELECT over the invented tables in an in-memory SQLite database, so CTEs, joins, filters and
aggregates give rows that agree with each other. SQL that SQLite cannot run is refused, not answered with made-up rows."""
import re
import sqlite3
from datetime import date, datetime, timedelta

import sqlglot
from sqlglot import exp
from sqlglot.optimizer.annotate_types import annotate_types
from sqlglot.optimizer.qualify import qualify

_INTS = {"BIGINT", "INT", "SMALLINT", "TINYINT"}
_FLOATS = {"DECIMAL", "DOUBLE", "FLOAT"}


class CannotRun(Exception):
    """The statement is not one this engine runs. The message is written like a warehouse error."""


def _date(value):
    return datetime.fromisoformat(str(value).replace("Z", "")[:26].rstrip("."))


def _date_trunc(unit, value):
    if value is None:
        return None
    d, unit = _date(value), str(unit).lower()
    if unit == "week":
        d = d - timedelta(days=d.weekday())
    if unit == "quarter":
        d = d.replace(month=3 * ((d.month - 1) // 3) + 1)
    if unit in ("year", "month", "quarter"):
        d = d.replace(day=1, **({"month": 1} if unit == "year" else {}))
    if unit in ("year", "month", "quarter", "week", "day"):
        d = d.replace(hour=0, minute=0, second=0)
    if unit == "hour":
        d = d.replace(minute=0, second=0)
    return d.strftime("%Y-%m-%d") if len(str(value)) <= 10 else d.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _days_between(later, earlier):
    return None if later is None or earlier is None else (_date(later).date() - _date(earlier).date()).days


def _add_days(value, days):
    return None if value is None or days is None else (_date(value).date() + timedelta(days=int(days))).isoformat()


def _part(name):
    pick = {"quarter": lambda d: (d.month - 1) // 3 + 1, "dayofweek": lambda d: d.isoweekday() % 7 + 1}.get(name, lambda d: getattr(d, name))
    return lambda value: None if value is None else pick(_date(value))


def _connect():
    con = sqlite3.connect(":memory:")
    con.create_function("DATE_TRUNC", 2, _date_trunc, deterministic=True)
    con.create_function("TIMESTAMP_TRUNC", 2, lambda v, u: _date_trunc(u, v), deterministic=True)
    con.create_function("DAYS_BETWEEN", 2, _days_between, deterministic=True)
    con.create_function("ADD_DAYS", 2, _add_days, deterministic=True)
    con.create_function("CURRENT_DAY", 0, lambda: date.today().isoformat())
    for name in ("year", "month", "day", "quarter", "dayofweek"):
        con.create_function(name.upper(), 1, _part(name), deterministic=True)
    return con


def _for_sqlite(node):
    """The few functions SQLite spells differently or lacks, as the ones `_connect` registers."""
    if isinstance(node, (exp.DateTrunc, exp.TimestampTrunc)):
        return exp.Anonymous(this="DATE_TRUNC", expressions=[exp.Literal.string(node.text("unit") or "DAY"), node.this])
    if isinstance(node, (exp.DateDiff, exp.TsOrDsDiff)) and (node.text("unit") or "DAY").upper() == "DAY":
        return exp.Anonymous(this="DAYS_BETWEEN", expressions=[node.this, node.expression])
    if isinstance(node, (exp.DateAdd, exp.TsOrDsAdd)) and (node.text("unit") or "DAY").upper() == "DAY":
        return exp.Anonymous(this="ADD_DAYS", expressions=[node.this, node.expression])
    if isinstance(node, exp.CurrentDate):
        return exp.Anonymous(this="CURRENT_DAY")
    if isinstance(node, (exp.Year, exp.Month, exp.Day, exp.Quarter, exp.DayOfWeek)):
        return exp.Anonymous(this=type(node).__name__.upper(), expressions=[node.this])
    if isinstance(node, (exp.TsOrDsToDate, exp.TsOrDsToTimestamp)):
        return node.this
    if isinstance(node, (exp.Cast, exp.TryCast)):
        to = node.to.this.name
        if to in ("DATE", "TIMESTAMP", "TIMESTAMPTZ", "TIMESTAMPNTZ"):
            return exp.func("SUBSTR", node.this, exp.Literal.number(1), exp.Literal.number(10)) if to == "DATE" else node.this
        if to == "DECIMAL":
            scale = node.to.expressions[1].name if len(node.to.expressions) > 1 else "0"
            return exp.func("ROUND", exp.cast(node.this, "DOUBLE"), exp.Literal.number(int(scale)))
    return node


def _stored(value, base):
    """A cell of the invented data (text, as the API returns it) as SQLite keeps it."""
    if value is None:
        return None
    if base in _INTS:
        return int(value)
    if base in _FLOATS:
        return float(value)
    if base == "BOOLEAN":
        return int(value == "true")
    return value


def _shown(value, type_text):
    """A SQLite value as the API returns it: text, with a decimal's scale and true/false."""
    if value is None:
        return None
    if type_text == "boolean":
        return "true" if value else "false"
    scale = re.fullmatch(r"decimal\(\d+,\s*(\d+)\)", type_text)
    if scale:
        return f"{float(value):.{scale.group(1)}f}"
    if type_text in ("bigint", "int"):
        return str(int(value))
    return str(value)


def _type_text(node, values):
    kind = node.type.sql("databricks").lower() if node.type else ""
    if kind == "decimal" or kind.startswith("numeric"):
        kind = "decimal(38,2)"
    if kind and kind not in ("unknown", "null"):
        return {"long": "bigint", "text": "string"}.get(kind, kind)
    sample = next((v for v in values if v is not None), None)
    return "bigint" if isinstance(sample, int) else "double" if isinstance(sample, float) else "string"


def run(sql, tables, table_rows):
    """(columns, rows) of a query as (name, type text) pairs and API-style text rows. `tables` is demo.TABLES, `table_rows(name, n)` its data.
    Raises CannotRun for a table or column that does not exist, and for SQL SQLite has no answer to."""
    try:
        tree = sqlglot.parse_one(sql, read="databricks")
    except sqlglot.errors.SqlglotError as e:
        raise CannotRun(f"[PARSE_SYNTAX_ERROR] {str(e).splitlines()[0]}") from e
    if not isinstance(tree, exp.Query):
        raise CannotRun("Demo mode only runs queries.")
    ctes = {c.alias.lower() for c in tree.find_all(exp.CTE)}
    schema, used = {}, {}
    for node in tree.find_all(exp.Table):
        name = ".".join(p.name for p in node.parts).lower()
        if not isinstance(node.this, exp.Identifier) or name in ctes:
            continue
        if name not in tables:
            raise CannotRun(f"[TABLE_OR_VIEW_NOT_FOUND] The table or view `{name}` cannot be found.")
        used[name] = tables[name]
        c, s, t = name.split(".")
        schema.setdefault(c, {}).setdefault(s, {})[t] = {col: kind for col, kind, *_ in tables[name][1]}
    try:
        tree = annotate_types(qualify(tree, schema=schema, dialect="databricks", quote_identifiers=True), schema=schema, dialect="databricks")
    except sqlglot.errors.SqlglotError as e:
        raise CannotRun(f"[UNRESOLVED_COLUMN] {str(e).splitlines()[0]}") from e
    heads = list(tree.selects)
    local = tree.copy()
    for node in list(local.find_all(exp.Table)):
        name = ".".join(p.name for p in node.parts).lower()
        if name in used:
            node.set("this", exp.to_identifier(name, quoted=True))
            node.set("db", None)
            node.set("catalog", None)
    con = _connect()
    try:
        for name, (_, columns, _, count) in used.items():
            bases = [re.split(r"[(<]", kind)[0].upper() for _, kind, *_ in columns]
            con.execute(f'CREATE TABLE "{name}" ({", ".join(chr(34) + c[0] + chr(34) for c in columns)})')
            _, rows = table_rows(name, count)
            con.executemany(f'INSERT INTO "{name}" VALUES ({", ".join("?" * len(columns))})', [[_stored(v, b) for v, b in zip(r, bases)] for r in rows])
        found = con.execute(local.transform(_for_sqlite).sql(dialect="sqlite")).fetchall()
    except sqlite3.Error as e:
        raise CannotRun(f"Demo mode cannot run this SQL: {e}") from e
    finally:
        con.close()
    columns = [(h.alias_or_name, _type_text(h, [r[i] for r in found[:50]])) for i, h in enumerate(heads)]
    return columns, [[_shown(v, columns[i][1]) for i, v in enumerate(r)] for r in found]
