/**
 * Interactive dependency and call graph for the DSH Web UI main panel.
 * Pan by dragging the background, zoom with the wheel or the buttons,
 * and select a node to inspect it.
 *
 * Surfaces use the host theme tokens (`--dsw-*`, `--ds-*`) so the panel
 * matches the Web UI shell. A later view can reuse the same node, edge,
 * and inspector classes without a second visual language.
 * @module @trench-xinxin/dsh-tool-lens/client/graph-page
 */

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, type PlacedNode } from '../view/layout.ts'
import { LENS_GRAPH_REFRESH_EVENT } from '../trace/payload.ts'
import {
  LENS_GRAPH_PATH,
  parseLensGraphPayload,
  type LensGraphPayload,
  type LensGraphScope,
  type LensGraphViewName,
  type LensViewEdge,
  type LensViewNode,
} from '../view/payload.ts'

/** Kind color is a thin accent, not a filled pill. Values track the host static palette. */
const KIND_ACCENT: Record<string, string> = {
  file: 'var(--dsw-static-deepseek-500, #4176e6)',
  component: 'var(--dsw-static-amber-600, #dd8629)',
  function: 'var(--dsw-static-green-500, #1f9d55)',
  class: '#6d5bd0',
  interface: '#0e7490',
  type: 'var(--dsw-static-neutral-500, #7f8287)',
  variable: '#c43b78',
  api_endpoint: 'var(--dsw-static-red-400, #e11d48)',
}

const KIND_LABEL: Record<string, string> = {
  file: 'File',
  component: 'Component',
  function: 'Function',
  class: 'Class',
  interface: 'Interface',
  type: 'Type',
  variable: 'Variable',
  api_endpoint: 'API endpoint',
}

