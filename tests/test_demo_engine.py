"""Demo mode's SQLite engine: queries with CTEs are really evaluated, and what it cannot run is refused."""
import pytest

from databricks_explore import demo, demo_engine


def run(sql):
    return demo_engine.run(sql, demo.TABLES, demo.table_rows)


def test_a_cte_and_its_count_agree():
    cte = "WITH big AS (SELECT order_id, amount FROM demo.sales.orders WHERE amount > 200)"
    cols, rows = run(f"{cte} SELECT * FROM big")
    assert cols == [("order_id", "bigint"), ("amount", "decimal(12, 2)")]
    assert rows and all(float(r[1]) > 200 for r in rows)
    assert run(f"{cte} SELECT count(*) AS n FROM big")[1] == [[str(len(rows))]]


def test_window_functions_dates_and_group_by():
    _, rows = run("WITH m AS (SELECT date_trunc('month', order_date) AS month, count(*) AS n FROM demo.sales.orders WHERE order_date IS NOT NULL GROUP BY 1) "
                  "SELECT month, n, rank() OVER (ORDER BY n DESC) AS place FROM m QUALIFY place = 1")
    assert len(rows) >= 1 and rows[0][0].endswith("-01") and rows[0][2] == "1"


@pytest.mark.parametrize("sql, message", [
    ("SELECT * FROM (SELECT * FROM demo.sales.nope) x", "TABLE_OR_VIEW_NOT_FOUND"),
    ("WITH a AS (SELECT nope FROM demo.sales.orders) SELECT * FROM a", "UNRESOLVED_COLUMN"),
    ("DROP TABLE demo.sales.orders", "only runs queries"),
])
def test_what_it_cannot_run_is_refused(sql, message):
    with pytest.raises(demo_engine.CannotRun, match=message):
        run(sql)


def test_the_demo_warehouse_uses_it_for_ctes():
    with pytest.raises(demo.DemoError, match="UNRESOLVED_COLUMN"):
        demo.result_for("WITH a AS (SELECT nope FROM demo.sales.orders) SELECT * FROM a")
    cols, rows = demo.result_for("SELECT CAST(100 AS DECIMAL(10,2)) AS low")
    assert [c["name"] for c in cols] == ["low"] and rows == [["100.00"]]
