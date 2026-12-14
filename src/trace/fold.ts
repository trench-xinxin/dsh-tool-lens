/**
 * Fold host session events and live assistant frames into a trace.
 * Durable facts come from `session/event`. Tokens that are still streaming
 * come from `agent/assistant-stream` and are replaced when the matching
 * assistant message is committed.
 * @module @trench-xinxin/dsh-tool-lens/trace/fold
 */

import {
  graphFacts,
  parseCorrectionInput,
  type LensCorrection,
  type LensTracePayload,
  type LensTraceRecord,
} from './payload.ts'

const MAX_RECORDS = 400
const MAX_TEXT = 8000

interface AttemptTool {
  id: string
  name: string
  arguments: string
}

interface Attempt {
  turn: number
  step: number
  reasoning: string
  text: string
  tools: AttemptTool[]
}

/** Internal record. `attemptId` ties a row to one live model attempt. */
interface TraceRecord extends LensTraceRecord {
  attemptId?: string
}

interface Cursor {
  turn?: number
  step?: number
}

export interface TraceState {
  records: TraceRecord[]
  attempts: Record<string, Attempt>
  corrections: LensCorrection[]
  /** Live row id → the settled row id that replaced it. */
  aliases: Record<string, string>
  revision: number
  nextCorrection: number
  seen: Set<string>
  cursor: Cursor
}

/**
 * Empty trace.
 * @returns a state with no records and no corrections.
 */
export function emptyTrace(): TraceState {
  return {
    records: [],
    attempts: {},
    corrections: [],
    aliases: {},
    revision: 0,
    nextCorrection: 1,
    seen: new Set(),
    cursor: {},
  }
}

/**
 * Install corrections loaded from disk.
 * @param state - current trace.
 * @param corrections - persisted corrections, oldest first.
 * @returns the trace that will serve those corrections.
 */
export function withCorrections(state: TraceState, corrections: readonly LensCorrection[]): TraceState {
  let max = 0
  for (const correction of corrections) {
    const match = /^c(\d+)$/.exec(correction.id)
    if (match?.[1]) max = Math.max(max, Number(match[1]))
  }
  return { ...state, corrections: [...corrections], nextCorrection: max + 1 }
}

/**
 * Payload the page renders.
 * @param state - folded trace.
 * @returns records with correction text applied, and the graph facts those corrections assert.
 */
export function toPayload(state: TraceState): LensTracePayload {
  const corrections = new Map(state.corrections.map((correction) => [correction.recordId, correction]))
  return {
    revision: state.revision,
    records: state.records.map((record) => {
      const correction = corrections.get(record.id)
      const wire = toWire(record)
      const supersedes = Object.entries(state.aliases)
        .filter(([, to]) => to === record.id)
        .map(([from]) => from)
      const withHistory = supersedes.length > 0 ? { ...wire, supersedes } : wire
      return correction ? { ...withHistory, correctedText: correction.text } : withHistory
    }),
    overlay: graphFacts(state.corrections),
  }
}

/**
 * Fold one committed session event.
 * Unknown event types leave the state unchanged. A repeated sequence number is ignored.
 * @param state - current trace.
 * @param sessionId - session that owns the event.
 * @param event - one `session/event` payload (`type`, `seq`, `data`).
 * @returns the next trace. The same reference means nothing new was recorded.
 */
export function ingestSessionEvent(state: TraceState, sessionId: string, event: unknown): TraceState {
  if (!isRecord(event) || typeof event.type !== 'string') return state
  const seq = typeof event.seq === 'number' && Number.isFinite(event.seq) ? event.seq : undefined
  if (seq !== undefined && state.seen.has(seenKey(sessionId, seq))) return state
  const data = event.data
  switch (event.type) {
    case 'turn/start':
      return note(state, sessionId, seq, { cursor: { ...state.cursor, turn: numberField(data, 'turn') } })
    case 'step/start':
      return note(state, sessionId, seq, {
        cursor: { turn: numberField(data, 'turn'), step: numberField(data, 'step') },
      })
    case 'user/message':
      return note(state, sessionId, seq, put(state, queryRecord(sessionId, seq, data, state.cursor)))
    case 'assistant/message':
      return note(state, sessionId, seq, settleAssistant(state, sessionId, seq, data))
    case 'tool/call':
      return note(state, sessionId, seq, settleToolCall(state, sessionId, seq, data))
    case 'tool/result':
      return note(state, sessionId, seq, settleToolResult(state, sessionId, seq, data))
    default:
      return state
  }
}

