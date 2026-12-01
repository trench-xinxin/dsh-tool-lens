/**
 * Live query, thought, and tool trace for the DSH Web UI.
 * Rows arrive over the host session stream. Correcting a row records the
 * rewrite and, when From and To are filled, updates the Lens graph.
 * @module @trench-xinxin/dsh-tool-lens/client/trace-page
 */

import { useEffect, useMemo, useState } from 'react'
import { layoutGraph } from '../view/layout.ts'
import {
  LENS_GRAPH_REFRESH_EVENT,
  LENS_TRACE_CORRECTION_PATH,
  LENS_TRACE_PATH,
  parseLensTracePayload,
  type LensGraphFact,
  type LensTraceKind,
  type LensTracePayload,
  type LensTraceRecord,
} from '../trace/payload.ts'

const KIND_LABEL: Record<LensTraceKind, string> = {
  query: 'Query',
  thought: 'Thought',
  reply: 'Reply',
  tool: 'Tool',
}

const PAGE_STYLE = `
.dsh-lens-trace, .dsh-lens-trace * { box-sizing: border-box; }
.dsh-lens-trace {
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem 1.25rem;
  color: inherit;
  font: 13px/1.45 ui-sans-serif, system-ui, sans-serif;
}
.dsh-lens-trace header { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: baseline; }
.dsh-lens-trace h1 { margin: 0; font-size: 1.05rem; font-weight: 650; }
.dsh-lens-trace .dsh-lens-trace-live { opacity: 0.75; }
.dsh-lens-trace .dsh-lens-trace-live[data-connected="true"] { opacity: 1; }
.dsh-lens-trace .dsh-lens-trace-body { flex: 1; min-height: 0; display: flex; gap: 0.75rem; }
.dsh-lens-trace ol {
  flex: 1; min-width: 0; margin: 0; padding: 0; list-style: none; overflow: auto;
  display: flex; flex-direction: column; gap: 0.5rem;
}
.dsh-lens-trace article {
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  border-radius: 0.7rem; padding: 0.65rem 0.75rem;
}
.dsh-lens-trace article[data-status="live"] { border-style: dashed; }
.dsh-lens-trace article header { display: flex; gap: 0.5rem; align-items: center; }
.dsh-lens-trace article h2 { margin: 0; font-size: 0.92rem; font-weight: 650; }
.dsh-lens-trace .dsh-lens-trace-kind {
  font-size: 0.72rem; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.7;
}
.dsh-lens-trace pre {
  margin: 0.45rem 0 0; white-space: pre-wrap; word-break: break-word; font: 12px/1.45 ui-monospace, monospace;
}
.dsh-lens-trace .dsh-lens-trace-original { margin: 0.35rem 0 0; opacity: 0.65; }
.dsh-lens-trace button, .dsh-lens-trace select, .dsh-lens-trace input, .dsh-lens-trace textarea {
  font: inherit; color: inherit; background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 0.4rem;
}
.dsh-lens-trace button { padding: 0.3rem 0.65rem; cursor: pointer; }
.dsh-lens-trace textarea, .dsh-lens-trace input, .dsh-lens-trace select { padding: 0.35rem 0.5rem; width: 100%; }
.dsh-lens-trace textarea { min-height: 4.5rem; resize: vertical; }
.dsh-lens-trace form { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.55rem; }
.dsh-lens-trace .dsh-lens-trace-row { display: flex; gap: 0.4rem; }
.dsh-lens-trace aside {
  width: 18rem; flex: none; overflow: auto; padding: 0.75rem;
  border-radius: 0.75rem; border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
.dsh-lens-trace aside h2 { margin: 0 0 0.35rem; font-size: 0.95rem; }
.dsh-lens-trace aside ul { margin: 0.35rem 0; padding-left: 1rem; }
.dsh-lens-trace .dsh-lens-trace-error { color: #b91c1c; }
.dsh-lens-trace .dsh-lens-trace-empty { opacity: 0.8; }
.dsh-lens-trace svg { width: 100%; height: auto; display: block; margin-top: 0.5rem; }
`

/**
 * Sidebar glyph for the trace panel.
 * @param props - icon size requested by the sidebar row.
 * @returns a short chain of steps.
 */