const PAGE_STYLE = `
.dsh-lens, .dsh-lens * { box-sizing: border-box; }
.dsh-lens {
  --lens-ink: var(--dsw-alias-label-primary, #0f1115);
  --lens-secondary: var(--dsw-alias-label-secondary, #61666b);
  --lens-tertiary: var(--dsw-alias-label-tertiary, #81858c);
  --lens-caption: var(--dsw-alias-label-caption, #adb2b8);
  --lens-fill: var(--dsw-alias-button-elevated-fill, #fff);
  --lens-canvas: var(--dsw-alias-bg-module-platform, #f5f6f7);
  --lens-line: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  --lens-line-strong: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
  --lens-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  --lens-accent: var(--dsw-alias-state-business-primary, #4176e6);
  --lens-primary: var(--dsw-alias-button-primary-fill, #0f1115);
  --lens-primary-ink: var(--dsw-alias-label-primary-foreground, #fff);
  --lens-primary-hover: var(--dsw-alias-button-primary-hover, #43454a);
  --lens-radius: var(--dsw-radius-sm, 8px);
  --lens-control: 32px;
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px 16px;
  color: var(--lens-ink);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif);
  font-size: 14px;
  line-height: 22px;
}
.dsh-lens button, .dsh-lens input, .dsh-lens select { font: inherit; color: inherit; }
.dsh-lens button { background: transparent; border: 0; cursor: pointer; }
.dsh-lens header {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px;
}
.dsh-lens h1 {
  margin: 0; font-size: 16px; font-weight: 600; line-height: var(--lens-control);
  letter-spacing: -0.011em;
}
.dsh-lens .dsh-lens-views {
  display: inline-flex; align-items: center; height: var(--lens-control);
  padding: 2px; gap: 2px; border-radius: var(--lens-radius);
  background: color-mix(in srgb, var(--lens-ink) 8%, transparent);
}
.dsh-lens .dsh-lens-views button {
  height: 28px; padding: 0 12px; border-radius: 6px;
  color: var(--lens-secondary); font-weight: 500; white-space: nowrap;
}
.dsh-lens .dsh-lens-views button[aria-pressed="true"] {
  background: var(--lens-fill); color: var(--lens-ink); font-weight: 600;
  box-shadow:
    0 1px 2px color-mix(in srgb, var(--lens-ink) 14%, transparent),
    0 0 0 0.5px color-mix(in srgb, var(--lens-ink) 10%, transparent);
}
.dsh-lens form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-lens .dsh-lens-search { position: relative; display: inline-flex; align-items: center; }
.dsh-lens .dsh-lens-search svg {
  position: absolute; left: 10px; color: var(--lens-caption); pointer-events: none;
}
.dsh-lens input, .dsh-lens select {
  height: var(--lens-control); border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill);
  padding: 0 10px;
}
.dsh-lens input { width: 16rem; padding-left: 30px; }
.dsh-lens input::placeholder { color: var(--lens-caption); }
.dsh-lens input:focus-visible, .dsh-lens select:focus-visible, .dsh-lens button:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--lens-accent));
  outline-offset: 1px;
}
.dsh-lens .dsh-lens-field { display: inline-flex; align-items: center; gap: 6px; color: var(--lens-secondary); font-size: 13px; }
.dsh-lens select {
  appearance: none; padding: 0 26px 0 10px; cursor: pointer;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%2381858c' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/></svg>");
  background-repeat: no-repeat; background-position: right 8px center;
}
.dsh-lens .dsh-lens-show, .dsh-lens .dsh-lens-workspace {
  height: var(--lens-control); padding: 0 12px; border-radius: var(--lens-radius); font-weight: 500;
}
.dsh-lens .dsh-lens-show { background: var(--lens-primary); color: var(--lens-primary-ink); }
.dsh-lens .dsh-lens-workspace {
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill);
}
@media (hover: hover) {
  .dsh-lens .dsh-lens-views button:hover { color: var(--lens-ink); }
  .dsh-lens .dsh-lens-show:hover { background: var(--lens-primary-hover); }
  .dsh-lens .dsh-lens-workspace:hover,
  .dsh-lens .dsh-lens-focus:hover,
  .dsh-lens .dsh-lens-neighbor:hover,
  .dsh-lens .dsh-lens-zoom button:hover { background: var(--lens-hover); }
}
.dsh-lens .dsh-lens-summary {
  margin: -4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-body { flex: 1; min-height: 0; display: flex; gap: 12px; }
.dsh-lens .dsh-lens-stage {
  position: relative; flex: 1; min-width: 0; overflow: hidden;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line);
  background-color: var(--lens-canvas);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--lens-ink) 9%, transparent) 0.7px, transparent 0.85px);
  background-size: 20px 20px;
  cursor: grab; touch-action: none; user-select: none;
}
.dsh-lens .dsh-lens-stage.is-panning { cursor: grabbing; }
.dsh-lens .dsh-lens-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.dsh-lens .dsh-lens-edge {
  fill: none; stroke: color-mix(in srgb, var(--lens-secondary) 62%, transparent);
  stroke-width: 1.35; stroke-linecap: round; vector-effect: non-scaling-stroke;
}
.dsh-lens .dsh-lens-edge[data-state="hot"] { stroke: var(--lens-accent); stroke-width: 1.9; }
.dsh-lens .dsh-lens-edge[data-state="dim"] { stroke: color-mix(in srgb, var(--lens-tertiary) 72%, transparent); stroke-width: 1.15; }
.dsh-lens .dsh-lens-node {
  position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 1px;
  padding: 6px 10px 6px 12px; border-radius: var(--lens-radius); text-align: left; cursor: pointer;
  color: var(--lens-ink); border: 0.5px solid var(--lens-line-strong);
  background:
    linear-gradient(var(--node-accent, var(--lens-accent)), var(--node-accent, var(--lens-accent))) left / 3px 100% no-repeat,
    var(--lens-fill);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lens-ink) 6%, transparent);
}
.dsh-lens .dsh-lens-node strong, .dsh-lens .dsh-lens-node span {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-lens .dsh-lens-node strong { font-size: 12.5px; font-weight: 600; line-height: 16px; letter-spacing: -0.011em; }
.dsh-lens .dsh-lens-node span { font-size: 11px; line-height: 14px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-node[aria-pressed="true"] {
  border-color: var(--lens-accent); z-index: 1;
  background:
    linear-gradient(var(--node-accent, var(--lens-accent)), var(--node-accent, var(--lens-accent))) left / 3px 100% no-repeat,
    color-mix(in srgb, var(--lens-accent) 8%, var(--lens-fill));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--lens-accent) 18%, transparent);
}
@media (hover: hover) {
  .dsh-lens .dsh-lens-node:hover { border-color: color-mix(in srgb, var(--lens-ink) 22%, transparent); }
  .dsh-lens .dsh-lens-node[aria-pressed="true"]:hover { border-color: var(--lens-accent); }
}
.dsh-lens .dsh-lens-zoom {
  position: absolute; right: 12px; bottom: 12px;
  display: flex; align-items: center; height: 36px; padding: 2px;
  border-radius: 10px; border: 0.5px solid var(--lens-line-strong);
  background: var(--lens-fill);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--lens-ink) 10%, transparent);
}
.dsh-lens .dsh-lens-zoom button {
  width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; color: var(--lens-ink);
}
.dsh-lens .dsh-lens-zoom-level {
  min-width: 2.75rem; text-align: center; font-size: 11px; line-height: 16px;
  font-variant-numeric: tabular-nums; color: var(--lens-tertiary);
}
.dsh-lens .dsh-lens-empty {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center;
  color: var(--lens-secondary); font-size: 13px;
}
.dsh-lens .dsh-lens-side {
  width: 18.5rem; flex: none; min-height: 0; overflow: auto; padding: 0;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line); background: var(--lens-fill);
  scrollbar-gutter: stable;
}
.dsh-lens .dsh-lens-side-head {
  position: sticky; top: 0; z-index: 1;
  padding: 14px 14px 12px; background: var(--lens-fill);
  border-bottom: 0.5px solid var(--lens-line);
}
.dsh-lens .dsh-lens-side-body { padding: 0 14px 16px; }
.dsh-lens .dsh-lens-side-empty { padding: 14px; }
.dsh-lens .dsh-lens-kind {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-kind i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--node-accent, var(--lens-accent));
}
.dsh-lens .dsh-lens-side h2 {
  margin: 2px 0 0; font-size: 15px; font-weight: 600; line-height: 20px;
  letter-spacing: -0.011em; word-break: break-word;
}
.dsh-lens .dsh-lens-path {
  margin: 4px 0 0; font-family: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', Consolas, 'Liberation Mono', Menlo, Courier);
  font-size: 12px; line-height: 18px; color: var(--lens-secondary); word-break: break-all;
}
.dsh-lens .dsh-lens-focus {
  width: 100%; height: var(--lens-control); margin-top: 12px; border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill); font-weight: 500;
}
.dsh-lens .dsh-lens-section {
  display: flex; align-items: center; justify-content: space-between;
  margin: 16px 0 0; font-size: 12px; font-weight: 600; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-section span:last-child {
  font-weight: 500; color: var(--lens-tertiary); font-variant-numeric: tabular-nums;
}
.dsh-lens .dsh-lens-none { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-side ul { margin: 4px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.dsh-lens .dsh-lens-neighbor {
  width: 100%; display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: 6px; text-align: left;
}
.dsh-lens .dsh-lens-neighbor-name {
  min-width: 0; font-weight: 500; line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-lens .dsh-lens-rel { flex: none; font-size: 11px; line-height: 16px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-side-empty p { margin: 0; color: var(--lens-secondary); font-size: 13px; line-height: 20px; }
.dsh-lens .dsh-lens-side-empty .dsh-lens-hint { margin-top: 8px; color: var(--lens-tertiary); font-size: 12px; line-height: 18px; }
.dsh-lens .dsh-lens-error { color: var(--dsw-static-red-400, #dc2626); }
.dsh-lens .dsh-lens-side > .dsh-lens-error { margin: 14px 14px 0; }
`