/**
 * Fold one live `agent/assistant-stream` frame.
 * @param state - current trace.
 * @param sessionId - session whose agent is streaming.
 * @param frame - a start, chunk, or end frame.
 * @returns the next trace. The same reference means the frame carried no visible change.
 */
export function ingestAssistantFrame(state: TraceState, sessionId: string, frame: unknown): TraceState {
  if (!isRecord(frame) || typeof frame.attemptId !== 'string' || frame.attemptId.length === 0) return state
  const key = attemptKey(sessionId, frame.attemptId)
  if (frame.type === 'start') {
    if (state.attempts[key]) return state
    const attempt: Attempt = {
      turn: numberField(frame, 'turn') ?? state.cursor.turn ?? 0,
      step: numberField(frame, 'step') ?? state.cursor.step ?? 0,
      reasoning: '',
      text: '',
      tools: [],
    }
    return { ...state, attempts: { ...state.attempts, [key]: attempt } }
  }
  const current = state.attempts[key]
  if (!current) return state
  if (frame.type === 'end') return publishAttempt(state, sessionId, frame.attemptId, current, 'settled')
  if (frame.type !== 'chunk' || !isRecord(frame.chunk)) return state
  const attempt = applyChunk(current, frame.chunk)
  if (attempt === current) return state
  return publishAttempt(
    { ...state, attempts: { ...state.attempts, [key]: attempt } },
    sessionId,
    frame.attemptId,
    attempt,
    'live',
  )
}

/**
 * Record a correction against one row.
 * @param state - current trace.
 * @param input - posted JSON.
 * @param now - unix milliseconds stored on the correction.
 * @returns the next trace, or an error message when the body or the row is unusable.
 */
export function ingestCorrection(state: TraceState, input: unknown, now: number): TraceState | { error: string } {
  const parsed = parseCorrectionInput(input)
  if ('error' in parsed) return parsed
  const recordId = resolveAlias(state.aliases, parsed.recordId)
  if (!state.records.some((record) => record.id === recordId)) {
    return { error: 'That trace record is no longer on the page.' }
  }
  const priors = state.corrections.filter((item) => resolveAlias(state.aliases, item.recordId) === recordId)
  if (!parsed.graph) {
    if (priors.length === 0) {
      return commit(state, {
        corrections: state.corrections.concat({
          id: `c${state.nextCorrection}`,
          recordId,
          text: parsed.text,
          at: now,
        }),
        nextCorrection: state.nextCorrection + 1,
      })
    }
    const last = priors[priors.length - 1]
    return commit(state, {
      corrections: state.corrections.map((item) => {
        if (!priors.includes(item)) return item
        const moved = item.recordId === recordId ? item : { ...item, recordId }
        return item === last ? { ...moved, text: parsed.text, at: now } : moved
      }),
    })
  }
  const correction: LensCorrection = {
    id: `c${state.nextCorrection}`,
    recordId,
    text: parsed.text,
    graph: parsed.graph,
    at: now,
  }
  const factKey = `${parsed.graph.relation}\0${parsed.graph.from}\0${parsed.graph.to}`
  const corrections = state.corrections.flatMap((item) => {
    if (!priors.includes(item)) return [item]
    if (!item.graph) return []
    const fact = item.graph
    if (`${fact.relation}\0${fact.from}\0${fact.to}` === factKey) return []
    return [item.recordId === recordId ? item : { ...item, recordId }]
  }).concat(correction)
  return commit(state, { corrections, nextCorrection: state.nextCorrection + 1 })
}

