/**
 * Host routes for the live Lens trace.
 * The page is a client plugin. This module is the data it reads and the
 * correction it posts. Registration waits for `webServer`, so a headless run
 * keeps the tool and leaves the routes unused.
 *
 * Live rows are not polled from a private log. `attachLensTrace` follows the
 * host's `session/event` feed (committed prompts, reasoning, and tool calls)
 * and `agent/assistant-stream` (tokens still in flight).
 * @module @trench-xinxin/dsh-tool-lens/trace/route
 */

import type { Context } from '@deepseek-ai/cordis'
import type { LensTraceHub } from './hub.ts'
import { LENS_TRACE_CORRECTION_PATH, LENS_TRACE_PATH } from './payload.ts'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
} as const

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store',
  connection: 'keep-alive',
} as const

const BODY_LIMIT = 32_768

interface NodeResponse {
  writeHead(status: number, headers?: Record<string, string | string[]>): void
  end(body?: string): void
}

interface NodeRequest extends AsyncIterable<Uint8Array | string> {
  method?: string
}

interface TraceHost {
  on?: (name: string, listener: (...args: any[]) => void) => void
  sessions?: {
    list?: () => { id?: unknown; snapshotEvents?: () => unknown[] }[]
  }
  inject?: Context['inject']
  webServer?: {
    register: (route: {
      kind: 'exact'
      path: string
      resource?: (request: Request) => Response | Promise<Response>
      handler?: (req: NodeRequest, res: NodeResponse) => void | Promise<void>
    }) => (() => void) | void
  }
  effect?: (callback: () => void | (() => void)) => void
}

/**
 * Follow the host session log and the live assistant stream.
 * Existing sessions are replayed once. Later commits arrive on `session/event`.
 * @param ctx - plugin context. No-op when this host has neither sessions nor `on`.
 * @param hub - trace that receives the events.
 */
export function attachLensTrace(ctx: Context, hub: LensTraceHub): void {
  const host = ctx as Context & TraceHost
  const replay = (session: { id?: unknown; snapshotEvents?: () => unknown[] } | undefined) => {
    if (!session) return
    hub.replay(sessionId(session), session.snapshotEvents?.() ?? [])
  }
  for (const session of host.sessions?.list?.() ?? []) replay(session)
  if (typeof host.on !== 'function') return
  host.on('session/created', (session) => { replay(session) })
  host.on('session/event', (session, event) => { hub.ingestSessionEvent(sessionId(session), event) })
  host.on('agent/assistant-stream', (payload) => {
    const agent = isRecord(payload) ? payload.agent : undefined
    const session = isRecord(agent) ? agent.session : undefined
    hub.ingestAssistantFrame(sessionId(session ?? agent), isRecord(payload) ? payload.frame : undefined)
  })
}

/**
 * Answer `GET /api/lens/trace`.
 * @param hub - trace to read.
 * @param request - `once=1` selects one JSON snapshot; otherwise the body stays open as SSE.
 * @returns the snapshot or the event stream.
 */
export function serveLensTrace(hub: LensTraceHub, request: Request): Response {
  const once = new URL(request.url).searchParams.get('once') === '1'
  if (once) return Response.json(hub.snapshot(), { headers: JSON_HEADERS })
  return openTraceStream(hub, request.signal)
}

/**
 * Open the SSE body. The first event is the current snapshot; later events
 * replace it whenever the trace changes.
 * @param hub - trace to follow.
 * @param signal - aborted when the client disconnects.
 * @returns a `text/event-stream` response.
 */
export function openTraceStream(hub: LensTraceHub, signal: AbortSignal): Response {
  const encoder = new TextEncoder()
  let unsubscribe = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`))
      }
      unsubscribe = hub.subscribe(send)
      send(hub.snapshot())
      const close = () => {
        unsubscribe()
        try { controller.close() } catch { /* the client already cancelled the body */ }
      }
      if (signal.aborted) close()
      else signal.addEventListener('abort', close, { once: true })
    },
    cancel() { unsubscribe() },
  })
  return new Response(stream, { headers: SSE_HEADERS })
}

/**
 * Answer `POST /api/lens/trace/corrections`.
 * @param hub - trace that records the correction.
 * @param request - node request whose body is the correction JSON.
 * @param response - node response. The body is the new trace snapshot, or `{ error }`.
 */
export async function handleLensCorrection(hub: LensTraceHub, request: NodeRequest, response: NodeResponse): Promise<void> {
  if (request.method !== 'POST') {
    response.writeHead(405, { ...JSON_HEADERS, allow: 'POST' })
    response.end(JSON.stringify({ error: 'Method must be POST.' }))
    return
  }
  let raw = ''
  try {
    raw = await readBody(request)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    response.writeHead(400, JSON_HEADERS)
    response.end(JSON.stringify({ error: message }))
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    response.writeHead(400, JSON_HEADERS)
    response.end(JSON.stringify({ error: 'Correction body must be JSON.' }))
    return
  }
  try {
    const result = hub.correct(parsed)
    if ('error' in result) {
      response.writeHead(400, JSON_HEADERS)
      response.end(JSON.stringify({ error: result.error }))
      return
    }
    response.writeHead(200, JSON_HEADERS)
    response.end(JSON.stringify(result.payload))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    response.writeHead(500, JSON_HEADERS)
    response.end(JSON.stringify({ error: message }))
  }
}

/**
 * Register the trace stream and the correction route once the Web UI server is up.
 * @param ctx - host context. No-op when this runtime has no `inject`.
 * @param hub - trace the routes serve.
 */
export function registerLensTraceRoute(ctx: Context, hub: LensTraceHub): void {
  const host = ctx as Context & TraceHost
  if (typeof host.inject !== 'function') return
  host.inject(['webServer'], (scoped) => {
    const server = scoped as Context & TraceHost
    server.effect?.(() => {
      const disposeStream = server.webServer?.register({
        kind: 'exact',
        path: LENS_TRACE_PATH,
        resource: (request) => serveLensTrace(hub, request),
      })
      const disposeCorrection = server.webServer?.register({
        kind: 'exact',
        path: LENS_TRACE_CORRECTION_PATH,
        handler: (request, response) => handleLensCorrection(hub, request, response),
      })
      return () => {
        disposeStream?.()
        disposeCorrection?.()
      }
    })
  })
}

/**
 * Session id carried by a host session or agent.
 * @param value - a session, an agent, or a raw id.
 * @returns the id, or `session` when the host value has none.
 */
export function sessionId(value: unknown): string {
  if (typeof value === 'string' && value.length > 0) return value
  if (isRecord(value)) {
    if (typeof value.id === 'string' && value.id.length > 0) return value.id
    if (typeof value.id === 'number' && Number.isFinite(value.id)) return String(value.id)
  }
  return 'session'
}

async function readBody(request: AsyncIterable<Uint8Array | string>): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
    size += buffer.length
    if (size > BODY_LIMIT) throw new Error('Correction body exceeds 32KB.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
