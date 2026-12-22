"""Splits a SQL script into steps that can each be previewed on their own, for the Focus tab.

A step is a CTE, a derived table in FROM or JOIN, a temp view, a temp table, a variable, the source query of a write, or a
statement's final result. Each gets a self-contained SELECT, so sampling one never runs the script's own DDL or DML and needs no
session: the definitions a step needs (earlier CTEs, temp views, temp tables) go in front of it in a WITH clause, and variables
are replaced by their expressions.

It works on tokens, not on a syntax tree. The SQL is cut out of the script as written, positions are exact, and a half-typed
script or syntax sqlglot does not know still splits.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Callable, Iterable

import sqlglot
from sqlglot.tokens import TokenType as T

from . import sqltools

QUERY_START = {T.SELECT, T.WITH, T.FROM, T.VALUES, T.TABLE}
# Ends the FROM clause of a query at the same bracket depth: a comma after one of these does not name another table.
_CLAUSE_END = {T.WHERE, T.GROUP_BY, T.HAVING, T.QUALIFY, T.ORDER_BY, T.CLUSTER_BY, T.DISTRIBUTE_BY, T.SORT_BY, T.LIMIT, T.OFFSET,
               T.WINDOW, T.UNION, T.INTERSECT, T.EXCEPT, T.PIPE_GT}
_NOT_AN_ALIAS = _CLAUSE_END | {T.ON, T.USING, T.JOIN, T.LEFT, T.RIGHT, T.FULL, T.INNER, T.CROSS, T.NATURAL, T.OUTER, T.SEMI, T.ANTI,
                               T.LATERAL, T.COMMA, T.R_PAREN, T.L_PAREN, T.SEMICOLON, T.PIVOT, T.UNPIVOT, T.TABLE_SAMPLE, T.WHEN,
                               T.SELECT, T.DOT, T.STRING, T.NUMBER}
_VARIABLE_WORDS = {"VAR", "VARIABLE"}
MAX_STEPS = 200


class _Unbalanced(ValueError):
    """A bracket without its partner; `offset` is where it is."""

    def __init__(self, offset: int):
        super().__init__("unbalanced")
        self.offset = offset


@dataclass
class _Def:
    """A named query other steps can read: a CTE, or a temp view or temp table of an earlier statement."""
    name: str
    text: str  # `name (cols) AS (query)`, with variables replaced
    words: set[str]  # every identifier in it, lowercase: what it may read
    step: str
    recursive: bool = False


@dataclass
class _Step:
    id: str
    kind: str  # cte, subquery, temp_view, temp_table, variable, write, result, other
    name: str
    start: int
    end: int
    name_start: int
    name_end: int
    statement: int
    parent: str | None = None
    inputs: list[dict] = field(default_factory=list)
    sql: str | None = None
    note: str | None = None
    blocked: str | None = None  # why there is no preview


def _digest(sql: str) -> str:
    """A hash of the SQL's tokens, so spacing, line breaks and comments do not count as a change."""
    try:
        text = "\x1f".join(f"{t.token_type.name}:{t.text}" for t in sqlglot.tokenize(sql, read="databricks"))
    except sqlglot.errors.SqlglotError:
        text = sql
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _with(defs: list[_Def], select: str) -> str:
    if not defs:
        return select
    keyword = "WITH RECURSIVE" if any(d.recursive for d in defs) else "WITH"
    return f"{keyword} " + ",\n".join(d.text for d in defs) + f"\n{select}"


def _assemble(levels: list[list[_Def]], select: str, words: set[str]) -> tuple[str, list[_Def]]:
    """`select` with the definitions it needs in front of it, and those definitions. `levels` go from the outermost scope in.

    Levels share one WITH clause unless a name repeats. An inner definition then hides the outer one, which only nesting says."""
    needed, used = [], set(words)
    for level in reversed(levels):
        kept: list[_Def] = []
        for d in reversed(level):
            if d.name.lower() in used:
                kept.insert(0, d)
                used |= d.words
        needed.insert(0, kept)
    needed = [lv for lv in needed if lv]
    flat = [d for lv in needed for d in lv]
    if len({d.name.lower() for d in flat}) == len(flat):
        return _with(flat, select), flat
    sql = _with(needed[-1], select)
    for level in reversed(needed[:-1]):
        sql = _with(level, f"SELECT * FROM (\n{sql}\n) AS step")
    return sql, flat