function settleAssistant(state: TraceState, sessionId: string, seq: number | undefined, data: unknown): Partial<TraceState> {
  const turn = numberField(data, 'turn')
  const step = numberField(data, 'step')
  const message = isRecord(data) ? data.message : undefined
  const reasoning = clip(textOf(message, 'reasoning'))
  const reply = clip(textOf(message, 'text'))
  const live = state.records.filter((record) =>
    record.attemptId !== undefined
    && record.sessionId === sessionId
    && record.turn === turn
    && record.step === step
    && (record.kind === 'thought' || record.kind === 'reply'))
  if (live.length === 0 && reasoning.length === 0 && reply.length === 0) return {}
  const created: TraceRecord[] = []
  let corrections = state.corrections
  let aliases = state.aliases
  const attempts = { ...state.attempts }
  for (const [key, attempt] of Object.entries(attempts)) {
    if (key.startsWith(`${sessionId}\0`) && attempt.turn === turn && attempt.step === step) delete attempts[key]
  }
  if (reasoning.length > 0 && seq !== undefined) {
    const id = `${sessionId}:${seq}:thought`
    const carried = carryRows(aliases, corrections, live.filter((record) => record.kind === 'thought'), id)
    aliases = carried.aliases
    corrections = carried.corrections
    created.push({
      id, kind: 'thought', status: 'settled', title: 'Thought', text: reasoning, sessionId, turn, step,
    })
  }
  if (reply.length > 0 && seq !== undefined) {
    const id = `${sessionId}:${seq}:reply`
    const carried = carryRows(aliases, corrections, live.filter((record) => record.kind === 'reply'), id)
    aliases = carried.aliases
    corrections = carried.corrections
    created.push({
      id, kind: 'reply', status: 'settled', title: 'Reply', text: reply, sessionId, turn, step,
    })
  }
  return { records: cap(insertCreated(state.records, live, created)), corrections, aliases, attempts }
}

function settleToolCall(state: TraceState, sessionId: string, seq: number | undefined, data: unknown): Partial<TraceState> {
  if (seq === undefined) return {}
  const callId = stringField(data, 'callId')
  const name = stringField(data, 'name') || 'tool'
  const args = clip(stringField(data, 'arguments'))
  const id = `${sessionId}:${seq}:tool`
  const live = state.records.filter((record) =>
    record.kind === 'tool' && record.attemptId !== undefined && record.sessionId === sessionId && record.callId === callId)
  const records = upsertRecord(state.records.filter((record) => !live.includes(record)), {
    id,
    kind: 'tool',
    status: 'settled',
    title: name,
    text: args.length > 0 ? args : '(no arguments)',
    sessionId,
    turn: numberField(data, 'turn'),
    step: numberField(data, 'step'),
    toolName: name,
    ...(callId ? { callId } : {}),
  })
  const carried = carryRows(state.aliases, state.corrections, live, id)
  return { records: cap(records), corrections: carried.corrections, aliases: carried.aliases, attempts: stripAttemptTool(state, sessionId, callId) }
}

function stripAttemptTool(state: TraceState, sessionId: string, callId: string): Record<string, Attempt> {
  if (callId.length === 0) return state.attempts
  let changed = false
  const attempts: Record<string, Attempt> = { ...state.attempts }
  for (const [key, attempt] of Object.entries(attempts)) {
    if (!key.startsWith(`${sessionId}\0`) || !attempt.tools.some((tool) => tool.id === callId)) continue
    attempts[key] = { ...attempt, tools: attempt.tools.filter((tool) => tool.id !== callId) }
    changed = true
  }
  return changed ? attempts : state.attempts
}

function settleToolResult(state: TraceState, sessionId: string, seq: number | undefined, data: unknown): Partial<TraceState> {
  const message = isRecord(data) ? data.message : undefined
  const callId = isRecord(message) && typeof message.toolCallId === 'string' ? message.toolCallId : ''
  const isError = isRecord(message) && message.isError === true
  const body = clip(textOf(message, 'text') || (isRecord(data) && isRecord(data.error) && typeof data.error.reason === 'string' ? data.error.reason : ''))
  const line = `${isError ? 'Error' : 'Result'}: ${body.length > 0 ? body : '(empty)'}`
  const match = callId
    ? state.records.find((record) => record.kind === 'tool' && record.sessionId === sessionId && record.callId === callId)
    : undefined
  if (match) {
    if (match.text.includes(line)) return {}
    const records = state.records.map((record) => record === match ? { ...record, text: clip(`${record.text}\n\n${line}`) } : record)
    return { records }
  }
  if (seq === undefined) return {}
  const records = upsertRecord(state.records, {
    id: `${sessionId}:${seq}:tool`,
    kind: 'tool',
    status: 'settled',
    title: 'tool',
    text: line,
    sessionId,
    turn: numberField(data, 'turn'),
    step: numberField(data, 'step'),
    ...(callId ? { callId } : {}),
  })
  return { records: cap(records) }
}

