/**
 * JSON contract for the live Lens trace.
 * Shared by the host route and the Web UI page.
 * @module @trench-xinxin/dsh-tool-lens/trace/payload
 */

/** Sidebar id and the matching `main` slot key. */
export const LENS_TRACE_PANEL_ID = 'lens-trace'

/** Live trace. `?once=1` returns one JSON snapshot; otherwise the body is an SSE stream. */
export const LENS_TRACE_PATH = '/api/lens/trace'

/** `POST` a correction for one trace record. */
export const LENS_TRACE_CORRECTION_PATH = '/api/lens/trace/corrections'

/** Same-tab signal so an open Lens graph refetches after a correction. */
export const LENS_GRAPH_REFRESH_EVENT = 'dsh-lens-graph-refresh'

export type LensTraceKind = 'query' | 'thought' | 'reply' | 'tool'

export interface LensTraceRecord {
  id: string
  kind: LensTraceKind
  status: 'live' | 'settled'
  title: string
  text: string
  sessionId: string
  turn?: number
  step?: number
  toolName?: string
  callId?: string
  /** Set when a person rewrote this row. The original `text` stays underneath. */
  correctedText?: string
  /**
   * Earlier ids of this same row, newest live id first. The page uses them to
   * keep an open correction attached when a streamed row settles.
   */
  supersedes?: string[]
}

/** One graph fact carried by a correction. */
export interface LensGraphFact {
  op: 'add' | 'remove'
  relation: 'calls' | 'imports'
  from: string
  to: string
}

export interface LensCorrection {
  id: string
  recordId: string
  text: string
  graph?: LensGraphFact
  at: number
}

/** What the page renders: the folded session, plus the graph facts corrections assert. */
export interface LensTracePayload {
  revision: number
  records: LensTraceRecord[]
  overlay: LensGraphFact[]
}

export interface LensCorrectionInput {
  recordId: string
  text: string
  graph?: LensGraphFact
}

const KINDS = new Set<LensTraceKind>(['query', 'thought', 'reply', 'tool'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isFact(value: unknown): value is LensGraphFact {
  if (!isRecord(value)) return false
  return (value.op === 'add' || value.op === 'remove')
    && (value.relation === 'calls' || value.relation === 'imports')
    && typeof value.from === 'string'
    && typeof value.to === 'string'
}

function isTraceRecord(value: unknown): value is LensTraceRecord {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && typeof value.kind === 'string' && KINDS.has(value.kind as LensTraceKind)
    && (value.status === 'live' || value.status === 'settled')
    && typeof value.title === 'string'
    && typeof value.text === 'string'
    && typeof value.sessionId === 'string'
    && (value.turn === undefined || typeof value.turn === 'number')
    && (value.step === undefined || typeof value.step === 'number')
    && (value.toolName === undefined || typeof value.toolName === 'string')
    && (value.callId === undefined || typeof value.callId === 'string')
    && (value.correctedText === undefined || typeof value.correctedText === 'string')
    && (value.supersedes === undefined || (Array.isArray(value.supersedes) && value.supersedes.every((id) => typeof id === 'string')))
}

/**
 * Narrow an unknown JSON value to a trace payload.
 * @param value - parsed JSON.
 * @returns the payload, or undefined when the shape does not match.
 */
export function parseLensTracePayload(value: unknown): LensTracePayload | undefined {
  if (!isRecord(value) || typeof value.revision !== 'number' || !Number.isFinite(value.revision)) return undefined
  if (!Array.isArray(value.records) || !value.records.every(isTraceRecord)) return undefined
  if (!Array.isArray(value.overlay) || !value.overlay.every(isFact)) return undefined
  return {
    revision: value.revision,
    records: value.records,
    overlay: value.overlay,
  }
}

/**
 * Last graph fact for each relation and endpoint pair wins.
 * @param corrections - corrections in arrival order.
 * @returns the facts the graph overlay should apply.
 */
export function graphFacts(corrections: readonly LensCorrection[]): LensGraphFact[] {
  const facts = new Map<string, LensGraphFact>()
  for (const correction of corrections) {
    if (!correction.graph) continue
    const fact = correction.graph
    facts.set(`${fact.relation}\0${fact.from}\0${fact.to}`, fact)
  }
  return [...facts.values()]
}

function cleanEndpoint(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 500) return undefined
  return trimmed
}

/**
 * Parse a correction posted by the page.
 * @param value - request JSON.
 * @returns the input, or an error message naming the field that failed.
 */
export function parseCorrectionInput(value: unknown): LensCorrectionInput | { error: string } {
  if (!isRecord(value)) return { error: 'Correction body must be a JSON object.' }
  if (typeof value.recordId !== 'string' || value.recordId.trim().length === 0) {
    return { error: 'Correction "recordId" is required.' }
  }
  if (typeof value.text !== 'string' || value.text.trim().length === 0) {
    return { error: 'Correction "text" is required.' }
  }
  if (value.text.trim().length > 8000) return { error: 'Correction "text" is longer than 8000 characters.' }
  const input: LensCorrectionInput = { recordId: value.recordId, text: value.text.trim() }
  if (value.graph === undefined) return input
  if (!isFact(value.graph)) {
    return { error: 'Correction "graph" must name an add or remove of a calls or imports edge.' }
  }
  const from = cleanEndpoint(value.graph.from)
  const to = cleanEndpoint(value.graph.to)
  if (from === undefined || to === undefined) {
    return { error: 'Correction graph endpoints must be 1 to 500 characters.' }
  }
  if (from === to) return { error: 'Correction graph endpoints must be different.' }
  input.graph = { op: value.graph.op, relation: value.graph.relation, from, to }
  return input
}