class _Script:
    """One pass over the script's tokens. `steps` fills up in the order the parts are evaluated."""

    def __init__(self, sql: str, known_columns: Callable[[str], Iterable[str] | None] | None):
        self.sql = sql
        self.refs = {start: (end, title) for start, end, title in sqltools._find_refs(sql)}
        masked = sql
        for start, (end, _) in self.refs.items():  # {{title}} becomes one word of the same length, so offsets hold
            masked = masked[:start] + "_" * (end - start) + masked[end:]
        self.toks = sqlglot.tokenize(masked, read="databricks")
        self.steps: list[_Step] = []
        self.tables: dict[str, dict] = {}
        self.marks: list[dict] = []  # where the script names a step, a table or a window
        self.env: list[_Def] = []  # temp views and temp tables so far
        self.vars: dict[str, tuple[str, set[str], str, str | None]] = {}  # name -> (expression, words, step id, declared type)
        self.opaque: dict[str, str] = {}  # temp tables whose rows no SELECT in the script gives
        self.changed: dict[str, str] = {}  # what a statement before this one writes to -> what it does
        self.table_words: set[int] = set()  # tokens that name a table, so they are never a variable
        self.items: set[int] = set()  # tokens that are a whole SELECT item
        self.ids: dict[str, int] = {}
        self.known_columns = known_columns
        # Names given with AS anywhere: a word like one of these may be a column, so it is not taken for a variable.
        self.aliases = {t.text.lower() for a, b, t in zip(self.toks, self.toks[1:], self.toks[2:])
                        if b.token_type == T.ALIAS and a.text.lower() != t.text.lower()}

    # ---- tokens
    def type(self, i: int, end: int | None = None):
        return self.toks[i].token_type if 0 <= i < (len(self.toks) if end is None else end) else None

    def upper(self, i: int) -> str:
        return self.toks[i].text.upper() if 0 <= i < len(self.toks) else ""

    def close(self, i: int, end: int) -> int:
        """The index of the bracket that closes the one at i."""
        depth = 0
        for k in range(i, end):
            if self.toks[k].token_type == T.L_PAREN:
                depth += 1
            elif self.toks[k].token_type == T.R_PAREN:
                depth -= 1
                if depth == 0:
                    return k
        raise _Unbalanced(self.toks[i].start)

    def is_name(self, i: int, end: int) -> bool:
        """Any word can name a table or a CTE (many keywords are allowed as names), but not punctuation or a clause."""
        if not 0 <= i < end:
            return False
        t = self.toks[i]
        return t.token_type == T.IDENTIFIER or (t.token_type not in _NOT_AN_ALIAS and (t.text[:1].isalpha() or t.text[:1] == "_"))

    def dotted(self, i: int, end: int) -> int:
        """The index just past the dotted name at i."""
        k = i + 1
        while self.type(k, end) == T.DOT and k + 1 < end:
            k += 2
        return k

    def query_at(self, i: int, end: int) -> bool:
        while self.type(i, end) == T.L_PAREN:
            i += 1
        return self.type(i, end) in QUERY_START

    def words(self, i: int, end: int) -> set[str]:
        out = set()
        for k in range(i, end):
            word = self.toks[k].text.lower()
            out.add(word)
            if word in self.vars:
                out |= self.vars[word][1]
        return out

    def raw(self, i: int, end: int) -> str:
        return self.sql[self.toks[i].start:self.toks[end - 1].end + 1] if end > i else ""

    def _variable_at(self, k: int) -> tuple[int, str] | None:
        """(first token, name) when token k is a use of a script variable, counting a session. or system.session. in front."""
        name = self.toks[k].text.lower()
        if name not in self.vars or self.type(k + 1) in (T.DOT, T.L_PAREN):
            return None
        if self.type(k - 1) == T.DOT:
            if self.upper(k - 2) != "SESSION":
                return None  # a column of something
            return (k - 4 if self.type(k - 3) == T.DOT and self.upper(k - 4) == "SYSTEM" else k - 2), name
        if k in self.table_words or self.type(k - 1) == T.ALIAS or self.type(k - 1) == T.COLON or name in self.aliases:
            return None
        return k, name

    def text(self, i: int, end: int) -> str:
        """The script's own text for tokens [i, end), with each variable replaced by its expression."""
        if end <= i:
            return ""
        out, pos = [], self.toks[i].start
        for k in range(i, end):
            found = self._variable_at(k) if self.vars else None
            if found and found[0] >= i:
                first, name = found
                out.append(self.sql[pos:self.toks[first].start])
                out.append(self.vars[name][0] + (f" AS {self.raw(k, k + 1)}" if first in self.items else ""))
                pos = self.toks[k].end + 1
        return "".join(out) + self.sql[pos:self.toks[end - 1].end + 1]

    # ---- steps
    def new_id(self, path: str) -> str:
        n = self.ids[path] = self.ids.get(path, 0) + 1
        return path if n == 1 else f"{path}#{n}"

    def add(self, kind, name, i, end, name_at, stmt, parent=None, path=None, name_end=None) -> _Step:
        a, b = self.toks[name_at], self.toks[(name_end or name_at + 1) - 1]
        step = _Step(self.new_id(path or name.lower()), kind, name, self.toks[i].start, self.toks[end - 1].end + 1, a.start, b.end + 1, stmt, parent)
        return step

    def finish(self, step: _Step, levels: list[list[_Def]], select: str, words: set[str]) -> None:
        """Gives the step its SQL, and the notes that come with what it reads."""
        reads = {x["name"].lower() for x in step.inputs}
        sql, used = _assemble([self.env, *levels], select, words)
        by_id = {s.id: s for s in self.steps}
        for d in used:
            reads |= {d.name.lower()} | {x["name"].lower() for x in (by_id[d.step].inputs if d.step in by_id else ())}
        for name in sorted(reads):
            if name in self.opaque and not any(d.name.lower() == name for d in used):
                step.blocked = self.opaque[name]
            elif name in self.changed:
                step.note = self.changed[name]
        step.sql = None if step.blocked else sql
        self.steps.append(step)

    def link(self, step: _Step, entry: dict) -> None:
        if not any(x["kind"] == entry["kind"] and x["id"] == entry["id"] for x in step.inputs):
            step.inputs.append(entry)

    def table_ref(self, i: int, end: int, levels: list[list[_Def]], owner: _Step) -> int:
        """Records the table, CTE or window named at token i as an input of `owner`. Returns the index past the name."""
        after = self.dotted(i, end)
        if self.type(after, end) == T.L_PAREN:
            return after  # a table function: range(10), read_files(...)
        self.table_words.update(range(i, after))
        start, stop = self.toks[i].start, self.toks[after - 1].end + 1
        if start in self.refs:
            title = self.refs[start][1]
            entry = {"kind": "window", "id": f"window:{title}", "name": title}
        else:
            name = ".".join(self.toks[k].text for k in range(i, after, 2))
            hit = None
            if after == i + 1:
                hit = next((d for lv in reversed([self.env, *levels]) for d in reversed(lv) if d.name.lower() == name.lower()), None)
            if hit:
                entry = {"kind": "step", "id": hit.step, "name": hit.name}
            else:
                entry = {"kind": "table", "id": f"table:{name.lower()}", "name": name}
                if name.lower() not in self.opaque:
                    self.tables.setdefault(entry["id"], {"id": entry["id"], "name": name, "sql": f"SELECT * FROM {self.sql[start:stop]}"})
        self.link(owner, entry)
        self.marks.append({"from": start, "to": stop, "id": entry["id"]})
        return after

    def ctes(self, i: int, end: int, levels, owner: _Step, stmt: int, prefix: str, make: bool) -> tuple[int, list[_Def]]:
        """Reads the WITH clause at token i. Returns the index of the query after it, and the CTEs."""
        recursive = self.type(i + 1, end) == T.RECURSIVE
        i += 2 if recursive else 1
        level: list[_Def] = []
        while self.is_name(i, end):
            name_at, name = i, self.toks[i].text
            i += 1
            head_end = i
            if self.type(i, end) == T.L_PAREN:  # column names, or the query itself when AS was left out
                if not self.query_at(i + 1, end):
                    i = head_end = self.close(i, end) + 1
            while i < end and self.toks[i].token_type not in (T.L_PAREN, T.COMMA):
                i += 1  # MAX RECURSION LEVEL n, AS, MATERIALIZED
            if self.type(i, end) != T.L_PAREN:
                break
            close = self.close(i, end)
            step = self.add("cte", name, name_at, close + 1, name_at, stmt, owner.id if prefix else None, f"{prefix}{name.lower()}")
            itself = _Def(name, "", set(), step.id, True)
            inner = [*levels, [*level, itself] if recursive else level]
            first, own = self.query(i + 1, close, inner, step, stmt, f"{step.id}/", make)
            step.inputs = [x for x in step.inputs if x["id"] != step.id]
            words = self.words(i + 1, close)
            loops = recursive and name.lower() in words
            text = f"{self.raw(name_at, head_end)} {self.raw(head_end, i) or 'AS'} (\n{self.text(i + 1, close)}\n)"
            level = [*level, _Def(name, text, words, step.id, loops)]
            if make:
                self.finish(step, [*levels, level], f"SELECT * FROM {self.raw(name_at, name_at + 1)}", {name.lower()})
            i = close + 1
            if self.type(i, end) != T.COMMA:
                break
            i += 1
        return i, level

    def query(self, i: int, end: int, levels, owner: _Step, stmt: int, prefix: str, make: bool = True) -> tuple[int, list[_Def]]:
        """Reads the query in tokens [i, end): its CTEs and derived tables become steps and what it reads becomes `owner.inputs`.
        Returns the index of its main part, past any WITH clause, and its own CTEs."""
        level: list[_Def] = []
        if self.type(i, end) == T.WITH:
            i, level = self.ctes(i, end, levels, owner, stmt, prefix, make)
        self.scan(i, end, [*levels, level], owner, stmt, prefix, make, self.query_at(i, end) or self.type(i, end) in (T.INSERT, T.MERGE))
        return i, level

    def scan(self, i: int, end: int, levels, owner: _Step, stmt: int, prefix: str, make: bool, is_query: bool, expect: bool = False) -> None:
        """Walks one bracket depth of tokens [i, end), following brackets with a call of its own."""
        in_from, merge, selecting = expect, self.type(i, end) == T.MERGE, False
        while i < end:
            kind = self.type(i)
            if kind == T.L_PAREN:
                close = self.close(i, end)
                if expect and self.type(i + 1, close) in QUERY_START:
                    self.derived(i, close, end, levels, owner, stmt, prefix, make)
                elif expect:  # FROM (a JOIN b ON ...), or a query in more brackets
                    self.scan(i + 1, close, levels, owner, stmt, prefix, make, True, expect=True)
                elif self.query_at(i + 1, close):  # a scalar, IN or EXISTS subquery: it may use the row around it, so it is not a step
                    self.query(i + 1, close, levels, owner, stmt, prefix, make=is_query and not in_from and not selecting and self.type(i - 1) in (None, T.UNION, T.EXCEPT, T.INTERSECT, T.ALL))
                else:
                    self.scan(i + 1, close, levels, owner, stmt, prefix, False, False)
                expect = False
                i = close + 1
                continue
            if kind == T.SELECT:
                in_from, expect, selecting = False, False, True
            elif kind == T.FROM and is_query and self.type(i - 1) != T.DISTINCT:
                in_from, expect, selecting = True, True, False
            elif kind == T.JOIN or (kind == T.USING and merge):
                in_from, expect = True, True
            elif kind == T.COMMA and in_from:
                expect = True
            elif kind in _CLAUSE_END:
                in_from, expect, selecting = False, False, False
            elif kind == T.LATERAL:
                expect = False
                if self.type(i + 1, end) == T.VIEW:
                    in_from = False
                elif self.type(i + 1, end) == T.L_PAREN:  # a lateral subquery reads the row beside it, so it has no result of its own
                    close = self.close(i + 1, end)
                    self.query(i + 2, close, levels, owner, stmt, prefix, make=False)
                    i = close + 1
                    continue
            elif expect and self.is_name(i, end):
                i = self.table_ref(i, end, levels, owner)
                expect = False
                continue
            elif selecting and self.type(i - 1) in (T.SELECT, T.COMMA, T.DISTINCT, T.DOT) and self.type(i + 1, end) in (None, T.COMMA, T.FROM):
                first = i
                while self.type(first - 1) == T.DOT:
                    first -= 2
                if self.type(first - 1) in (T.SELECT, T.COMMA, T.DISTINCT):
                    self.items.add(first)
            i += 1

    def derived(self, i: int, close: int, end: int, levels, owner: _Step, stmt: int, prefix: str, make: bool) -> None:
        """A query in brackets in FROM or JOIN: a step of its own, named by its alias."""
        k = close + 1
        if self.type(k, end) == T.ALIAS:
            k += 1
        alias = k if self.is_name(k, end) else None
        name = self.toks[alias].text if alias is not None else "subquery"
        step = self.add("subquery", name, i, close + 1, i if alias is None else alias, stmt, owner.id, f"{prefix or 'from/'}{name.lower()}")
        self.query(i + 1, close, levels, step, stmt, f"{step.id}/", make)
        if not make:
            for x in step.inputs:
                self.link(owner, x)
            return
        self.finish(step, levels, f"SELECT * FROM (\n{self.text(i + 1, close)}\n) AS step", self.words(i + 1, close))
        self.link(owner, {"kind": "step", "id": step.id, "name": name})

    # ---- statements
    def statement(self, i: int, end: int, stmt: int) -> None:
        kind = self.type(i)
        if kind == T.CREATE:
            return self.create(i, end, stmt)
        if kind == T.DECLARE:
            return self.declare(i, end, stmt)
        if kind == T.SET and self.upper(i + 1) in _VARIABLE_WORDS:
            return self.set_variable(i, end, stmt)
        if kind == T.INSERT:
            return self.insert(i, i, end, stmt, [])
        if kind in QUERY_START or kind == T.L_PAREN:
            return self.result(i, end, stmt)
        name = " ".join(self.upper(k) for k in range(i, min(i + 2, end)) if self.toks[k].text[:1].isalpha())
        step = self.add("other", name or "statement", i, end, i, stmt)
        self.scan(i, end, [], step, stmt, f"{step.id}/", True, kind == T.MERGE)
        if kind == T.USE:
            step.blocked = "USE does not carry over to the samples, so write full table names."
        else:
            step.blocked = "Focus never runs this statement."
            if kind == T.MERGE or kind in (T.DELETE, T.UPDATE):
                k = i + 1
                while k < end and self.type(k) in (T.INTO, T.FROM):
                    k += 1
                if self.is_name(k, end):
                    after = self.dotted(k, end)
                    step.name = self.raw(i, after)
                    self.writes(k, after, self.upper(i), stmt)
        self.steps.append(step)

    def result(self, i: int, end: int, stmt: int) -> None:
        step = self.add("result", "Result", i, end, i, stmt)
        main, level = self.query(i, end, [], step, stmt, "")
        if self.type(main, end) == T.INSERT:  # WITH ... INSERT INTO t SELECT ...
            self.ids[step.id.split("#")[0]] -= 1
            return self.insert(i, main, end, stmt, level, step.inputs)
        if main >= end:
            step.blocked = "There is no query after the WITH clause yet."
        else:
            step.name_start, step.name_end = self.toks[main].start, self.toks[main].end + 1
        self.finish(step, [level], f"SELECT * FROM (\n{self.text(main, end)}\n) AS step", self.words(main, end))

    def name_and_columns(self, i: int, end: int) -> tuple[int, list[str]]:
        """(index past a dotted name and its column list, the column names) for `t (a INT, b)`."""
        k = self.dotted(i, end)
        columns = []
        if self.type(k, end) == T.L_PAREN and not self.query_at(k + 1, end):
            close, depth, start = self.close(k, end), 0, True
            for c in range(k + 1, close):
                kind = self.type(c)
                if start:
                    columns.append(self.raw(c, c + 1))
                start = kind == T.COMMA and depth == 0
                depth += {T.L_PAREN: 1, T.LT: 1, T.R_PAREN: -1, T.GT: -1}.get(kind, 0)
            k = close + 1
        return k, columns

    def writes(self, i: int, after: int, verb: str, stmt: int) -> None:
        name = ".".join(self.toks[k].text for k in range(i, after, 2)).lower()
        self.changed[name] = f"Reads {name} without the {verb} in statement {stmt + 1}, which Focus does not run."

    def insert(self, start: int, i: int, end: int, stmt: int, level: list[_Def], inputs=None) -> None:
        k = i + 1
        while k < end and self.type(k) in (T.INTO, T.OVERWRITE, T.TABLE):
            k += 1
        name_at, after = k, self.dotted(k, end) if k < end else k
        name = ".".join(self.toks[x].text for x in range(name_at, after, 2)) or "INSERT"
        while after < end and not (self.type(after) in QUERY_START and self.type(after) != T.TABLE):
            after = self.close(after, end) + 1 if self.type(after) == T.L_PAREN and not self.query_at(after + 1, end) else after + 1
        named = name_at < end
        step = self.add("write", f"INSERT INTO {name}", start, end, name_at if named else i, stmt, path=f"insert {name.lower()}",
                        name_end=self.dotted(name_at, end) if named else None)
        if after >= end:
            step.blocked = "There is no query to preview yet."
            self.steps.append(step)
            return
        step.inputs = inputs or []
        main, own = self.query(after, end, [level], step, stmt, f"{step.id}/") if inputs is None else (after, [])
        self.finish(step, [level, own], f"SELECT * FROM (\n{self.text(main, end)}\n) AS step", self.words(main, end))
        if named:
            self.writes(name_at, self.dotted(name_at, end), "INSERT", stmt)

    def create(self, i: int, end: int, stmt: int) -> None:
        k, flags = i + 1, set()
        while k < end and self.type(k) not in (T.TABLE, T.VIEW) and self.upper(k) not in ("FUNCTION", "SCHEMA", "CATALOG", "PROCEDURE"):
            flags.add(self.upper(k))
            k += 1
        relation = self.type(k, end) in (T.TABLE, T.VIEW)
        is_view = self.type(k, end) == T.VIEW
        k += 1
        if self.upper(k) == "IF":
            k += 3
        name_at = k
        if not relation or not self.is_name(k, end):
            step = self.add("other", f"CREATE {self.upper(name_at - 1)}".strip(), i, end, i, stmt)
            step.blocked = "Focus never runs this statement."
            self.steps.append(step)
            return
        name_end = self.dotted(k, end)
        name = ".".join(self.toks[x].text for x in range(k, name_end, 2))
        k, columns = self.name_and_columns(k, end)
        while k < end and not (self.type(k) == T.ALIAS and self.query_at(k + 1, end)):
            k = self.close(k, end) + 1 if self.type(k) == T.L_PAREN else k + 1
        temp = bool(flags & {"TEMP", "TEMPORARY"}) and name_end == name_at + 1
        kind = ("temp_view" if is_view else "temp_table") if temp else "write"
        step = self.add(kind, name if temp else f"CREATE {'VIEW' if is_view else 'TABLE'} {name}", i, end, name_at, stmt, path=name.lower(), name_end=name_end)
        key = name.lower()
        if k >= end:
            step.blocked = f"{name} is created without a query, so there is nothing to preview."
            if temp:
                self.opaque[key] = f"Reads {name}, which is created without a query. Its rows come from statements Focus does not run."
            self.steps.append(step)
            return
        first = k + 1
        main, level = self.query(first, end, [], step, stmt, f"{step.id}/")
        words = self.words(first, end)
        if not temp:
            self.finish(step, [level], f"SELECT * FROM (\n{self.text(main, end)}\n) AS step", self.words(main, end))
            self.writes(name_at, name_end, "CREATE", stmt)
            return
        quoted = self.raw(name_at, name_end)
        head = f"{quoted} ({', '.join(columns)})" if columns else quoted
        entry = _Def(name, f"{head} AS (\n{self.text(first, end)}\n)", words, step.id)
        old = next((d for d in self.env if d.name.lower() == key), None)
        if old and key in words:
            step.blocked = f"{name} is built from an earlier {name}, which one SELECT cannot say."
            self.opaque[key] = step.blocked
        self.env = [d for d in self.env if d.name.lower() != key]
        if step.blocked:
            self.steps.append(step)
            return
        self.opaque.pop(key, None)
        self.changed.pop(key, None)
        self.finish(step, [[entry]], f"SELECT * FROM {quoted}", {key})
        self.env = [*self.env, entry]

    def variable(self, name_at: int, i: int, end: int, stmt: int, expression: str, words: set[str], span: tuple[int, int] | None, declared: str | None) -> None:
        name = self.toks[name_at].text
        step = self.add("variable", name, i, end, name_at, stmt, path=name.lower())
        if span:
            self.scan(*span, [], step, stmt, f"{step.id}/", False, False)
        self.finish(step, [], f"SELECT {expression} AS {self.raw(name_at, name_at + 1)}", words)
        self.vars[name.lower()] = (expression, words, step.id, declared)

    def declare(self, i: int, end: int, stmt: int) -> None:
        k = i + 1
        if self.type(k) == T.OR:
            k += 2
        if self.upper(k) in _VARIABLE_WORDS and self.type(k + 1, end) not in (None, T.DEFAULT, T.EQ):
            k += 1
        names = [k]
        while self.type(k + 1, end) == T.COMMA:
            k += 2
            names.append(k)
        k += 1
        type_from = k
        while k < end and self.type(k) not in (T.DEFAULT, T.EQ):
            k += 1
        declared = self.raw(type_from, k) or None
        value = self.text(k + 1, end) if k + 1 < end else "NULL"
        expression = f"CAST({value} AS {declared})" if declared else f"({value})"
        for at in names:
            if at < end:
                self.variable(at, i, end, stmt, expression, self.words(k + 1, end), (k + 1, end) if k + 1 < end else None, declared)

    def set_variable(self, i: int, end: int, stmt: int) -> None:
        k = i + 2
        targets, several = [], self.type(k, end) == T.L_PAREN
        while k < end and self.type(k) != T.EQ:
            if self.type(k + 1, end) in (T.COMMA, T.R_PAREN, T.EQ) and self.is_name(k, end):
                targets.append(k)
            k += 1
        if not targets or k + 1 >= end:
            step = self.add("other", "SET VAR", i, end, i, stmt)
            step.blocked = "There is no value to preview yet."
            self.steps.append(step)
            return
        if not several and self.type(k + 1) != T.L_PAREN and T.COMMA in self._top_level(k + 1, end):  # SET VAR a = 1, b = 2
            return self._set_list(i, end, stmt)
        value, words = self.text(k + 1, end), self.words(k + 1, end)
        for n, at in enumerate(targets):
            declared = self.vars.get(self.toks[at].text.lower(), (None,) * 4)[3]
            one = value
            if several:
                inner = value.strip()
                names = ", ".join(f"c{x + 1}" for x in range(len(targets)))
                one = f"(SELECT c{n + 1} FROM {inner} AS v({names}))"
            self.variable(at, i, end, stmt, f"CAST({one} AS {declared})" if declared else f"({one})", words, (k + 1, end), declared)

    def _top_level(self, i: int, end: int) -> set:
        kinds = set()
        while i < end:
            kinds.add(self.type(i))
            i = self.close(i, end) + 1 if self.type(i) == T.L_PAREN else i + 1
        return kinds

    def _set_list(self, i: int, end: int, stmt: int) -> None:
        """SET VAR a = 1, b = 2: each value is computed from the values before the statement."""
        k, pending = i + 2, []
        while k < end:
            at = self.dotted(k, end) - 1
            start = stop = at + 2
            while stop < end and self.type(stop) != T.COMMA:
                stop = self.close(stop, end) + 1 if self.type(stop) == T.L_PAREN else stop + 1
            if start >= end:
                break
            declared = self.vars.get(self.toks[at].text.lower(), (None,) * 4)[3]
            value = self.text(start, stop)
            pending.append((at, f"CAST({value} AS {declared})" if declared else f"({value})", self.words(start, stop), (start, stop), declared))
            k = stop + 1
        for at, expression, words, span, declared in pending:
            self.variable(at, i, end, stmt, expression, words, span, declared)

    def hide_column_names(self) -> None:
        """A column wins over a variable of the same name, so names that are columns of the tables read are not replaced."""
        if self.known_columns is None or not any(t.token_type == T.DECLARE for t in self.toks):
            return
        seen = set()
        for i, tok in enumerate(self.toks):
            if tok.token_type in (T.FROM, T.JOIN, T.COMMA) and self.is_name(i + 1, len(self.toks)):
                after = self.dotted(i + 1, len(self.toks))
                if after - i > 5:
                    seen.add(".".join(self.toks[k].text for k in range(i + 1, after, 2)))
        for name in seen:
            self.aliases |= {c.lower() for c in self.known_columns(name) or ()}

    def run(self) -> None:
        self.hide_column_names()
        i, stmt, n = 0, 0, len(self.toks)
        while i < n:
            if self.type(i) == T.SEMICOLON:
                i += 1
                continue
            end, depth = i, 0
            script = self.upper(i) == "BEGIN"
            while end < n and (script or depth > 0 or self.type(end) != T.SEMICOLON):
                depth += {T.L_PAREN: 1, T.R_PAREN: -1}.get(self.type(end), 0)
                end += 1
            if script:
                step = self.add("other", "BEGIN", i, end, i, stmt)
                step.blocked = "Focus does not look inside BEGIN ... END blocks."
                self.steps.append(step)
            else:
                self.statement(i, end, stmt)
            i, stmt = end, stmt + 1
            if len(self.steps) > MAX_STEPS:
                raise ValueError(f"Focus shows at most {MAX_STEPS} steps.")


