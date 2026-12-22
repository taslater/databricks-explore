"""The Focus tab's step splitter: which parts of a script it finds, and that each part's SELECT stands on its own."""
import pytest
import sqlglot

from databricks_explore import app as app_module
from databricks_explore import sqlsteps


def split(sql, **kw):
    out = sqlsteps.steps(sql, **kw)
    assert out["error"] is None, out["error"]
    return {s["id"]: s for s in out["steps"]}


def flat(sql):
    return " ".join(sql.split())


def test_each_cte_gets_only_what_it_needs():
    got = split("WITH a AS (SELECT 1 AS x), b AS (SELECT 2 AS y), c AS (SELECT * FROM a) SELECT * FROM c JOIN b")
    assert list(got) == ["a", "b", "c", "result"]
    assert flat(got["c"]["sql"]) == "WITH a AS ( SELECT 1 AS x ), c AS ( SELECT * FROM a ) SELECT * FROM c"
    assert [i["id"] for i in got["result"]["inputs"]] == ["c", "b"]


def test_positions_point_at_the_names_even_after_an_emoji():
    sql = "-- 🎉 party\nWITH paid AS (SELECT 1) SELECT * FROM paid"
    out = sqlsteps.steps(sql)
    units = sql.encode("utf-16-le")
    at = lambda a, b: units[a * 2:b * 2].decode("utf-16-le")
    assert at(out["steps"][0]["name_from"], out["steps"][0]["name_to"]) == "paid"
    assert [at(m["from"], m["to"]) for m in out["marks"]] == ["paid"]


def test_temp_views_and_tables_are_inlined_and_never_created():
    got = split("CREATE OR REPLACE TEMP VIEW v (a, b COMMENT 'x') AS SELECT 1, 2;\n"
                "CREATE TEMPORARY TABLE t AS SELECT a FROM v;\nSELECT * FROM t")
    assert [got[k]["kind"] for k in ("v", "t", "result")] == ["temp_view", "temp_table", "result"]
    assert flat(got["result"]["sql"]) == ("WITH v (a, b) AS ( SELECT 1, 2 ), t AS ( SELECT a FROM v ) "
                                          "SELECT * FROM ( SELECT * FROM t ) AS step")
    assert not any("CREATE" in s["sql"] for s in got.values())


def test_variables_become_their_expressions():
    got = split("DECLARE OR REPLACE VARIABLE low INT DEFAULT 5; SET VAR low = low + 1;\n"
                "SELECT low, session.low AS again, t.low FROM s.t WHERE x > low")
    assert flat(got["low"]["sql"]) == "SELECT CAST(5 AS INT) AS low"
    now = "CAST(CAST(5 AS INT) + 1 AS INT)"
    assert f"SELECT {now} AS low, {now} AS again, t.low FROM s.t WHERE x > {now}" in flat(got["result"]["sql"])


def test_a_column_wins_over_a_variable_of_the_same_name():
    sql = "DECLARE status STRING DEFAULT 'x'; SELECT * FROM a.b.orders WHERE status = 'paid'"
    assert "WHERE status = 'paid'" in split(sql, known_columns=lambda t: ["status"] if t == "a.b.orders" else None)["result"]["sql"]
    assert "WHERE CAST('x' AS STRING) = 'paid'" in split(sql)["result"]["sql"]


def test_several_variables_from_one_query_or_list():
    got = split("DECLARE a INT; DECLARE b INT; SET VAR (a, b) = (SELECT 1, 2); SET VAR a = 3, b = 4; SELECT a, b")
    assert flat(got["b#2"]["sql"]) == "SELECT CAST((SELECT c2 FROM (SELECT 1, 2) AS v(c1, c2)) AS INT) AS b"
    assert "SELECT CAST(3 AS INT) AS a, CAST(4 AS INT) AS b" in flat(got["result"]["sql"])


def test_nested_ctes_and_derived_tables_are_steps_of_their_own():
    got = split("WITH outer_cte AS (WITH deep AS (SELECT 1 AS x) SELECT * FROM deep)\n"
                "SELECT * FROM outer_cte o JOIN (SELECT x FROM outer_cte) AS d ON d.x = o.x")
    assert list(got) == ["outer_cte/deep", "outer_cte", "from/d", "result"]
    assert got["outer_cte/deep"]["parent"] == "outer_cte"
    assert flat(got["from/d"]["sql"]).endswith("SELECT * FROM ( SELECT x FROM outer_cte ) AS step")


def test_correlated_subqueries_are_not_steps():
    got = split("SELECT * FROM a.b.t WHERE EXISTS (SELECT 1 FROM a.b.u WHERE u.id = t.id) AND x = (SELECT max(x) FROM a.b.w)")
    assert list(got) == ["result"]
    assert [i["name"] for i in got["result"]["inputs"]] == ["a.b.t", "a.b.u", "a.b.w"]