interface Camera {
  x: number
  y: number
  k: number
}

/**
 * Sidebar glyph for the Lens panel. The sidebar supplies the accessible name.
 * @param props - icon size requested by the sidebar row.
 * @returns a small node-and-edge mark.
 */
export function LensPanelIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="4" cy="4" r="2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5" cy="12.5" r="2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 4.6 10 7.2M6.2 11.4 10.2 9" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

/**
 * Lens graph page registered into the layout `main` slot.
 * @returns the graph workspace.
 */
export function LensGraphPage() {
  const [view, setView] = useState<LensGraphViewName>('dependencies')
  const [callScope, setCallScope] = useState<LensGraphScope>('overview')
  const [draft, setDraft] = useState('')
  const [target, setTarget] = useState('')
  const [depth, setDepth] = useState(3)
  const [payload, setPayload] = useState<LensGraphPayload | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const [overlayTick, setOverlayTick] = useState(0)

  useEffect(() => {
    const refresh = () => { setOverlayTick((value) => value + 1) }
    window.addEventListener(LENS_GRAPH_REFRESH_EVENT, refresh)
    return () => { window.removeEventListener(LENS_GRAPH_REFRESH_EVENT, refresh) }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ view, depth: String(depth) })
    if (target) params.set('target', target)
    else if (view === 'calls' && callScope === 'all') params.set('scope', 'all')
    setLoading(true)
    setError(undefined)
    fetch(`${LENS_GRAPH_PATH}?${params.toString()}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    })
      .then(async (response) => {
        const body: unknown = await response.json().catch(() => undefined)
        if (!response.ok) {
          const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
            ? body.error
            : `Graph request failed (${response.status}).`
          throw new Error(message)
        }
        const parsed = parseLensGraphPayload(body)
        if (!parsed) throw new Error('Graph response was not a Lens graph.')
        return parsed
      })
      .then((next) => {
        setPayload(next)
        setSelectedId((current) => current && next.nodes.some((node) => node.id === current) ? current : next.roots[0])
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : String(cause))
        setLoading(false)
      })
    return () => { controller.abort() }
  }, [view, target, depth, callScope, overlayTick])

  const selected = payload?.nodes.find((node) => node.id === selectedId)

  return (
    <section className="dsh-lens">
      <style>{PAGE_STYLE}</style>
      <header>
        <h1>Lens graph</h1>
        <div className="dsh-lens-views" role="group" aria-label="Graph type">
          <button type="button" aria-pressed={view === 'dependencies'} onClick={() => { setView('dependencies') }}>
            Dependencies
          </button>
          <button type="button" aria-pressed={view === 'calls'} onClick={() => { setView('calls') }}>
            Calls
          </button>
        </div>
        {view === 'calls' && target === '' ? (
          <div className="dsh-lens-views" role="group" aria-label="Calls detail">
            <button
              type="button"
              aria-pressed={callScope === 'overview'}
              title="Highest-signal call chains"
              onClick={() => { setCallScope('overview') }}
            >
              Overview
            </button>
            <button
              type="button"
              aria-pressed={callScope === 'all'}
              title="Every call link, trimmed only when the graph is too large to draw"
              onClick={() => { setCallScope('all') }}
            >
              All calls
            </button>
          </div>
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setTarget(draft.trim())
          }}
        >
          <label className="dsh-lens-search">
            <SearchIcon />
            <input
              aria-label="Focus file or symbol"
              placeholder={view === 'calls' ? 'Symbol or file' : 'File or symbol'}
              value={draft}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => { setDraft(event.target.value) }}
            />
          </label>
          <label className="dsh-lens-field">
            <span>Depth</span>
            <select
              aria-label="Traversal depth"
              value={depth}
              onChange={(event) => { setDepth(Number(event.target.value)) }}
            >
              {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <button type="submit" className="dsh-lens-show">Show</button>
          <button
            type="button"
            className="dsh-lens-workspace"
            onClick={() => {
              setDraft('')
              setTarget('')
            }}
          >
            Workspace
          </button>
        </form>
      </header>
      <p className={error ? 'dsh-lens-summary dsh-lens-error' : 'dsh-lens-summary'}>
        {loading ? 'Indexing the workspace…' : error ? error : payload?.summary}
        {payload?.truncated && !(view === 'calls' && target === '' && callScope === 'overview')
          ? (view === 'calls' && target !== ''
              ? ' The graph is trimmed to the nearest calls.'
              : ' The graph is trimmed to the most connected nodes.')
          : ''}
      </p>
      <div className="dsh-lens-body">
        <GraphStage
          payload={payload}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
        <aside className="dsh-lens-side">
          {error ? <p className="dsh-lens-error">{error}</p> : null}
          {selected ? (
            <NodeDetail
              node={selected}
              payload={payload}
              onSelect={(id) => { setSelectedId(id) }}
              onFocus={(id) => {
                setDraft(id)
                setTarget(id)
              }}
            />
          ) : (
            <div className="dsh-lens-side-empty">
              <p>Select a node to see its file, kind, and neighbors.</p>
              <p className="dsh-lens-hint">Drag the canvas to pan. Scroll or use the zoom controls to zoom.</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  )
}

function GraphStage({
  payload,
  selectedId,
  onSelect,
}: {
  payload: LensGraphPayload | undefined
  selectedId: string | undefined
  onSelect: (id: string) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<Camera>({ x: 24, y: 24, k: 1 })
  const drag = useRef<{ pointer: number; x: number; y: number; originX: number; originY: number } | undefined>(undefined)

  const zoomFromCenter = (factor: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    const px = rect && rect.width > 0 ? rect.width / 2 : 0
    const py = rect && rect.height > 0 ? rect.height / 2 : 0
    setCamera((current) => zoomAround(current, factor, px, py))
  }

  const layout = useMemo(
    () => layoutGraph(payload?.nodes.map((node) => node.id) ?? [], payload?.edges ?? []),
    [payload],
  )
  const placed = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout])
  const byId = useMemo(() => new Map(payload?.nodes.map((node) => [node.id, node]) ?? []), [payload])
  const edges = useMemo(() => orderedEdges(payload?.edges ?? [], selectedId), [payload, selectedId])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || layout.nodes.length === 0) return
    const fit = () => {
      const width = stage.clientWidth
      const height = stage.clientHeight
      if (width === 0 || height === 0) return
      const k = Math.min(1.25, (width - 48) / layout.width, (height - 48) / layout.height)
      const scale = Number.isFinite(k) && k > 0 ? k : 1
      setCamera({
        k: scale,
        x: (width - layout.width * scale) / 2,
        y: (height - layout.height * scale) / 2,
      })
    }
    fit()
  }, [layout])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      setCamera((current) => zoomAround(current, event.deltaY < 0 ? 1.12 : 0.89, px, py))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => { stage.removeEventListener('wheel', onWheel) }
  }, [])

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.classList.remove('is-panning')
    if (drag.current?.pointer === event.pointerId) drag.current = undefined
  }

  return (
    <div
      ref={stageRef}
      className="dsh-lens-stage"
      role="application"
      aria-label="Code graph"
      onPointerDown={(event) => {
        if (isNodeTarget(event.target) || isZoomControl(event.target)) return
        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          originX: camera.x,
          originY: camera.y,
        }
        event.currentTarget.classList.add('is-panning')
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const active = drag.current
        if (!active || active.pointer !== event.pointerId) return
        setCamera((current) => ({
          ...current,
          x: active.originX + event.clientX - active.x,
          y: active.originY + event.clientY - active.y,
        }))
      }}
      onPointerUp={endPan}
      onPointerCancel={endPan}
    >
      <div
        className="dsh-lens-world"
        style={{
          width: layout.width,
          height: layout.height,
          transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`,
        }}
      >
        <svg width={layout.width} height={layout.height} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <defs>
            <marker id="dsh-lens-arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto">
              <polygon points="0,1 9,5 0,9" fill="#4176e6" />
            </marker>
          </defs>
          {edges.map((edge) => {
            const from = placed.get(edge.from)
            const to = placed.get(edge.to)
            if (!from || !to) return null
            const state = edgeState(edge, selectedId)
            return (
              <path
                key={`${edge.from}->${edge.to}:${edge.relation}`}
                className="dsh-lens-edge"
                data-state={state}
                d={edgePath(from, to)}
                markerEnd={state === 'hot' ? 'url(#dsh-lens-arrow-hot)' : undefined}
              />
            )
          })}
        </svg>
        {layout.nodes.map((place) => {
          const node = byId.get(place.id)
          if (!node) return null
          return (
            <NodeButton
              key={place.id}
              node={node}
              place={place}
              pressed={place.id === selectedId}
              onSelect={onSelect}
            />
          )
        })}
      </div>
      {payload && payload.nodes.length === 0 ? (
        <div className="dsh-lens-empty">{payload.summary}</div>
      ) : null}
      <div
        className="dsh-lens-zoom"
        onPointerDown={(event) => { event.stopPropagation() }}
      >
        <button type="button" aria-label="Zoom out" onClick={() => { zoomFromCenter(1 / 1.2) }}>
          <ZoomGlyph kind="out" />
        </button>
        <span className="dsh-lens-zoom-level">{Math.round(camera.k * 100)}%</span>
        <button type="button" aria-label="Zoom in" onClick={() => { zoomFromCenter(1.2) }}>
          <ZoomGlyph kind="in" />
        </button>
      </div>
    </div>
  )
}

