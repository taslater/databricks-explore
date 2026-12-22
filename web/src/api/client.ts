// Typed fetch functions, one per endpoint in contracts/api.md.
// Paths are relative: Vite proxies /api in dev, and Flask serves both in prod.
import type {
  AsyncSubmitResponse,
  CancelResponse,
  Cached,
  Catalog,
  CanvasDoc,
  ConnectResponse,
  DetailsResponse,
  DiagramBody,
  DiagramFile,
  EdgeDetailsResponse,
  BulkStatusBody,
  ImportResult,
  ConnectorsResponse,
  JoinsResponse,
  MiningPlan,
  MiningStatus,
  NameIndex,
  ObjectSummary,
  ProfilesResponse,
  QueryBody,
  SqlSteps,
  StarExpansion,
  QueryResult,
  QueryStatus,
  Relationship,
  RelationshipCreate,
  RelationshipPatch,
  RelationshipsExport,
  RelationshipsResponse,
  RelationsResponse,
  SavedResponse,
  Schema,
  SearchResponse,
  SessionResponse,
  StoredStatus,
  SuggestionsResponse,
  TableInfo,
  UsageSummary,
  Warehouse,
} from './types'

/** Any non-2xx response. `message` is the body's `error` field when present. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

type Params = Record<string, string | number | boolean | null | undefined>

function qs(params: Params): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === false) continue
    sp.set(k, v === true ? '1' : String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const res = await fetch(path, init)
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const err =
      data !== null && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `HTTP ${res.status}`
    throw new ApiError(res.status, err)
  }
  return data as T
}

/** The crow's-foot ends of reference edges, by edge id (null where no end is known). Reads keys and nullability, never the warehouse. */
export const getCardinality = (edges: Array<{ id: string; kind: string; source: string; target: string; source_column?: string; target_column?: string }>) =>
  request<{ cardinality: Record<string, import('./types').Cardinality | null> }>('POST', '/api/relationships/cardinality', { edges }).then((r) => r.cardinality)

/** Mermaid text for the tables and edges the Graph shows: a flowchart (lens flow) or an erDiagram (lens model). Reads cached table metadata, never the warehouse. */
export const getMermaid = (body: { lens: 'flow' | 'model'; nodes: Array<{ id: string; kind: string; label?: string }>; edges: import('./types').GraphEdge[]; glyphs?: Record<string, string[]> }) =>
  request<{ mermaid: string }>('POST', '/api/graph/mermaid', body).then((r) => r.mermaid)

const get = <T>(path: string) => request<T>('GET', path)
const post = <T>(path: string, body: unknown) => request<T>('POST', path, body)
const patch = <T>(path: string, body: unknown) => request<T>('PATCH', path, body)
const del = <T>(path: string) => request<T>('DELETE', path)
const enc = encodeURIComponent

// ---- Connection -----------------------------------------------------------

export const getProfiles = () => get<ProfilesResponse>('/api/profiles')

/**
 * Can open a browser for CLI login and block up to 3 minutes.
 * Pass interactive=false to never open a browser (used when restoring on page load).
 */
export const connect = (profile: string, interactive = true) =>
  post<ConnectResponse>('/api/connect', { profile, interactive })

export const getSession = () => get<SessionResponse>('/api/session')

export const getWarehouses = () => get<Warehouse[]>('/api/warehouses')

export const setWarehouse = (id: string | null) =>
  post<{ warehouse_id: string | null }>('/api/warehouse', { id })

// ---- Unity Catalog metadata ----------------------------------------------

export const getCatalogs = (refresh = false) =>
  get<Cached<Catalog[]>>(`/api/catalogs${qs({ refresh })}`)

export const getSchemas = (catalog: string, refresh = false) =>
  get<Cached<Schema[]>>(`/api/schemas${qs({ catalog, refresh })}`)

export const getObjects = (catalog: string, schema: string, refresh = false) =>
  get<Cached<ObjectSummary[]>>(`/api/objects${qs({ catalog, schema, refresh })}`)

export const getFunctions = (catalog: string, schema: string, refresh = false) =>
  get<Cached<ObjectSummary[]>>(`/api/functions${qs({ catalog, schema, refresh })}`)

/** The index of all names. Reads the workspace on first use or with refresh, never a warehouse for table names. */
export const getNames = (refresh = false) => get<Cached<NameIndex>>(`/api/names${qs({ refresh })}`)

/** Column names and comments. One query on the selected warehouse. */
export const searchDetails = (q: string, regex: boolean) => get<DetailsResponse>(`/api/search/details${qs({ q, regex })}`)

export const search = (q: string) => get<SearchResponse>(`/api/search${qs({ q })}`)

export const getObject = (name: string, refresh = false) =>
  get<Cached<TableInfo>>(`/api/object${qs({ name, refresh })}`)

export const getRelations = (name: string, refresh = false) =>
  get<RelationsResponse>(`/api/relations${qs({ name, refresh })}`)

export const getEdge = (src: string, tgt: string) =>
  get<EdgeDetailsResponse>(`/api/edge${qs({ src, tgt })}`)