def test_a_cte_that_hides_a_temp_view_is_nested():
    got = split("CREATE TEMP VIEW v AS SELECT 1 AS x; WITH v AS (SELECT x + 1 AS x FROM v) SELECT * FROM v")
    sql = flat(got["v#2"]["sql"])
    assert sql == "WITH v AS ( SELECT 1 AS x ) SELECT * FROM ( WITH v AS ( SELECT x + 1 AS x FROM v ) SELECT * FROM v ) AS step"


def test_recursive_ctes_keep_the_keyword():
    got = split("WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r WHERE n < 5) SELECT * FROM r")
    assert flat(got["r"]["sql"]).startswith("WITH RECURSIVE r(n) AS (")
    assert got["r"]["inputs"] == []


def test_writes_show_their_query_and_later_reads_carry_a_note():
    got = split("CREATE TEMP TABLE t AS SELECT 1 AS x; INSERT INTO t SELECT 2; SELECT * FROM t; DROP TABLE a.b.c;"
                "MERGE INTO a.b.c USING (SELECT 1 AS id) s ON c.id = s.id WHEN MATCHED THEN DELETE")
    assert flat(got["insert t"]["sql"]) == "SELECT * FROM ( SELECT 2 ) AS step"
    assert "without the INSERT in statement 2" in got["result"]["note"]
    assert got["drop table"]["sql"] is None and got["drop table"]["blocked"] == "Focus never runs this statement."
    assert got["merge into/s"]["kind"] == "subquery" and got["merge into"]["sql"] is None and got["merge into"]["name"] == "MERGE INTO a.b.c"


def test_a_with_clause_in_front_of_an_insert():
    got = split("WITH q AS (SELECT 1 AS a) INSERT INTO x.y.z SELECT * FROM q")
    assert list(got) == ["q", "insert x.y.z"]
    assert flat(got["insert x.y.z"]["sql"]) == "WITH q AS ( SELECT 1 AS a ) SELECT * FROM ( SELECT * FROM q ) AS step"


def test_a_table_filled_later_blocks_what_reads_it():
    got = split("CREATE TEMP TABLE t (x INT); INSERT INTO t VALUES (1); SELECT * FROM t")
    assert got["result"]["sql"] is None and "created without a query" in got["result"]["blocked"]


def test_spacing_and_comments_do_not_change_the_key_but_upstream_edits_do():
    key = lambda sql: split(sql)["b"]["key"]
    base = key("WITH a AS (SELECT 1), b AS (SELECT * FROM a) SELECT * FROM b")
    assert key("WITH a AS (\n  SELECT 1 -- one\n), b AS (SELECT *\nFROM a) SELECT * FROM b LIMIT 3") == base
    assert key("WITH a AS (SELECT 2), b AS (SELECT * FROM a) SELECT * FROM b") != base


def test_window_references_are_expanded():
    got = split("WITH a AS (SELECT * FROM {{Query 1}}) SELECT * FROM a", windows={"Query 1": "SELECT 7 AS n"})
    assert "SELECT 7 AS n" in got["a"]["sql"] and "{{" not in got["a"]["sql"]
    assert got["a"]["inputs"] == [{"kind": "window", "id": "window:Query 1", "name": "Query 1"}]
    assert "unknown window" in split("SELECT * FROM {{Nope}}")["result"]["blocked"]


SCRIPT = """DECLARE since DATE DEFAULT date'2026-01-01';
CREATE TEMP VIEW v AS WITH c AS (SELECT a, count(*) AS n FROM x.y.t GROUP BY a) SELECT * FROM c;
WITH p AS (SELECT *, extract(year FROM d) AS y FROM v WHERE d > since), q AS (SELECT p.* FROM p LEFT JOIN (SELECT 1 AS a) z USING (a))
SELECT a, sum(n) FROM q GROUP BY a ORDER BY 2 DESC"""


def test_every_step_of_a_script_parses_as_one_query():
    for step in split(SCRIPT).values():
        assert isinstance(sqlglot.parse_one(step["sql"] + "\nWHERE 1 = 1\nLIMIT 11" if step["kind"] != "variable" else step["sql"], read="databricks"), sqlglot.exp.Query)


@pytest.mark.parametrize("step", range(0, 7))
def test_half_typed_scripts_never_raise(step):
    for n in range(step, len(SCRIPT), 7):
        out = sqlsteps.steps(SCRIPT[:n])
        assert out["error"] is None or isinstance(out["error"], str)


def test_an_open_bracket_names_its_line_and_keeps_earlier_steps():
    out = sqlsteps.steps("SELECT 1;\nWITH a AS (SELECT (2)")
    assert out["error"] == "Unclosed ( on line 2" and [s["id"] for s in out["steps"]] == ["result"]


def test_route_needs_no_connection():
    out = app_module.app.test_client().post("/api/sql/steps", json={"sql": "WITH a AS (SELECT 1) SELECT * FROM a"}, base_url="http://localhost")
    assert out.status_code == 200 and [s["id"] for s in out.get_json()["steps"]] == ["a", "result"]
