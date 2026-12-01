/**
 * Interactive dependency and call graph for the DSH Web UI main panel.
 * Pan by dragging the background, zoom with the wheel or the buttons,
 * and select a node to inspect it.
 * @module @trench-xinxin/dsh-tool-lens/client/graph-page
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, type PlacedNode } from '../view/layout.ts'
import { LENS_GRAPH_REFRESH_EVENT } from '../trace/payload.ts'
import {
  LENS_GRAPH_PATH,
  parseLensGraphPayload,
  type LensGraphPayload,
  type LensGraphViewName,
  type LensViewNode,
} from '../view/payload.ts'

const KIND_COLOR: Record<string, string> = {
  file: '#2563eb',
  component: '#d97706',
  function: '#059669',
  class: '#7c3aed',
  interface: '#0891b2',
  type: '#64748b',
  variable: '#db2777',
  api_endpoint: '#dc2626',
}

const PAGE_STYLE = `
.dsh-lens, .dsh-lens * { box-sizing: border-box; }
.dsh-lens {
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem 1.25rem;
  color: inherit;
  font: 13px/1.4 ui-sans-serif, system-ui, sans-serif;
}
.dsh-lens header { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; }
.dsh-lens h1 { margin: 0; font-size: 1.05rem; font-weight: 650; }
.dsh-lens .dsh-lens-views { display: inline-flex; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 999px; overflow: hidden; }
.dsh-lens .dsh-lens-views button, .dsh-lens form button, .dsh-lens .dsh-lens-zoom button, .dsh-lens .dsh-lens-side button {
  font: inherit; color: inherit; background: transparent; border: 0; cursor: pointer;
}
.dsh-lens .dsh-lens-views button { padding: 0.35rem 0.8rem; }
.dsh-lens .dsh-lens-views button[aria-pressed="true"] { background: color-mix(in srgb, currentColor 14%, transparent); }
.dsh-lens form { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.dsh-lens input, .dsh-lens select {
  font: inherit; color: inherit; background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 0.4rem; padding: 0.35rem 0.55rem;
}
.dsh-lens input { min-width: 14rem; }
.dsh-lens form button, .dsh-lens .dsh-lens-zoom button {
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 0.4rem; padding: 0.35rem 0.7rem;
}
.dsh-lens .dsh-lens-summary { margin: 0; opacity: 0.8; }
.dsh-lens .dsh-lens-body { flex: 1; min-height: 0; display: flex; gap: 0.75rem; }
.dsh-lens .dsh-lens-stage {
  position: relative; flex: 1; min-width: 0; overflow: hidden; border-radius: 0.75rem;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  background:
    linear-gradient(color-mix(in srgb, currentColor 7%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, currentColor 7%, transparent) 1px, transparent 1px);
  background-size: 24px 24px;
  touch-action: none;
}
.dsh-lens .dsh-lens-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.dsh-lens .dsh-lens-node {
  position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 0.1rem;
  padding: 0.35rem 0.6rem; border-radius: 0.55rem; text-align: left; cursor: pointer;
  color: #f8fafc; border: 2px solid transparent; box-shadow: 0 1px 2px rgb(0 0 0 / 18%);
}
.dsh-lens .dsh-lens-node[aria-pressed="true"] { border-color: #f8fafc; }
.dsh-lens .dsh-lens-node strong, .dsh-lens .dsh-lens-node span {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-lens .dsh-lens-node span { opacity: 0.85; font-size: 0.75rem; }
.dsh-lens .dsh-lens-zoom { position: absolute; right: 0.6rem; bottom: 0.6rem; display: flex; gap: 0.35rem; }
.dsh-lens .dsh-lens-zoom button { background: color-mix(in srgb, Canvas 88%, transparent); }
.dsh-lens .dsh-lens-empty {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 1rem; text-align: center;
}
.dsh-lens .dsh-lens-side {
  width: 16rem; flex: none; overflow: auto; padding: 0.75rem;
  border-radius: 0.75rem; border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
.dsh-lens .dsh-lens-side h2 { margin: 0 0 0.35rem; font-size: 0.95rem; }
.dsh-lens .dsh-lens-side p, .dsh-lens .dsh-lens-side li { margin: 0.2rem 0; }
.dsh-lens .dsh-lens-side ul { margin: 0.35rem 0 0.75rem; padding: 0; list-style: none; }
.dsh-lens .dsh-lens-side button { padding: 0; text-align: left; text-decoration: underline; }
.dsh-lens .dsh-lens-error { color: #b91c1c; }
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
  }, [view, target, depth, overlayTick])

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
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setTarget(draft.trim())
          }}
        >
          <input
            aria-label="Focus file or symbol"
            placeholder={view === 'calls' ? 'Symbol or file' : 'File or symbol'}
            value={draft}
            onChange={(event) => { setDraft(event.target.value) }}
          />
          <label>
            Depth{' '}
            <select
              aria-label="Traversal depth"
              value={depth}
              onChange={(event) => { setDepth(Number(event.target.value)) }}
            >
              {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <button type="submit">Show</button>
          <button
            type="button"
            onClick={() => {
              setDraft('')
              setTarget('')
            }}
          >
            Workspace
          </button>
        </form>
      </header>
      <p className="dsh-lens-summary">
        {loading ? 'Indexing the workspace…' : error ? error : payload?.summary}
        {payload?.truncated ? ' The graph is trimmed to the most connected nodes.' : ''}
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
            <p>Select a node to see its file, kind, and neighbors. Drag the background to pan, and scroll to zoom.</p>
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
      onPointerUp={(event) => {
        if (drag.current?.pointer === event.pointerId) drag.current = undefined
      }}
    >
      <div
        className="dsh-lens-world"
        style={{
          width: layout.width,
          height: layout.height,
          transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`,
        }}
      >
        <svg width={layout.width} height={layout.height} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
          {payload?.edges.map((edge) => {
            const from = placed.get(edge.from)
            const to = placed.get(edge.to)
            if (!from || !to) return null
            const x1 = from.x + NODE_WIDTH
            const y1 = from.y + NODE_HEIGHT / 2
            const x2 = to.x
            const y2 = to.y + NODE_HEIGHT / 2
            const bend = Math.max(36, Math.abs(x2 - x1) / 2)
            return (
              <path
                key={`${edge.from}->${edge.to}:${edge.relation}`}
                d={edge.from === edge.to
                  ? `M ${from.x + NODE_WIDTH - 8} ${from.y + 8} C ${from.x + NODE_WIDTH + 28} ${from.y - 20}, ${from.x + NODE_WIDTH + 28} ${from.y + 28}, ${from.x + NODE_WIDTH - 8} ${from.y + 16}`
                  : `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.45}
                strokeWidth={1.4}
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
        <button type="button" aria-label="Zoom out" onClick={() => { zoomFromCenter(1 / 1.2) }}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => { zoomFromCenter(1.2) }}>+</button>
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
  const subtitle = node.kind === 'file' || node.kind === 'component' ? node.kind : `${node.kind} · ${fileName(node.filePath)}`
  return (
    <button
      type="button"
      data-lens-node=""
      className="dsh-lens-node"
      aria-pressed={pressed}
      style={{
        left: place.x,
        top: place.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        background: KIND_COLOR[node.kind] ?? '#475569',
      }}
      onClick={() => { onSelect(node.id) }}
    >
      <strong>{node.name}</strong>
      <span>{subtitle}</span>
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
  return (
    <>
      <h2>{node.name}</h2>
      <p>{node.kind}</p>
      <p>{node.line !== undefined ? `${node.filePath}:${node.line}` : node.filePath}</p>
      <p>
        <button type="button" onClick={() => { onFocus(node.id) }}>Focus this node</button>
      </p>
      <NeighborList title="Outgoing" edges={outgoing} end="to" byId={byId} onSelect={onSelect} />
      <NeighborList title="Incoming" edges={incoming} end="from" byId={byId} onSelect={onSelect} />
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
  edges: { from: string; to: string; relation: string }[]
  end: 'from' | 'to'
  byId: Map<string, LensViewNode>
  onSelect: (id: string) => void
}) {
  return (
    <>
      <p>{title}</p>
      {edges.length === 0 ? <p>None in this view.</p> : (
        <ul>
          {edges.map((edge) => {
            const id = edge[end]
            const neighbor = byId.get(id)
            return (
              <li key={`${edge.from}->${edge.to}:${edge.relation}`}>
                <button type="button" onClick={() => { onSelect(id) }}>
                  {neighbor?.name ?? id}
                </button>
                {' '}
                <span>({edge.relation})</span>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

function fileName(filePath: string): string {
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] || filePath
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