function queryRecord(sessionId: string, seq: number | undefined, data: unknown, cursor: Cursor): TraceRecord | undefined {
  if (seq === undefined) return undefined
  const text = clip(textOf(data, 'text'))
  const shown = text.length > 0 ? text : '(no text)'
  const firstLine = shown.split('\n')[0] ?? 'Query'
  return {
    id: `${sessionId}:${seq}:query`,
    kind: 'query',
    status: 'settled',
    title: clip(firstLine, 80),
    text: shown,
    sessionId,
    ...(cursor.turn !== undefined ? { turn: cursor.turn } : {}),
    ...(cursor.step !== undefined ? { step: cursor.step } : {}),
  }
}

function publishAttempt(
  state: TraceState,
  sessionId: string,
  attemptId: string,
  attempt: Attempt,
  status: 'live' | 'settled',
): TraceState {
  const desired: TraceRecord[] = []
  if (attempt.reasoning.length > 0) {
    desired.push({
      id: `${sessionId}:attempt:${attemptId}:thought`,
      kind: 'thought',
      status,
      title: 'Thought',
      text: clip(attempt.reasoning),
      sessionId,
      turn: attempt.turn,
      step: attempt.step,
      attemptId,
    })
  }
  if (attempt.text.length > 0) {
    desired.push({
      id: `${sessionId}:attempt:${attemptId}:reply`,
      kind: 'reply',
      status,
      title: 'Reply',
      text: clip(attempt.text),
      sessionId,
      turn: attempt.turn,
      step: attempt.step,
      attemptId,
    })
  }
  for (const tool of attempt.tools) {
    desired.push({
      id: `${sessionId}:attempt:${attemptId}:tool:${tool.id}`,
      kind: 'tool',
      status,
      title: tool.name || 'tool',
      text: tool.arguments.length > 0 ? clip(tool.arguments) : '(no arguments)',
      sessionId,
      turn: attempt.turn,
      step: attempt.step,
      toolName: tool.name || 'tool',
      callId: tool.id,
      attemptId,
    })
  }
  const current = state.records.filter((record) => record.attemptId === attemptId)
  if (sameRecords(current, desired)) return state
  return commit(state, { records: cap(replaceAttemptRecords(state.records, attemptId, desired)) })
}

function applyChunk(attempt: Attempt, chunk: Record<string, unknown>): Attempt {
  if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
    return { ...attempt, reasoning: attempt.reasoning + chunk.text }
  }
  if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
    return { ...attempt, text: attempt.text + chunk.text }
  }
  if (chunk.type === 'tool-call-delta' && typeof chunk.id === 'string') {
    return { ...attempt, tools: mergeTool(attempt.tools, chunk.id, stringField(chunk, 'name'), stringField(chunk, 'argumentsDelta'), true) }
  }
  if (chunk.type === 'block-end' && isRecord(chunk.block)) {
    const block = chunk.block
    if (block.type === 'reasoning' && typeof block.text === 'string' && block.text.length >= attempt.reasoning.length) {
      return { ...attempt, reasoning: block.text }
    }
    if (block.type === 'text' && typeof block.text === 'string' && block.text.length >= attempt.text.length) {
      return { ...attempt, text: block.text }
    }
    if (block.type === 'tool-call' && typeof block.id === 'string') {
      return {
        ...attempt,
        tools: mergeTool(attempt.tools, block.id, stringField(block, 'name'), stringField(block, 'arguments'), false),
      }
    }
  }
  return attempt
}

function mergeTool(tools: AttemptTool[], id: string, name: string, delta: string, append: boolean): AttemptTool[] {
  const existing = tools.find((tool) => tool.id === id)
  if (!existing) {
    return tools.concat({ id, name: name || 'tool', arguments: delta })
  }
  return tools.map((tool) => tool.id === id
    ? {
      id,
      name: name || tool.name,
      arguments: append ? tool.arguments + delta : (delta || tool.arguments),
    }
    : tool)
}

function put(state: TraceState, record: TraceRecord | undefined): Partial<TraceState> {
  if (!record) return {}
  return { records: cap(upsertRecord(state.records, record)) }
}

function note(state: TraceState, sessionId: string, seq: number | undefined, patch: Partial<TraceState>): TraceState {
  const seen = seq === undefined ? state.seen : new Set(state.seen).add(seenKey(sessionId, seq))
  const records = patch.records ?? state.records
  const corrections = patch.corrections ?? state.corrections
  const changed = records !== state.records || corrections !== state.corrections
  return {
    ...state,
    ...patch,
    seen,
    revision: changed ? state.revision + 1 : state.revision,
  }
}

