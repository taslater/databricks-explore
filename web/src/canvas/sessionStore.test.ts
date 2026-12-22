import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/client'
import { useCanvasStore } from '../store/canvasStore'
import { useUiStore } from '../store/uiStore'
import { submitStatement, useRunStore } from './runState'
import { resetSession, sessionCanvasDeleted, sessionFor, useSessionStore } from './sessionStore'

vi.mock('../api/client', () => ({
  submitQueryAsync: vi.fn(),
  cancelQuery: vi.fn(() => Promise.resolve({})),
  openSqlSession: vi.fn(),
  closeSqlSession: vi.fn(() => Promise.resolve({})),
}))

const open = (canvasName: string | null) => useCanvasStore.getState().loadState({ canvasName, viewport: { x: 0, y: 0, zoom: 1 }, windows: [] })
const flush = () => new Promise((r) => setTimeout(r, 0))
const run = async (sql: string, id = 'w1') => {
  submitStatement(id, useRunStore.getState().begin(id, [sql]), { sql })
  await flush()
}
const sent = () => vi.mocked(api.submitQueryAsync).mock.calls.map(([b]) => b.session_id)

beforeEach(() => {
  let n = 0
  vi.mocked(api.openSqlSession).mockReset().mockImplementation(() => Promise.resolve({ session_id: `s${++n}` }))
  vi.mocked(api.submitQueryAsync).mockReset().mockResolvedValue({ statement_id: 'st' })
  vi.mocked(api.closeSqlSession).mockClear()
  useUiStore.setState({ connectedProfile: 'p', warehouseId: 'wh' })
  open('c')
  useSessionStore.setState({ ids: {}, warning: null })
})

describe('the session of a canvas', () => {
  it('opens with the first statement that needs one, and every later statement uses it', async () => {
    await run('SELECT 1')
    expect(api.openSqlSession).not.toHaveBeenCalled()
    await run('DECLARE v INT')
    await run('SELECT v', 'w2')
    expect(sent()).toEqual([undefined, 's1', 's1'])
  })

  it('is shared by windows that start together', async () => {
    const [a, b] = await Promise.all([sessionFor('USE a.b'), sessionFor('SELECT 1')])
    expect([a, b]).toEqual(['s1', 's1'])
    expect(api.openSqlSession).toHaveBeenCalledTimes(1)
  })

  it('belongs to one canvas, warehouse and profile, and is there again on return', async () => {
    await run('USE a.b')
    open('other')
    expect(sessionFor('SELECT 1')).toBeNull()
    open('c')
    expect(sessionFor('SELECT 1')).toBe('s1')
    useUiStore.setState({ warehouseId: 'wh2' })
    expect(sessionFor('SELECT 1')).toBeNull()
    useUiStore.setState({ warehouseId: 'wh', connectedProfile: 'q' })
    expect(sessionFor('SELECT 1')).toBeNull()
  })

  it('follows Save as and rename, and is not found by a new canvas under a deleted name', async () => {
    open(null)
    await run('USE a.b')
    useCanvasStore.getState().setCanvasName('named')
    expect(sessionFor('SELECT 1')).toBe('s1')
    open(null)
    expect(sessionFor('SELECT 1')).toBeNull()
    open('named')
    expect(sessionFor('SELECT 1')).toBe('s1')
    sessionCanvasDeleted('named')
    expect(sessionFor('SELECT 1')).toBeNull()
  })

  it('drops the session of an unnamed canvas when another one is opened', async () => {
    open(null)
    await run('USE a.b')
    open('c')
    open(null)
    expect(sessionFor('SELECT 1')).toBeNull()
  })

  it('reset closes it, and the next statement that needs one opens another', async () => {
    await run('USE a.b')
    resetSession()
    expect(api.closeSqlSession).toHaveBeenCalledWith('s1')
    await run('SELECT 1')
    await run('USE a.b')
    expect(sent()).toEqual(['s1', undefined, 's2'])
  })

  it('reports a session that has ended, does not rerun the statement, and starts over', async () => {
    await run('USE a.b')
    vi.mocked(api.submitQueryAsync).mockRejectedValueOnce(Object.assign(new Error('session has ended'), { status: 409 }))
    await run('SELECT * FROM t')
    expect(useRunStore.getState().runs.w1.submitError).toBe('session has ended')
    expect(api.submitQueryAsync).toHaveBeenCalledTimes(2)
    await run('USE a.b')
    expect(sent()).toEqual(['s1', 's1', 's2'])
  })

  it('runs the statement without a session when none can be opened, and warns until one is', async () => {
    vi.mocked(api.openSqlSession).mockRejectedValueOnce(new Error('404 no such API'))
    await run('USE a.b')
    expect(sent()).toEqual([undefined])
    expect(useSessionStore.getState().warning).toMatch(/do not carry over.*404 no such API/)
    await run('USE a.b')
    expect(sent()).toEqual([undefined, 's1'])
    expect(useSessionStore.getState().warning).toBeNull()
  })

  it('does not submit when the canvas was left while the session was opening', async () => {
    submitStatement('w1', useRunStore.getState().begin('w1', ['USE a.b']), { sql: 'USE a.b' })
    open('other')
    await flush()
    expect(api.submitQueryAsync).not.toHaveBeenCalled()
  })

  it('refuses a transaction before it reaches the warehouse', async () => {
    await run('BEGIN TRANSACTION')
    expect(useRunStore.getState().runs.w1.submitError).toMatch(/BEGIN ATOMIC/)
    expect(api.submitQueryAsync).not.toHaveBeenCalled()
  })
})