def _utf16(sql: str) -> Callable[[int], int]:
    """Python counts characters and JavaScript counts UTF-16 units. They differ after an emoji."""
    if all(ord(c) < 0x10000 for c in sql):
        return lambda i: i
    at, table = 0, []
    for c in sql:
        table.append(at)
        at += 2 if ord(c) > 0xFFFF else 1
    table.append(at)
    return lambda i: table[min(i, len(sql))]


def steps(sql: str, windows: dict[str, str] | None = None, known_columns: Callable[[str], Iterable[str] | None] | None = None) -> dict:
    """The steps of a script: {"steps", "tables", "marks", "error"}. Offsets are UTF-16, as the page counts them.

    `windows` maps canvas window titles to SQL, for {{title}} references. `known_columns(table)` gives a table's column names when
    they are already known, to tell a column from a variable. With a syntax problem, `error` says where and `steps` holds what comes before it."""
    at = _utf16(sql)
    script, error = None, None
    try:
        script = _Script(sql, known_columns)
        script.run()
    except _Unbalanced as e:
        error = f"Unclosed ( on line {sql.count(chr(10), 0, e.offset) + 1}"
    except RecursionError:
        error = "This SQL is nested too deeply to split."
    except (ValueError, sqlglot.errors.SqlglotError) as e:
        error = str(e).splitlines()[0]
        if "tokeniz" in error:
            error = "A string, name or comment is not closed yet."
    if script is None:
        return {"steps": [], "tables": [], "marks": [], "error": error}

    def runnable(text: str | None) -> tuple[str | None, str | None]:
        if text is None or "{{" not in text:
            return text, None
        try:
            return sqltools.expand_refs(text, windows or {}), None
        except ValueError as e:
            return None, str(e)

    out = []
    for s in script.steps:
        text, problem = runnable(s.sql)
        out.append({"id": s.id, "kind": s.kind, "name": s.name, "from": at(s.start), "to": at(s.end), "name_from": at(s.name_start),
                    "name_to": at(s.name_end), "statement": s.statement, "parent": s.parent, "inputs": s.inputs, "sql": text,
                    "key": _digest(text) if text else None, "note": s.note, "blocked": s.blocked or problem})
    tables = []
    windows_read = {x["id"]: x["name"] for s in script.steps for x in s.inputs if x["kind"] == "window"}
    for t in [*script.tables.values(), *({"id": i, "name": n, "sql": f"SELECT * FROM {{{{{n}}}}}"} for i, n in windows_read.items())]:
        text, problem = runnable(t["sql"])
        tables.append({**t, "sql": text, "key": _digest(text) if text else None, "blocked": problem})
    marks = [{**m, "from": at(m["from"]), "to": at(m["to"])} for m in script.marks]
    return {"steps": out, "tables": tables, "marks": marks, "error": error}