function commit(state: TraceState, patch: Partial<TraceState>): TraceState {
  return { ...state, ...patch, revision: state.revision + 1 }
}

function carryRows(
  aliases: Record<string, string>,
  corrections: LensCorrection[],
  rows: readonly { id: string }[],
  toId: string,
): { aliases: Record<string, string>; corrections: LensCorrection[] } {
  let nextAliases = aliases
  let nextCorrections = corrections
  for (const row of rows) {
    nextAliases = rememberAlias(nextAliases, row.id, toId)
    nextCorrections = nextCorrections.map((correction) =>
      correction.recordId === row.id ? { ...correction, recordId: toId } : correction)
  }
  return { aliases: nextAliases, corrections: nextCorrections }
}

function rememberAlias(aliases: Record<string, string>, fromId: string, toId: string): Record<string, string> {
  if (fromId === toId) return aliases
  const next: Record<string, string> = { ...aliases, [fromId]: toId }
  for (const key of Object.keys(next)) {
    if (key !== toId && next[key] === fromId) next[key] = toId
  }
  return next
}

function resolveAlias(aliases: Record<string, string>, id: string): string {
  const seen = new Set<string>()
  let current = id
  while (aliases[current] && !seen.has(current)) {
    seen.add(current)
    current = aliases[current] ?? current
  }
  return current
}

function upsertRecord(records: TraceRecord[], record: TraceRecord): TraceRecord[] {
  const index = records.findIndex((item) => item.id === record.id)
  if (index === -1) return records.concat(record)
  const next = records.slice()
  next[index] = record
  return next
}

function insertCreated(records: TraceRecord[], live: TraceRecord[], created: TraceRecord[]): TraceRecord[] {
  const rest = records.filter((record) => !live.includes(record))
  const index = records.findIndex((record) => live.includes(record))
  if (index === -1) return rest.concat(created)
  let before = 0
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (!live.includes(records[cursor]!)) before += 1
  }
  return rest.slice(0, before).concat(created, rest.slice(before))
}

function replaceAttemptRecords(records: TraceRecord[], attemptId: string, desired: TraceRecord[]): TraceRecord[] {
  const index = records.findIndex((record) => record.attemptId === attemptId)
  const rest = records.filter((record) => record.attemptId !== attemptId)
  if (index === -1) return rest.concat(desired)
  let before = 0
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (records[cursor]?.attemptId !== attemptId) before += 1
  }
  return rest.slice(0, before).concat(desired, rest.slice(before))
}

function sameRecords(left: readonly TraceRecord[], right: readonly TraceRecord[]): boolean {
  if (left.length !== right.length) return false
  return left.every((record, index) => {
    const other = right[index]
    return other !== undefined
      && record.id === other.id
      && record.kind === other.kind
      && record.status === other.status
      && record.title === other.title
      && record.text === other.text
      && record.callId === other.callId
  })
}

function cap(records: TraceRecord[]): TraceRecord[] {
  return records.length <= MAX_RECORDS ? records : records.slice(records.length - MAX_RECORDS)
}

function toWire(record: TraceRecord): LensTraceRecord {
  return {
    id: record.id,
    kind: record.kind,
    status: record.status,
    title: record.title,
    text: record.text,
    sessionId: record.sessionId,
    ...(record.turn !== undefined ? { turn: record.turn } : {}),
    ...(record.step !== undefined ? { step: record.step } : {}),
    ...(record.toolName !== undefined ? { toolName: record.toolName } : {}),
    ...(record.callId !== undefined ? { callId: record.callId } : {}),
    ...(record.correctedText !== undefined ? { correctedText: record.correctedText } : {}),
  }
}

function textOf(message: unknown, type: string): string {
  if (!isRecord(message) || !Array.isArray(message.content)) return ''
  return message.content
    .filter((block): block is { text: string } => isRecord(block) && block.type === type && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
}

function attemptKey(sessionId: string, attemptId: string): string {
  return `${sessionId}\0${attemptId}`
}

function seenKey(sessionId: string, seq: number): string {
  return `${sessionId}:${seq}`
}

function clip(text: string, max = MAX_TEXT): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function numberField(value: unknown, key: string): number | undefined {
  if (!isRecord(value)) return undefined
  const field = value[key]
  return typeof field === 'number' && Number.isFinite(field) ? field : undefined
}

function stringField(value: unknown, key: string): string {
  if (!isRecord(value)) return ''
  const field = value[key]
  return typeof field === 'string' ? field : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
