import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { CanvasWindow } from '../api/types'
import { useCanvasStore, DEFAULT_NOTE_SIZE, DEFAULT_QUERY_SIZE, type CanvasSize } from '../store/canvasStore'
import { useUiStore } from '../store/uiStore'
import { useTheme } from '../theme'
import { TABLE_DRAG_MIME } from '../shared/Picker'
import { anchorEdges } from '../sketch/anchors'
import { sketchEdgeTypes, sketchNodeTypes, toSketchFlowEdge, toSketchFlowNode } from '../sketch/flow'
import { labelCenters } from '../sketch/labels'
import { GRID, effectiveZ } from '../sketch/model'
import { useSketchStore } from '../sketch/sketchStore'
import { useSketchKeys } from '../sketch/useSketchKeys'
import { isRemovableWindow } from './removable'
import { sketchFlowProps, useSketchInteractions } from '../sketch/useSketchInteractions'
import { EditBar } from '../sketch/panels/EditBar'
import { Palette } from '../sketch/panels/Palette'
import { isPlacingTool, type SketchHost, type Tool } from '../sketch/types'
import { deriveLinks } from './persistence/canvasFile'
import { usePersistStore } from './persistence/persistStore'
import { contentBounds, FIT_MIN_ZOOM, fitViewport, insetsFor, type Insets, type ScreenRect, type Side } from './fitView'
import { QueryWindow, type QueryFlowNode } from './nodes/QueryWindow'
import { NoteWindow, type NoteFlowNode } from './nodes/NoteWindow'
import { TableCard, type TableFlowNode } from './nodes/TableCard'
import { withBoundary } from './nodes/withBoundary'
import { CanvasToolbar } from './CanvasToolbar'
import { MAX_INSET, maximizedFrame, type Frame } from './maximize'
import { MaximizedZoomBar, useMaximizeZoom, ZOOM_BAR_HEIGHT } from './MaximizeZoom'
import { clampViewport, MAX_ZOOM } from './zoom'
import { useQueryTables } from './linking/useQueryTables'
import { tableEdges } from './linking/tableEdges'
import { facingHandles } from './linking/handles'

// Defined outside the component so React Flow sees a stable object. Each type has its own error boundary.
const nodeTypes = {
  query: withBoundary(QueryWindow),
  note: withBoundary(NoteWindow),
  table: withBoundary(TableCard),
  ...sketchNodeTypes,
}

type CanvasFlowNode = QueryFlowNode | NoteFlowNode | TableFlowNode

/** What the sketch module sees of the canvas: its windows, with their geometry. Everything else stays here. */
const canvasHost: SketchHost = {
  nodes: () =>
    useCanvasStore.getState().windows.map((w) => ({
      id: w.id,
      type: w.type,
      position: w.position,
      size: w.size,
      z: w.z,
      locked: w.locked,
      title: w.title,
      table: w.table,
      // Delete may remove a table card (it can be fetched again) and an empty note or query window (it holds
      // nothing). A window with text or SQL keeps its X button.
      removable: isRemovableWindow(w),
    })),
  patch: (patches) => useCanvasStore.getState().patchGeometry(patches),
  remove: (ids) => useCanvasStore.getState().removeWindows(ids),
}

function toFlowNode(w: CanvasWindow, selected: boolean, frame: Frame | null, tool: Tool): CanvasFlowNode {
  const size = frame ? frame.size : w.size
  return {
    id: w.id,
    type: w.type === 'note' || w.type === 'table' ? w.type : 'query',
    position: frame ? frame.position : w.position,
    data: {},
    selected,
    width: size.w,
    // Collapsed nodes drop the fixed height so React Flow measures the title bar.
    height: w.collapsed && !frame ? undefined : size.h,
    draggable: w.locked !== true && tool !== 'hand',
    deletable: false,
    zIndex: effectiveZ(w),
    // A maximized window sits above the others and stays put.
    ...(frame ? { draggable: false, zIndex: 1000 } : {}),
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    // Storage can be unavailable. The choice still applies for this session.
  }
}

/**
 * The panels that still float over the canvas, by the side they hang from. The buttons row, the canvas toolbar and the
 * edit bar sit in strips above and below the canvas instead, so they take no space from it and cover nothing.
 */
const FLOATING_PANELS: readonly { selector: string; side: Side }[] = [
  { selector: '.sk-palette', side: 'left' },
  { selector: '.canvas-controls', side: 'bottom' },
  { selector: '.react-flow__minimap', side: 'bottom' },
]