export function LensTraceIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="3" cy="3.5" r="1.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="8" cy="8" r="1.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="13" cy="12.5" r="1.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.2 4.6 6.6 6.8M9.4 9.2 11.8 11.4" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

/**
 * Live trace page registered into the layout `main` slot.
 * @returns the session trace and its correction form.
 */
export function LensTracePage() {
  const [payload, setPayload] = useState<LensTracePayload | undefined>()
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [editing, setEditing] = useState<string | undefined>()

  useEffect(() => {
    if (typeof EventSource !== 'function') {
      setError('This browser cannot open the live trace.')
      return undefined
    }
    let source: EventSource
    try {
      source = new EventSource(LENS_TRACE_PATH)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return undefined
    }
    const onSnapshot = (event: Event) => {
      const data = (event as MessageEvent).data
      let parsed: LensTracePayload | undefined
      try {
        parsed = parseLensTracePayload(JSON.parse(String(data)))
      } catch {
        parsed = undefined
      }
      if (!parsed) {
        setError('Trace response was not a Lens trace.')
        return
      }
      setPayload(parsed)
      setError(undefined)
    }
    source.addEventListener('snapshot', onSnapshot)
    source.onopen = () => { setConnected(true) }
    source.onerror = () => { setConnected(false) }
    return () => {
      source.removeEventListener('snapshot', onSnapshot)
      source.close()
    }
  }, [])

  const sessions = new Set(payload?.records.map((record) => record.sessionId) ?? [])

  return (
    <section className="dsh-lens-trace">
      <style>{PAGE_STYLE}</style>
      <header>
        <h1>Lens trace</h1>
        <p className="dsh-lens-trace-live" data-connected={connected ? 'true' : 'false'}>
          {connected ? 'Live' : 'Connecting to the agent session…'}
        </p>
      </header>
      <div className="dsh-lens-trace-body">
        <ol aria-live="polite" aria-label="Agent trace">
          {(payload?.records.length ?? 0) === 0 ? (
            <li className="dsh-lens-trace-empty">
              Waiting for this session. Prompts, reasoning, and tool calls show up here as the agent runs, including tokens that are still streaming.
            </li>
          ) : payload?.records.map((record) => (
            <li key={record.id}>
              <TraceRow
                record={record}
                showSession={sessions.size > 1}
                editing={editing === record.id}
                onEdit={() => { setEditing(record.id) }}
                onCancel={() => { setEditing(undefined) }}
                onSaved={(next) => {
                  setPayload(next)
                  setEditing(undefined)
                  setError(undefined)
                  window.dispatchEvent(new CustomEvent(LENS_GRAPH_REFRESH_EVENT))
                }}
                onError={setError}
              />
            </li>
          ))}
        </ol>
        <aside>
          <h2>Lens graph</h2>
          <OverlaySketch facts={payload?.overlay ?? []} />
          {error ? <p className="dsh-lens-trace-error">{error}</p> : null}
        </aside>
      </div>
    </section>
  )
}

function TraceRow({
  record,
  showSession,
  editing,
  onEdit,
  onCancel,
  onSaved,
  onError,
}: {
  record: LensTraceRecord
  showSession: boolean
  editing: boolean
  onEdit: () => void
  onCancel: () => void
  onSaved: (payload: LensTracePayload) => void
  onError: (message: string) => void
}) {
  const shown = record.correctedText ?? record.text
  return (
    <article data-lens-kind={record.kind} data-status={record.status}>
      <header>
        <span className="dsh-lens-trace-kind">{KIND_LABEL[record.kind]}</span>
        <h2>{record.title}</h2>
        {record.status === 'live' ? <span>streaming</span> : null}
        {record.correctedText !== undefined ? <span>corrected</span> : null}
      </header>
      {showSession ? <p>{record.sessionId}</p> : null}
      <pre>{shown}</pre>
      {record.correctedText !== undefined ? <p className="dsh-lens-trace-original">Original: {record.text}</p> : null}
      {editing ? (
        <CorrectionForm
          record={record}
          onCancel={onCancel}
          onSaved={onSaved}
          onError={onError}
        />
      ) : (
        <button type="button" onClick={onEdit}>Correct</button>
      )}
    </article>
  )
}