function NodeButton({
  node,
  place,
  pressed,
  onSelect,
}: {
  node: LensViewNode
  place: PlacedNode
  pressed: boolean
  onSelect: (id: string) => void
}) {
  const lines = nodeLines(node)
  const located = node.line !== undefined ? `${node.filePath}:${node.line}` : node.filePath
  return (
    <button
      type="button"
      data-lens-node=""
      className="dsh-lens-node"
      aria-pressed={pressed}
      title={node.name === located ? located : `${node.name} — ${located}`}
      style={{
        left: place.x,
        top: place.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        ['--node-accent' as string]: kindAccent(node.kind),
      }}
      onClick={() => { onSelect(node.id) }}
    >
      <strong>{lines.title}</strong>
      <span>{lines.meta}</span>
    </button>
  )
}

function NodeDetail({
  node,
  payload,
  onSelect,
  onFocus,
}: {
  node: LensViewNode
  payload: LensGraphPayload | undefined
  onSelect: (id: string) => void
  onFocus: (id: string) => void
}) {
  const byId = new Map(payload?.nodes.map((item) => [item.id, item]) ?? [])
  const outgoing = payload?.edges.filter((edge) => edge.from === node.id) ?? []
  const incoming = payload?.edges.filter((edge) => edge.to === node.id) ?? []
  const location = node.line !== undefined ? `${node.filePath}:${node.line}` : node.filePath
  return (
    <>
      <div className="dsh-lens-side-head">
        <div className="dsh-lens-kind" style={{ ['--node-accent' as string]: kindAccent(node.kind) }}>
          <i aria-hidden="true" />
          {kindLabel(node.kind)}
        </div>
        <h2>{node.name}</h2>
        {location !== node.name ? <p className="dsh-lens-path">{location}</p> : null}
        <button type="button" className="dsh-lens-focus" onClick={() => { onFocus(node.id) }}>Focus this node</button>
      </div>
      <div className="dsh-lens-side-body">
        <NeighborList title="Outgoing" edges={outgoing} end="to" byId={byId} onSelect={onSelect} />
        <NeighborList title="Incoming" edges={incoming} end="from" byId={byId} onSelect={onSelect} />
      </div>
    </>
  )
}