function screenRect(el: Element): ScreenRect {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

/** Canvas: React Flow with query windows, notes, table cards, sketch shapes and connectors. */
export function CanvasView() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  )
}

function CanvasInner() {
  const { theme } = useTheme()
  const windows = useCanvasStore((s) => s.windows)
  const viewport = useCanvasStore((s) => s.viewport)
  const canvasName = useCanvasStore((s) => s.canvasName)
  const maximizedId = useCanvasStore((s) => s.maximizedId)
  const setMaximized = useCanvasStore((s) => s.setMaximized)
  const addQueryWindow = useCanvasStore((s) => s.addQueryWindow)
  const addNoteWindow = useCanvasStore((s) => s.addNoteWindow)
  const addTableWindow = useCanvasStore((s) => s.addTableWindow)
  const setViewport = useCanvasStore((s) => s.setViewport)

  const sketchNodes = useSketchStore((s) => s.nodes)
  const sketchEdges = useSketchStore((s) => s.edges)
  const selectedIds = useSketchStore((s) => s.selectedIds)
  const selectedEdgeIds = useSketchStore((s) => s.selectedEdgeIds)
  const tool = useSketchStore((s) => s.tool)
  const snap = useSketchStore((s) => s.snap)

  const pickerCollapsed = useUiStore((s) => s.pickerCollapsed)
  const canvasDetailsOpen = useUiStore((s) => s.canvasDetailsOpen)
  const setCanvasDetailsOpen = useUiStore((s) => s.setCanvasDetailsOpen)

  const { screenToFlowPosition } = useReactFlow()
  const wrapRef = useRef<HTMLDivElement>(null)

  // The sketch module reaches the canvas's windows through this host.
  useEffect(() => {
    useSketchStore.getState().setHost(canvasHost)
  }, [])

  // A connector cannot outlive the window at one of its ends.
  const windowIds = useMemo(() => windows.map((w) => w.id).join('\n'), [windows])
  useEffect(() => {
    useSketchStore.getState().prune(windowIds === '' ? [] : windowIds.split('\n'))
  }, [windowIds])

  // Size of the canvas area, to size a maximized window against.
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The minimap covers part of the canvas, so it is off until asked for.
  const [showMinimap, setShowMinimap] = useState(() => readFlag('canvasMinimap'))
  function toggleMinimap() {
    setShowMinimap((on) => {
      writeFlag('canvasMinimap', !on)
      return !on
    })
  }

  // Opening a canvas fits the view to its content, clear of the toolbars floating over the canvas. Waits a frame
  // so the toolbars have laid out. The ref records the last open that was fitted, so StrictMode's second run still fits.
  const openSeq = usePersistStore((s) => s.openSeq)
  const fittedSeq = useRef(openSeq)
  useEffect(() => {
    if (openSeq === fittedSeq.current) return
    const frame = requestAnimationFrame(() => {
      fittedSeq.current = openSeq
      const root = wrapRef.current
      if (!root) return
      const items = [...useCanvasStore.getState().windows, ...useSketchStore.getState().nodes]
      const bounds = contentBounds(items.map((n) => ({ x: n.position.x, y: n.position.y, w: n.size.w, h: n.size.h })))
      if (bounds === null) return
      const wrap = screenRect(root)
      const panels = FLOATING_PANELS.flatMap(({ selector, side }) =>
        [...root.querySelectorAll(selector)].map((el) => ({ side, rect: screenRect(el) })),
      )
      const viewport = fitViewport(bounds, { width: wrap.right - wrap.left, height: wrap.bottom - wrap.top }, insetsFor(wrap, panels), {
        minZoom: FIT_MIN_ZOOM,
      })
      setViewport(viewport)
    })
    return () => cancelAnimationFrame(frame)
  }, [openSeq, setViewport])

  const maximized = maximizedId !== null && windows.some((w) => w.id === maximizedId)
  // A maximized window fills the canvas except for the panels floating over it (the sketch palette).
  const [maxInsets, setMaxInsets] = useState<Insets>(MAX_INSET)
  useEffect(() => {
    const root = wrapRef.current
    if (!maximized || !root) return
    const measure = () => {
      const wrap = screenRect(root)
      const panels = [...root.querySelectorAll('.sk-palette')].map((el) => ({ side: 'left' as Side, rect: screenRect(el) }))
      const measured = insetsFor(wrap, panels)
      setMaxInsets({
        top: MAX_INSET.top,
        right: MAX_INSET.right,
        bottom: MAX_INSET.bottom + ZOOM_BAR_HEIGHT,
        left: Math.max(MAX_INSET.left, measured.left),
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    root.querySelectorAll('.sk-palette').forEach((el) => ro.observe(el))
    ro.observe(root)
    return () => ro.disconnect()
  }, [maximized])
  useMaximizeZoom(maximized, wrapRef)
  const frame = useMemo(() => (maximized ? maximizedFrame(viewport, box, maxInsets) : null), [maximized, viewport, box, maxInsets])

  // Escape restores a maximized window, unless it is closing a menu or the person is typing in a field.
  useEffect(() => {
    if (!maximized) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && t.closest('input, textarea, select, [role="dialog"], [aria-expanded="true"]')) return
      setMaximized(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [maximized, setMaximized])

  const nodes = useMemo<Node[]>(() => {
    const selected = new Set(selectedIds)
    return [
      ...windows.map((w) => toFlowNode(w, selected.has(w.id), w.id === maximizedId ? frame : null, tool)),
      ...sketchNodes.map((n) => toSketchFlowNode(n, selected.has(n.id), tool)),
    ]
  }, [windows, sketchNodes, selectedIds, maximizedId, frame, tool])

  // Tables each query window reads (server lookup, debounced). Feeds the table edges below.
  const tableReads = useQueryTables(windows)

  // Where each connector's label sits: the middle of the longest stretch no other connector shares (labels.ts).
  const centers = useMemo(
    () => labelCenters([...windows.map((w) => ({ id: w.id, position: w.position, size: w.size })), ...sketchNodes], sketchEdges),
    [windows, sketchNodes, sketchEdges],
  )

  // Derived edges are read-only: from each referenced window to the window that references it, and from each
  // table card to the queries that read it. They are thin and gray, and the sketch's own connectors are not.
  const edges = useMemo<Edge[]>(() => {
    const byId = new Map(windows.map((w) => [w.id, w]))
    const derived = (id: string, from: string, to: string, dashed: boolean): Edge => {
      const a = byId.get(from)
      const b = byId.get(to)
      const handles = a && b ? facingHandles(a, b) : null
      return {
        id,
        source: from,
        target: to,
        sourceHandle: handles?.source,
        targetHandle: handles?.target,
        className: 'edge-derived',
        deletable: false,
        reconnectable: false,
        selectable: false,
        focusable: false,
        style: dashed ? { strokeDasharray: '4 4' } : undefined,
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--edge-meaning)' },
      }
    }
    const picked = new Set(selectedEdgeIds)
    return anchorEdges([
      ...deriveLinks(windows).map((l) => derived(`${l.from}>${l.to}`, l.from, l.to, false)),
      // Table card to query window, for each table the query reads. Dashed to tell it from lineage.
      ...tableEdges(windows, tableReads).map((e) => derived(e.id, e.from, e.to, true)),
      ...sketchEdges.map((e) => toSketchFlowEdge(e, picked.has(e.id), centers[e.id])),
    ])
  }, [windows, tableReads, sketchEdges, selectedEdgeIds, centers])

  const wrapperBox = useCallback(() => wrapRef.current?.getBoundingClientRect(), [])
  const interactions = useSketchInteractions(screenToFlowPosition, wrapperBox)

  // Double-click on empty canvas adds a query window at the click point.
  function onDoubleClick(e: MouseEvent<HTMLDivElement>) {
    const target = e.target as Element
    if (
      target.closest(
        '.react-flow__node, .react-flow__panel, .react-flow__controls, .react-flow__minimap, .react-flow__edge, .react-flow__edgelabel-renderer, .sk-palette',
      )
    ) {
      return
    }
    if (useSketchStore.getState().tool !== 'select') return
    addQueryWindow(screenToFlowPosition({ x: e.clientX, y: e.clientY }))
  }

  // Top-left corner that centres a window of this size on the visible canvas.
  function centredPoint(size: CanvasSize) {
    const rect = wrapRef.current?.getBoundingClientRect()
    const centre = rect
      ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 0, y: 0 }
    // Offset each new window so repeated clicks do not stack exactly.
    const offset = (windows.length % 10) * 24
    return { x: centre.x - size.w / 2 + offset, y: centre.y - size.h / 2 + offset }
  }

  // Toolbar buttons place the window at the centre of the visible canvas.
  function addAtCentre() {
    addQueryWindow(centredPoint(DEFAULT_QUERY_SIZE))
  }

  function addNoteAtCentre() {
    addNoteWindow(centredPoint(DEFAULT_NOTE_SIZE))
  }

  // Q and N add a window like the toolbar buttons. The sketch's own shortcuts are in useSketchKeys.
  const extraKeys = useMemo(
    () => ({ q: () => addQueryWindow(centredPoint(DEFAULT_QUERY_SIZE)), n: () => addNoteWindow(centredPoint(DEFAULT_NOTE_SIZE)) }),
    // centredPoint reads the live viewport through refs and the flow instance, so the handlers stay current.
    [addQueryWindow, addNoteWindow],
  )
  useSketchKeys(extraKeys)

  // Drop target for tables dragged from the picker. The drop point becomes the card's corner.
  // The picker sets the MIME type. dataTransfer values are readable only on drop, so dragover checks types.
  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes(TABLE_DRAG_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    const fullName = e.dataTransfer.getData(TABLE_DRAG_MIME).trim()
    if (fullName === '') return
    e.preventDefault()
    addTableWindow(screenToFlowPosition({ x: e.clientX, y: e.clientY }), fullName)
  }

  const shownViewport = useMemo(() => clampViewport(viewport), [viewport])
  const flow = sketchFlowProps(tool, snap)
  const empty = windows.length === 0 && sketchNodes.length === 0

  return (
    <div className={`canvas-root tool-${tool}${isPlacingTool(tool) ? ' placing' : ''}`}>
      {/* The buttons and the canvas toolbar sit in a strip above the canvas, not over it. */}
      <div className={`canvas-bar${pickerCollapsed ? ' with-picker-toggle' : ''}`}>
        <CanvasToolbar onAddQuery={addAtCentre} onAddNote={addNoteAtCentre} showMinimap={showMinimap} onToggleMinimap={toggleMinimap} />
      </div>
      <div
        className="canvas-stage"
        ref={wrapRef}
        onDoubleClick={onDoubleClick}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onPointerDownCapture={interactions.onPointerDownCapture}
      >
        <ReactFlow
          colorMode={theme}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={sketchEdgeTypes}
          onNodesChange={interactions.onNodesChange}
          onEdgesChange={interactions.onEdgesChange}
          onNodeDragStart={interactions.onNodeDragStart}
          onNodeDragStop={interactions.onNodeDragStop}
          onConnect={interactions.onConnect}
          onReconnect={interactions.onReconnect}
          onEdgeDoubleClick={interactions.onEdgeDoubleClick}
          connectionMode={flow.connectionMode}
          viewport={shownViewport}
          minZoom={FIT_MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          onMove={(_, vp) => setViewport(vp)}
          // Backspace would delete a window and its SQL. The Delete key is handled in useSketchKeys instead,
          // and removes only sketch nodes, connectors and table cards.
          deleteKeyCode={flow.deleteKeyCode}
          selectionOnDrag={flow.selectionOnDrag && !maximized}
          panActivationKeyCode={flow.panActivationKeyCode}
          multiSelectionKeyCode={flow.multiSelectionKeyCode}
          elevateNodesOnSelect={flow.elevateNodesOnSelect}
          snapToGrid={flow.snapToGrid}
          snapGrid={flow.snapGrid}
          connectionRadius={flow.connectionRadius}
          reconnectRadius={flow.reconnectRadius}
          // Double-click adds a window, so it must not also zoom.
          zoomOnDoubleClick={false}
          // A maximized window fills the view, so the view is held still until it is restored.
          panOnDrag={maximized ? false : flow.panOnDrag}
          zoomOnScroll={!maximized}
          zoomOnPinch={!maximized}
          proOptions={{ hideAttribution: false }}
        >
          <Background gap={GRID} size={1.5} color="var(--canvas-dot)" />
          {maximized && <MaximizedZoomBar />}
          {!maximized && <Controls orientation="horizontal" showInteractive={false} className="canvas-controls" />}
          {showMinimap && !maximized && <MiniMap pannable zoomable />}
          <Panel position="top-left" className="sk-palette-panel">
            <Palette />
          </Panel>
        </ReactFlow>
        {interactions.preview && (
          <div
            className="sk-place-preview"
            style={{ left: interactions.preview.x, top: interactions.preview.y, width: interactions.preview.w, height: interactions.preview.h }}
          />
        )}
        {empty && (
          <div className="canvas-empty hint">
            Pick a shape from the left to sketch, or double-click the canvas (or use "+ Query window") to add a query.
          </div>
        )}
      </div>
      <div className="canvas-footer">
        <EditBar fileStem={canvasName ?? 'diagram'}>
          <button
            onClick={() => setCanvasDetailsOpen(!canvasDetailsOpen)}
            aria-pressed={canvasDetailsOpen}
            title="Show or hide the properties panel"
          >
            Properties
          </button>
        </EditBar>
      </div>
    </div>
  )
}