function CorrectionForm({
  record,
  onCancel,
  onSaved,
  onError,
}: {
  record: LensTraceRecord
  onCancel: () => void
  onSaved: (payload: LensTracePayload) => void
  onError: (message: string) => void
}) {
  const [text, setText] = useState(record.correctedText ?? record.text)
  const [graphOp, setGraphOp] = useState<'unchanged' | 'add' | 'remove'>('unchanged')
  const [relation, setRelation] = useState<'calls' | 'imports'>('calls')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [saving, setSaving] = useState(false)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const body: {
          recordId: string
          text: string
          graph?: LensGraphFact
        } = { recordId: record.id, text }
        if (graphOp !== 'unchanged') body.graph = { op: graphOp, relation, from, to }
        setSaving(true)
        fetch(LENS_TRACE_CORRECTION_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        })
          .then(async (response) => {
            const payload: unknown = await response.json().catch(() => undefined)
            if (!response.ok) {
              const message = typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
                ? payload.error
                : `Correction failed (${response.status}).`
              throw new Error(message)
            }
            const parsed = parseLensTracePayload(payload)
            if (!parsed) throw new Error('Correction response was not a Lens trace.')
            onSaved(parsed)
          })
          .catch((cause: unknown) => {
            onError(cause instanceof Error ? cause.message : String(cause))
          })
          .finally(() => { setSaving(false) })
      }}
    >
      <label>
        Corrected record
        <textarea aria-label="Corrected record" value={text} onChange={(event) => { setText(event.target.value) }} />
      </label>
      <label>
        Graph
        <select aria-label="Graph change" value={graphOp} onChange={(event) => { setGraphOp(event.target.value as 'unchanged' | 'add' | 'remove') }}>
          <option value="unchanged">Leave the graph unchanged</option>
          <option value="add">Add an edge</option>
          <option value="remove">Remove an edge</option>
        </select>
      </label>
      {graphOp !== 'unchanged' ? (
        <>
          <label>
            Relation
            <select aria-label="Edge relation" value={relation} onChange={(event) => { setRelation(event.target.value as 'calls' | 'imports') }}>
              <option value="calls">calls</option>
              <option value="imports">imports</option>
            </select>
          </label>
          <div className="dsh-lens-trace-row">
            <input aria-label="From symbol or file" placeholder="From" value={from} onChange={(event) => { setFrom(event.target.value) }} />
            <input aria-label="To symbol or file" placeholder="To" value={to} onChange={(event) => { setTo(event.target.value) }} />
          </div>
        </>
      ) : null}
      <div className="dsh-lens-trace-row">
        <button type="submit" disabled={saving}>Save correction</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function OverlaySketch({ facts }: { facts: readonly LensGraphFact[] }) {
  const added = facts.filter((fact) => fact.op === 'add')
  const layout = useMemo(() => {
    const ids = [...new Set(added.flatMap((fact) => [fact.from, fact.to]))]
    return layoutGraph(ids, added)
  }, [facts])
  const placed = new Map(layout.nodes.map((node) => [node.id, node]))

  if (facts.length === 0) {
    return (
      <p>
        A correction is stored with the session trace. Fill From and To to add or remove a call or import edge. Open Lens to see that edge on the code graph. Call edges show under Calls, import edges under Dependencies.
      </p>
    )
  }

  return (
    <>
      <ul>
        {facts.map((fact) => (
          <li key={`${fact.op}:${fact.relation}:${fact.from}:${fact.to}`}>
            {fact.op === 'add' ? 'Added' : 'Removed'} {fact.relation}: {fact.from} → {fact.to}
          </li>
        ))}
      </ul>
      {added.length > 0 ? (
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Corrected graph edges">
          {added.map((fact) => {
            const from = placed.get(fact.from)
            const to = placed.get(fact.to)
            if (!from || !to) return null
            return (
              <path
                key={`${fact.from}:${fact.to}:${fact.relation}`}
                d={`M ${from.x + 28} ${from.y + 16} L ${to.x} ${to.y + 16}`}
                stroke="currentColor"
                fill="none"
              />
            )
          })}
          {layout.nodes.map((node) => (
            <text key={node.id} x={node.x} y={node.y + 20} fill="currentColor" fontSize="12">{node.id}</text>
          ))}
        </svg>
      ) : null}
    </>
  )
}