function NeighborList({
  title,
  edges,
  end,
  byId,
  onSelect,
}: {
  title: string
  edges: LensViewEdge[]
  end: 'from' | 'to'
  byId: Map<string, LensViewNode>
  onSelect: (id: string) => void
}) {
  return (
    <>
      <div className="dsh-lens-section">
        <span>{title}</span>
        <span>{edges.length}</span>
      </div>
      {edges.length === 0 ? <p className="dsh-lens-none">None in this view.</p> : (
        <ul>
          {edges.map((edge) => {
            const id = edge[end]
            const neighbor = byId.get(id)
            const label = neighbor?.name ?? id
            return (
              <li key={`${edge.from}->${edge.to}:${edge.relation}`}>
                <button type="button" className="dsh-lens-neighbor" title={label} onClick={() => { onSelect(id) }}>
                  <span className="dsh-lens-neighbor-name">{label}</span>
                  <span className="dsh-lens-rel">{edge.relation}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx="6.25" cy="6.25" r="3.75" stroke="currentColor" strokeWidth="1.4" />
      <line x1="9.2" y1="9.2" x2="12" y2="12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function ZoomGlyph({ kind }: { kind: 'in' | 'out' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      {kind === 'in' ? <path d="M7 3v8M3 7h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
      {kind === 'out' ? <path d="M3 7h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /> : null}
    </svg>
  )
}

function nodeLines(node: LensViewNode): { title: string; meta: string } {
  if (node.kind === 'file' || node.kind === 'component') {
    const title = fileName(node.name)
    const directory = directoryName(node.name)
    return { title, meta: directory || kindLabel(node.kind) }
  }
  const dot = node.name.lastIndexOf('.')
  if (dot > 0 && dot < node.name.length - 1) {
    return {
      title: node.name.slice(dot + 1),
      meta: `${node.name.slice(0, dot)} · ${fileName(node.filePath)}`,
    }
  }
  return { title: node.name, meta: `${kindLabel(node.kind)} · ${fileName(node.filePath)}` }
}

function kindAccent(kind: string): string {
  return KIND_ACCENT[kind] ?? 'var(--dsw-static-neutral-500, #7f8287)'
}

function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replaceAll('_', ' ')
}

function fileName(filePath: string): string {
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] || filePath
}

function directoryName(filePath: string): string {
  const parts = filePath.split(/[/\\]/).filter(Boolean)
  parts.pop()
  return parts.join('/')
}

/** Draw incident edges last so the selection reads above the quiet curves. */
function orderedEdges(edges: readonly LensViewEdge[], selectedId: string | undefined): LensViewEdge[] {
  if (!selectedId) return [...edges]
  return [...edges].sort((left, right) => Number(touches(left, selectedId)) - Number(touches(right, selectedId)))
}

function edgeState(edge: LensViewEdge, selectedId: string | undefined): 'idle' | 'hot' | 'dim' {
  if (!selectedId) return 'idle'
  return touches(edge, selectedId) ? 'hot' : 'dim'
}

function touches(edge: LensViewEdge, id: string): boolean {
  return edge.from === id || edge.to === id
}

function edgePath(from: PlacedNode, to: PlacedNode): string {
  if (from.id === to.id) {
    return `M ${from.x + NODE_WIDTH - 10} ${from.y + 8} C ${from.x + NODE_WIDTH + 28} ${from.y - 22}, ${from.x + NODE_WIDTH + 28} ${from.y + 30}, ${from.x + NODE_WIDTH - 10} ${from.y + 18}`
  }
  const x1 = from.x + NODE_WIDTH
  const y1 = from.y + NODE_HEIGHT / 2
  const x2 = to.x - 2
  const y2 = to.y + NODE_HEIGHT / 2
  const bend = Math.max(40, Math.abs(x2 - x1) / 2)
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
}

function isNodeTarget(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null
  return typeof element?.closest === 'function' && element.closest('[data-lens-node]') != null
}

function isZoomControl(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null
  return typeof element?.closest === 'function' && element.closest('.dsh-lens-zoom') != null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Scale around one viewport point so that point stays over the same graph location. */
function zoomAround(current: Camera, factor: number, px: number, py: number): Camera {
  const nextK = clamp(current.k * factor, 0.2, 2.5)
  if (nextK === current.k) return current
  return {
    k: nextK,
    x: px - ((px - current.x) * nextK) / current.k,
    y: py - ((py - current.y) * nextK) / current.k,
  }
}