// ---- Diagrams -------------------------------------------------------------

export const listDiagrams = () => get<string[]>('/api/diagrams')

export const getDiagram = (name: string) => get<DiagramFile>(`/api/diagrams/${enc(name)}`)

export const saveDiagram = (body: DiagramBody) => post<SavedResponse>('/api/diagrams', body)

// ---- Query (A1) -----------------------------------------------------------

export const runQuery = (body: QueryBody) => post<QueryResult>('/api/query', body)

/** The columns for the `*` at `offset` in one statement, and the range they replace. Rejects with a message when it cannot. */
export const expandStar = (body: { sql: string; offset: number; catalog?: string; schema?: string }) =>
  post<StarExpansion>('/api/sql/expand-star', body)

/** The parts of a script that can be previewed one by one. No Databricks call. */
export const sqlSteps = (body: { sql: string; windows?: Record<string, string> }) => post<SqlSteps>('/api/sql/steps', body)

export const submitQueryAsync = (body: QueryBody) =>
  post<AsyncSubmitResponse>('/api/query/async', body)

/** Opens a SQL session on the selected warehouse. Statements sent with its id share variables, temporary objects, USE and SET. */
export const openSqlSession = () => post<{ session_id: string }>('/api/sql-session', {})

export const closeSqlSession = (id: string) => del<{ closed: string }>(`/api/sql-session/${enc(id)}`)

/** Hash of each statement after {{title}} expansion. `null` for one that cannot be expanded. */
export const queryHashes = (body: { statements: string[]; windows?: Record<string, string> }) =>
  post<{ hashes: (string | null)[] }>('/api/query/hashes', body)

export const getQueryStatus = (id: string) => get<QueryStatus>(`/api/query/${enc(id)}`)

export const cancelQuery = (id: string) => del<CancelResponse>(`/api/query/${enc(id)}`)

// ---- Canvases (A2) --------------------------------------------------------

export const listCanvases = () => get<string[]>('/api/canvases')

export const getCanvas = (name: string) => get<CanvasDoc>(`/api/canvases/${enc(name)}`)

/** The server validates with pydantic models that mirror canvas.schema.json. Failures are 400 with an `error` message. */
export const saveCanvas = (doc: CanvasDoc) => post<SavedResponse>('/api/canvases', doc)

// ---- Relationships --------------------------------------------------------

/** Derived and stored edges for one table. `level` is 'table' (rolled up, the default) or 'column'. */
export const getRelationships = (table: string, refresh = false, level: 'table' | 'column' = 'table') =>
  get<RelationshipsResponse>(`/api/relationships${qs({ table, refresh, level: level === 'table' ? null : level })}`)

/** The tables `table` is known to join to, with the column pairs: foreign keys, mined joins and manual edges. Local only. */
export const getJoinKeys = (table: string) => get<JoinsResponse>(`/api/relationships/joins${qs({ table })}`)

/**
 * The connectors to draw between these tables on the canvas: one per pair, from foreign keys, mined and manual joins
 * and lineage and view dependencies, labeled as the MCP tool connect_known labels them.
 */
export const getConnectors = (tables: string[], includeProposed = false) =>
  post<ConnectorsResponse>('/api/relationships/connectors', { tables, include_proposed: includeProposed, include_lineage: true })

/** Creates a `manual` edge. 201 when new, 200 when the same edge existed (it is re-accepted). */
export const createRelationship = (body: RelationshipCreate) => post<Relationship>('/api/relationships', body)

/** `id` is a stored edge id or a derived edge id (a derived edge takes only a note). */
export const patchRelationship = (id: string, body: RelationshipPatch) =>
  patch<Relationship>(`/api/relationships/${enc(id)}`, body)

export const deleteRelationship = (id: string) => del<{ deleted: string }>(`/api/relationships/${enc(id)}`)

export const exportRelationships = () => get<RelationshipsExport>('/api/relationships/export')

export const importRelationships = (file: RelationshipsExport) =>
  post<ImportResult>('/api/relationships/import', file)

// ---- Query-history mining (contracts/api.md section 5) ----------------------

/** What a run would read: the window and the SQL. Runs nothing. */
export const getMiningPlan = (windowDays: number, full = false) =>
  get<MiningPlan>(`/api/mining/plan${qs({ window_days: windowDays, full })}`)

/** Starts a background run. 400 without a warehouse, 409 while another run is going. */
export const startMining = (windowDays: number, full = false) =>
  post<MiningStatus>('/api/mining/runs', { window_days: windowDays, full })

export const getMiningStatus = () => get<MiningStatus>('/api/mining/status')

export const getUsage = (limit = 10) => get<UsageSummary>(`/api/mining/usage${qs({ limit })}`)

/** Stored `join_mined` edges at column level, most evidence first. */
export const getSuggestions = (status: StoredStatus = 'proposed') =>
  get<SuggestionsResponse>(`/api/relationships/suggestions${qs({ status })}`)

export const bulkReview = (body: BulkStatusBody) => post<{ updated: number }>('/api/relationships/bulk', body)
