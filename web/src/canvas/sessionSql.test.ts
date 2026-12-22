import { describe, expect, it } from 'vitest'
import { needsSession, refusal } from './sessionSql'

describe('needsSession', () => {
  it.each([
    'DECLARE OR REPLACE VARIABLE v INT DEFAULT 5', 'SET VAR v = 7', "SET TIME ZONE 'Asia/Tokyo'", 'RESET ALL', 'use catalog samples', 'USE a.b',
    'CREATE TEMP VIEW t AS SELECT 1', 'create or replace temporary view t as select 1', 'CREATE TEMPORARY TABLE t (a INT)',
    'CREATE OR REPLACE GLOBAL TEMPORARY VIEW t AS SELECT 1', 'CREATE TEMPORARY FUNCTION f() RETURNS INT RETURN 1',
    "EXECUTE IMMEDIATE 'SET VAR v = 1'", 'CALL p()', 'BEGIN SELECT 1; END', 'l: BEGIN SELECT 1; END l', '-- note\n/* x */ use schema s',
  ])('%s', (sql) => expect(needsSession(sql)).toBe(true))

  it.each([
    'SELECT 1', 'WITH a AS (SELECT 1) SELECT * FROM a', 'UPDATE t SET a = 1', 'INSERT INTO t VALUES (1)', 'CREATE TABLE temp (a INT)',
    'CREATE OR REPLACE VIEW temporary AS SELECT 1', 'SHOW TABLES', 'EXPLAIN SELECT 1', "SELECT 'use'", '', '-- use x',
  ])('not %s', (sql) => expect(needsSession(sql)).toBe(false))
})

describe('refusal', () => {
  it.each(['BEGIN TRANSACTION', 'begin', 'START TRANSACTION', 'BEGIN WORK', 'SET AUTOCOMMIT = FALSE'])('%s', (sql) => {
    expect(refusal(sql)).toMatch(/BEGIN ATOMIC/)
  })
  it.each(['BEGIN ATOMIC SELECT 1; END', 'BEGIN SELECT 1; END', 'COMMIT', 'ROLLBACK', 'SELECT 1', 'SET VAR autocommit = 1'])('not %s', (sql) => {
    expect(refusal(sql)).toBeNull()
  })
})
