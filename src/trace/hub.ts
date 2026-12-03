/**
 * In-memory trace plus the correction file the graph overlay reads back.
 * @module @trench-xinxin/dsh-tool-lens/trace/hub
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  emptyTrace,
  ingestAssistantFrame,
  ingestCorrection,
  ingestSessionEvent,
  toPayload,
  withCorrections,
  type TraceState,
} from './fold.ts'
import {
  graphFacts,
  type LensCorrection,
  type LensGraphFact,
  type LensTracePayload,
} from './payload.ts'

export interface CorrectionStore {
  /** Corrections already on disk, oldest first. */
  load(): LensCorrection[]
  /** Replace the stored corrections. */
  save(corrections: readonly LensCorrection[]): void
}

/**
 * Keep corrections in memory. Tests use this in place of the workspace file.
 * @param initial - corrections already recorded.
 * @returns a store that serves that list.
 */
export function memoryCorrectionStore(initial: readonly LensCorrection[] = []): CorrectionStore {
  let corrections = [...initial]
  return {
    load: () => corrections.map((correction) => ({ ...correction })),
    save(next) { corrections = next.map((correction) => ({ ...correction })) },
  }
}

/**
 * Persist corrections under `<workspace>/.dsh/lens-corrections.json`.
 * A missing or unreadable file starts empty. The AST index never reads this file;
 * the graph route applies it as an overlay.
 * @param workspaceRoot - directory whose `.dsh` folder holds the file.
 * @returns a store bound to that directory.
 */
export function fileCorrectionStore(workspaceRoot: () => string): CorrectionStore {
  let cached: LensCorrection[] | undefined
  const pathFor = () => join(workspaceRoot(), '.dsh', 'lens-corrections.json')
  return {
    load() {
      cached ??= readCorrections(pathFor())
      return cached.map((correction) => ({ ...correction }))
    },
    save(next) {
      cached = next.map((correction) => ({ ...correction }))
      writeCorrections(pathFor(), cached)
    },
  }
}

/**
 * Session trace the Web UI reads, fed by host events.
 */
export class LensTraceHub {
  private state: TraceState
  private readonly listeners = new Set<(payload: LensTracePayload) => void>()
  private silent = false

  /**
   * @param corrections - where a saved correction is kept.
   */
  constructor(private readonly corrections: CorrectionStore) {
    this.state = withCorrections(emptyTrace(), corrections.load())
  }

  /** Current page payload. */
  snapshot(): LensTracePayload {
    return toPayload(this.state)
  }

  /** Graph facts currently asserted by corrections. */
  overlay(): LensGraphFact[] {
    return graphFacts(this.state.corrections)
  }

  /**
   * Hear every later snapshot.
   * @param listener - called with the full payload after each visible change.
   * @returns a disposer that stops delivery.
   */
  subscribe(listener: (payload: LensTracePayload) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Fold one committed session event and publish when the page would change.
   * @param sessionId - session that owns the event.
   * @param event - `session/event` payload.
   */
  ingestSessionEvent(sessionId: string, event: unknown): void {
    this.apply(ingestSessionEvent(this.state, sessionId, event))
  }

  /**
   * Fold one live assistant frame.
   * @param sessionId - session whose agent is streaming.
   * @param frame - `agent/assistant-stream` frame.
   */
  ingestAssistantFrame(sessionId: string, frame: unknown): void {
    this.apply(ingestAssistantFrame(this.state, sessionId, frame))
  }

  /**
   * Fold a session log without publishing until the last event.
   * @param sessionId - session that owns the log.
   * @param events - events already committed, oldest first.
   */
  replay(sessionId: string, events: readonly unknown[]): void {
    this.silent = true
    try {
      for (const event of events) this.ingestSessionEvent(sessionId, event)
    } finally {
      this.silent = false
      this.emit()
    }
  }

  /**
   * Record a correction and publish the new snapshot.
   * @param input - posted JSON.
   * @param now - unix milliseconds stored on the correction.
   * @returns the snapshot, or an error message when the correction was refused.
   */
  correct(input: unknown, now = Date.now()): { payload: LensTracePayload } | { error: string } {
    const next = ingestCorrection(this.state, input, now)
    if ('error' in next) return next
    this.apply(next)
    return { payload: this.snapshot() }
  }

  private apply(next: TraceState): void {
    if (next === this.state) return
    if (next.corrections !== this.state.corrections) this.corrections.save(next.corrections)
    const visible = next.revision !== this.state.revision
    this.state = next
    if (visible && !this.silent) this.emit()
  }

  private emit(): void {
    const payload = this.snapshot()
    for (const listener of [...this.listeners]) {
      try {
        listener(payload)
      } catch {
        this.listeners.delete(listener)
      }
    }
  }
}

function readCorrections(path: string): LensCorrection[] {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { corrections?: unknown }).corrections)) {
      return []
    }
    return (parsed as { corrections: unknown[] }).corrections.flatMap((item) => {
      const correction = correctionOf(item)
      return correction ? [correction] : []
    })
  } catch {
    return []
  }
}

function writeCorrections(path: string, corrections: readonly LensCorrection[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ corrections }, null, 2)}\n`, 'utf8')
}

function correctionOf(value: unknown): LensCorrection | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.recordId !== 'string' || typeof record.text !== 'string') return undefined
  if (typeof record.at !== 'number' || !Number.isFinite(record.at)) return undefined
  const correction: LensCorrection = { id: record.id, recordId: record.recordId, text: record.text, at: record.at }
  if (record.graph === undefined) return correction
  if (typeof record.graph !== 'object' || record.graph === null) return undefined
  const graph = record.graph as Record<string, unknown>
  if ((graph.op !== 'add' && graph.op !== 'remove') || (graph.relation !== 'calls' && graph.relation !== 'imports')) return undefined
  if (typeof graph.from !== 'string' || typeof graph.to !== 'string') return undefined
  correction.graph = { op: graph.op, relation: graph.relation, from: graph.from, to: graph.to }
  return correction
}
