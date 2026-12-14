/**
 * Live query, thought, and tool trace for the DSH Web UI.
 * Rows arrive over the host session stream. Correcting a row records the
 * rewrite and, when From and To are filled, updates the Lens graph.
 *
 * The surface uses the same host tokens as the Lens graph panel.
 * @module @trench-xinxin/dsh-tool-lens/client/trace-page
 */

import { useEffect, useMemo, useRef, useState } from 'react'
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

const KIND_ACCENT: Record<LensTraceKind, string> = {
  query: 'var(--dsw-static-deepseek-500, #4176e6)',
  thought: '#6d5bd0',
  reply: 'var(--dsw-static-green-500, #1f9d55)',
  tool: 'var(--dsw-static-amber-600, #dd8629)',
}

interface CorrectionDraft {
  text: string
  graphOp: 'unchanged' | 'add' | 'remove'
  relation: 'calls' | 'imports'
  from: string
  to: string
}

const PAGE_STYLE = `
.dsh-lens-trace, .dsh-lens-trace * { box-sizing: border-box; }
.dsh-lens-trace {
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
.dsh-lens-trace button, .dsh-lens-trace input, .dsh-lens-trace select, .dsh-lens-trace textarea { font: inherit; color: inherit; }
.dsh-lens-trace button { background: transparent; border: 0; cursor: pointer; }
.dsh-lens-trace header.dsh-lens-trace-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px;
}
.dsh-lens-trace h1 {
  margin: 0; font-size: 16px; font-weight: 600; line-height: var(--lens-control);
  letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-live {
  display: inline-flex; align-items: center; gap: 6px; height: var(--lens-control);
  margin: 0; padding: 0 10px; border-radius: var(--lens-radius);
  background: color-mix(in srgb, var(--lens-ink) 8%, transparent);
  color: var(--lens-secondary); font-size: 13px; font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-live i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--lens-caption);
}
.dsh-lens-trace .dsh-lens-trace-live[data-connected="true"] { color: var(--lens-ink); }
.dsh-lens-trace .dsh-lens-trace-live[data-connected="true"] i {
  background: var(--dsw-static-green-500, #1f9d55);
}
.dsh-lens-trace .dsh-lens-trace-summary {
  margin: -4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-body { flex: 1; min-height: 0; display: flex; gap: 12px; }
.dsh-lens-trace .dsh-lens-trace-stage {
  flex: 1; min-width: 0; min-height: 0; overflow: auto;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line);
  background-color: var(--lens-canvas);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--lens-ink) 9%, transparent) 0.7px, transparent 0.85px);
  background-size: 20px 20px;
  padding: 12px;
}
.dsh-lens-trace ol {
  margin: 0; padding: 0; list-style: none;
  display: flex; flex-direction: column; gap: 8px;
}
.dsh-lens-trace article {
  --row-accent: var(--lens-accent);
  border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong);
  background:
    linear-gradient(var(--row-accent), var(--row-accent)) left / 3px 100% no-repeat,
    var(--lens-fill);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lens-ink) 6%, transparent);
  padding: 10px 12px 12px 14px;
}
.dsh-lens-trace article[data-status="live"] {
  border-color: color-mix(in srgb, var(--row-accent) 55%, var(--lens-line-strong));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--row-accent) 14%, transparent);
}
.dsh-lens-trace article header {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.dsh-lens-trace article h2 {
  margin: 0; min-width: 0; font-size: 13px; font-weight: 600; line-height: 18px;
  letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-kind {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-kind i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--row-accent);
}
.dsh-lens-trace .dsh-lens-trace-chip {
  margin-left: auto; font-size: 11px; line-height: 16px; font-weight: 500;
  color: var(--lens-tertiary);
}
.dsh-lens-trace article[data-status="live"] .dsh-lens-trace-chip { color: var(--row-accent); }
.dsh-lens-trace pre {
  margin: 8px 0 0; white-space: pre-wrap; word-break: break-word;
  font-family: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', Consolas, 'Liberation Mono', Menlo, Courier);
  font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-original {
  margin: 6px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary);
}
.dsh-lens-trace .dsh-lens-trace-session {
  margin: 6px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary);
}
.dsh-lens-trace .dsh-lens-trace-correct,
.dsh-lens-trace .dsh-lens-trace-cancel {
  height: var(--lens-control); margin-top: 10px; padding: 0 12px;
  border-radius: var(--lens-radius); border: 0.5px solid var(--lens-line-strong);
  background: var(--lens-fill); font-weight: 500;
}
.dsh-lens-trace form { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.dsh-lens-trace form label {
  display: flex; flex-direction: column; gap: 4px; min-width: 0;
  font-size: 12px; line-height: 18px; font-weight: 500; color: var(--lens-secondary);
}
.dsh-lens-trace input, .dsh-lens-trace select, .dsh-lens-trace textarea {
  width: 100%; border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill); color: var(--lens-ink);
}
.dsh-lens-trace input, .dsh-lens-trace select { height: var(--lens-control); padding: 0 10px; }
.dsh-lens-trace textarea { min-height: 4.5rem; padding: 8px 10px; resize: vertical; line-height: 20px; }
.dsh-lens-trace input::placeholder { color: var(--lens-caption); }
.dsh-lens-trace select {
  appearance: none; padding-right: 26px; cursor: pointer;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%2381858c' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/></svg>");
  background-repeat: no-repeat; background-position: right 8px center;
}
.dsh-lens-trace input:focus-visible, .dsh-lens-trace select:focus-visible,
.dsh-lens-trace textarea:focus-visible, .dsh-lens-trace button:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--lens-accent));
  outline-offset: 1px;
}
.dsh-lens-trace .dsh-lens-trace-fields { display: flex; flex-wrap: wrap; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-fields label { flex: 1; min-width: 8rem; }
.dsh-lens-trace .dsh-lens-trace-row { display: flex; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-actions { display: flex; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-save {
  height: var(--lens-control); padding: 0 12px; border-radius: var(--lens-radius);
  background: var(--lens-primary); color: var(--lens-primary-ink); font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-save:disabled { opacity: 0.55; cursor: default; }
.dsh-lens-trace .dsh-lens-trace-cancel { margin-top: 0; }
@media (hover: hover) {
  .dsh-lens-trace .dsh-lens-trace-save:hover { background: var(--lens-primary-hover); }
  .dsh-lens-trace .dsh-lens-trace-correct:hover,
  .dsh-lens-trace .dsh-lens-trace-cancel:hover { background: var(--lens-hover); }
}
.dsh-lens-trace aside {
  width: 18.5rem; flex: none; min-height: 0; overflow: auto; padding: 0;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line); background: var(--lens-fill);
}
.dsh-lens-trace .dsh-lens-trace-side-head {
  position: sticky; top: 0; z-index: 1;
  padding: 14px 14px 12px; background: var(--lens-fill);
  border-bottom: 0.5px solid var(--lens-line);
}
.dsh-lens-trace .dsh-lens-trace-side-kicker {
  margin: 0; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace aside h2 {
  margin: 2px 0 0; font-size: 15px; font-weight: 600; line-height: 20px; letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-side-body { padding: 0 14px 16px; }
.dsh-lens-trace .dsh-lens-trace-hint {
  margin: 14px 0 0; font-size: 13px; line-height: 20px; color: var(--lens-secondary);
}
.dsh-lens-trace aside ul { margin: 12px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.dsh-lens-trace aside li {
  padding: 6px 8px; border-radius: 6px; font-size: 13px; line-height: 18px; font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-error {
  margin: 12px 0 0; color: var(--dsw-static-red-400, #dc2626); font-size: 13px; line-height: 20px;
}
.dsh-lens-trace .dsh-lens-trace-empty {
  min-height: 12rem; display: grid; place-items: center; padding: 24px; text-align: center;
  color: var(--lens-secondary); font-size: 13px; line-height: 20px;
}
.dsh-lens-trace .dsh-lens-trace-sketch { width: 100%; height: auto; display: block; margin-top: 12px; }
.dsh-lens-trace .dsh-lens-trace-sketch path {
  stroke: var(--lens-accent); stroke-width: 1.6; fill: none; stroke-linecap: round;
}
.dsh-lens-trace .dsh-lens-trace-sketch text {
  fill: var(--lens-secondary); font-size: 12px; font-family: inherit;
}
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
  const [drafts, setDrafts] = useState<Record<string, CorrectionDraft>>({})
  const shownRevision = useRef(-1)
  const acceptNextSnapshot = useRef(true)
  const editingRef = useRef<string | undefined>(undefined)
  const formKey = useRef<string | undefined>(undefined)
  const draftLinks = useRef<Record<string, string[]>>({})

  const linkDraft = (from: string, to: string) => {
    const add = (left: string, right: string) => {
      const list = draftLinks.current[left] ?? []
      if (!list.includes(right)) draftLinks.current[left] = [...list, right]
    }
    add(from, to)
    add(to, from)
  }

  const forgetDraft = (ids: readonly string[]): Set<string> => {
    const drop = new Set<string>()
    const visit = (id: string) => {
      if (drop.has(id)) return
      drop.add(id)
      for (const linked of draftLinks.current[id] ?? []) visit(linked)
    }
    for (const id of ids) visit(id)
    setDrafts((current) => {
      let changed = false
      const next = { ...current }
      for (const id of drop) {
        if (id in next) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : current
    })
    for (const id of drop) delete draftLinks.current[id]
    return drop
  }

  const closeIfOwned = (owned: ReadonlySet<string>) => {
    if (!editingRef.current || !owned.has(editingRef.current)) return
    editingRef.current = undefined
    formKey.current = undefined
    setEditing(undefined)
  }

  const adopt = (next: LensTracePayload, source: 'stream' | 'save'): boolean => {
    const fresh = source === 'stream' && acceptNextSnapshot.current
    if (source === 'stream') acceptNextSnapshot.current = false
    if (!fresh && shownRevision.current >= 0 && next.revision < shownRevision.current) return false
    shownRevision.current = next.revision
    setPayload(next)
    const currentId = editingRef.current
    if (!currentId || next.records.some((record) => record.id === currentId)) return true
    const settled = next.records.find((record) => record.supersedes?.includes(currentId))
    if (!settled) return true
    setDrafts((current) => {
      const prior = current[currentId]
      return prior ? { ...current, [settled.id]: prior } : current
    })
    linkDraft(currentId, settled.id)
    editingRef.current = settled.id
    setEditing(settled.id)
    return true
  }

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
      adopt(parsed, 'stream')
      setError(undefined)
    }
    source.addEventListener('snapshot', onSnapshot)
    source.onopen = () => {
      setConnected(true)
      acceptNextSnapshot.current = true
    }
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
      <header className="dsh-lens-trace-toolbar">
        <h1>Lens trace</h1>
        <p className="dsh-lens-trace-live" data-connected={connected ? 'true' : 'false'}>
          <i />
          {connected ? 'Live' : 'Connecting to the agent session…'}
        </p>
      </header>
      <p className="dsh-lens-trace-summary">
        Prompts, reasoning, and tool calls from this session. A correction can add or remove an edge on the Lens graph.
      </p>
      <div className="dsh-lens-trace-body">
        <div className="dsh-lens-trace-stage">
          <ol aria-live="polite" aria-label="Agent trace">
            {(payload?.records.length ?? 0) === 0 ? (
              <li className="dsh-lens-trace-empty">
                Waiting for this session. Prompts, reasoning, and tool calls show up here as the agent runs, including tokens that are still streaming.
              </li>
            ) : payload?.records.map((record) => {
              const pinned = formKey.current
              const key = pinned && (record.id === pinned || record.supersedes?.includes(pinned))
                ? pinned
                : record.supersedes?.[0] ?? record.id
              return (
              <li key={key}>
                <TraceRow
                  record={record}
                  draft={drafts[record.id] ?? record.supersedes?.map((id) => drafts[id]).find((item) => item !== undefined)}
                  showSession={sessions.size > 1}
                  editing={editing === record.id}
                  onEdit={() => {
                    formKey.current = record.supersedes?.[0] ?? record.id
                    editingRef.current = record.id
                    setEditing(record.id)
                  }}
                  onCancel={() => {
                    closeIfOwned(forgetDraft([record.id, ...(record.supersedes ?? [])]))
                  }}
                  onDraft={(draft) => { setDrafts((current) => ({ ...current, [record.id]: draft })) }}
                  onSaved={(next) => {
                    const owned = [record.id, ...(record.supersedes ?? [])]
                    adopt(next, 'save')
                    closeIfOwned(forgetDraft(owned))
                    setError(undefined)
                    window.dispatchEvent(new CustomEvent(LENS_GRAPH_REFRESH_EVENT))
                  }}
                  onError={setError}
                />
              </li>
              )
            })}
          </ol>
        </div>
        <aside>
          <div className="dsh-lens-trace-side-head">
            <p className="dsh-lens-trace-side-kicker">Lens</p>
            <h2>Graph overlay</h2>
          </div>
          <div className="dsh-lens-trace-side-body">
            <OverlaySketch facts={payload?.overlay ?? []} />
            {error ? <p className="dsh-lens-trace-error">{error}</p> : null}
          </div>
        </aside>
      </div>
    </section>
  )
}

function TraceRow({
  record,
  draft,
  showSession,
  editing,
  onEdit,
  onCancel,
  onDraft,
  onSaved,
  onError,
}: {
  record: LensTraceRecord
  draft: CorrectionDraft | undefined
  showSession: boolean
  editing: boolean
  onEdit: () => void
  onCancel: () => void
  onDraft: (draft: CorrectionDraft) => void
  onSaved: (payload: LensTracePayload) => void
  onError: (message: string) => void
}) {
  const shown = record.correctedText ?? record.text
  return (
    <article data-lens-kind={record.kind} data-status={record.status} style={{ ['--row-accent' as string]: KIND_ACCENT[record.kind] }}>
      <header>
        <span className="dsh-lens-trace-kind"><i />{KIND_LABEL[record.kind]}</span>
        <h2>{record.title}</h2>
        {record.status === 'live' ? <span className="dsh-lens-trace-chip">streaming</span> : null}
        {record.correctedText !== undefined ? <span className="dsh-lens-trace-chip">corrected</span> : null}
      </header>
      {showSession ? <p className="dsh-lens-trace-session">{record.sessionId}</p> : null}
      <pre>{shown}</pre>
      {record.correctedText !== undefined ? <p className="dsh-lens-trace-original">Original: {record.text}</p> : null}
      {editing ? (
        <CorrectionForm
          record={record}
          draft={draft}
          onDraft={onDraft}
          onCancel={onCancel}
          onSaved={onSaved}
          onError={onError}
        />
      ) : (
        <button type="button" className="dsh-lens-trace-correct" onClick={onEdit}>Correct</button>
      )}
    </article>
  )
}

function CorrectionForm({
  record,
  draft,
  onDraft,
  onCancel,
  onSaved,
  onError,
}: {
  record: LensTraceRecord
  draft: CorrectionDraft | undefined
  onDraft: (draft: CorrectionDraft) => void
  onCancel: () => void
  onSaved: (payload: LensTracePayload) => void
  onError: (message: string) => void
}) {
  const [text, setText] = useState(draft?.text ?? record.correctedText ?? record.text)
  const [graphOp, setGraphOp] = useState<'unchanged' | 'add' | 'remove'>(draft?.graphOp ?? 'unchanged')
  const [relation, setRelation] = useState<'calls' | 'imports'>(draft?.relation ?? 'calls')
  const [from, setFrom] = useState(draft?.from ?? '')
  const [to, setTo] = useState(draft?.to ?? '')
  const [saving, setSaving] = useState(false)

  const onDraftRef = useRef(onDraft)
  onDraftRef.current = onDraft
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved
  useEffect(() => {
    onDraftRef.current({ text, graphOp, relation, from, to })
  }, [text, graphOp, relation, from, to])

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
            onSavedRef.current(parsed)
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
      <div className="dsh-lens-trace-fields">
        <label>
          Graph
          <select aria-label="Graph change" value={graphOp} onChange={(event) => { setGraphOp(event.target.value as 'unchanged' | 'add' | 'remove') }}>
            <option value="unchanged">Leave the graph unchanged</option>
            <option value="add">Add an edge</option>
            <option value="remove">Remove an edge</option>
          </select>
        </label>
        {graphOp !== 'unchanged' ? (
          <label>
            Relation
            <select aria-label="Edge relation" value={relation} onChange={(event) => { setRelation(event.target.value as 'calls' | 'imports') }}>
              <option value="calls">calls</option>
              <option value="imports">imports</option>
            </select>
          </label>
        ) : null}
      </div>
      {graphOp !== 'unchanged' ? (
        <div className="dsh-lens-trace-row">
          <input aria-label="From symbol or file" placeholder="From" value={from} onChange={(event) => { setFrom(event.target.value) }} />
          <input aria-label="To symbol or file" placeholder="To" value={to} onChange={(event) => { setTo(event.target.value) }} />
        </div>
      ) : null}
      <div className="dsh-lens-trace-actions">
        <button type="submit" className="dsh-lens-trace-save" disabled={saving}>Save correction</button>
        <button type="button" className="dsh-lens-trace-cancel" onClick={onCancel}>Cancel</button>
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
      <p className="dsh-lens-trace-hint">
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
        <svg className="dsh-lens-trace-sketch" viewBox={`0 0 ${Math.max(layout.width, 1)} ${Math.max(layout.height, 1)}`} role="img" aria-label="Corrected graph edges">
          {added.map((fact) => {
            const from = placed.get(fact.from)
            const to = placed.get(fact.to)
            if (!from || !to) return null
            return (
              <path
                key={`${fact.from}:${fact.to}:${fact.relation}`}
                d={`M ${from.x + 28} ${from.y + 16} L ${to.x} ${to.y + 16}`}
              />
            )
          })}
          {layout.nodes.map((node) => (
            <text key={node.id} x={node.x} y={node.y + 20}>{node.id}</text>
          ))}
        </svg>
      ) : null}
    </>
  )
}
