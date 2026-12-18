import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { CodeAnalyzer } from '../src/analyzer.ts'
import { GraphStore } from '../src/core/graph.ts'
import {
  emptyTrace,
  ingestAssistantFrame,
  ingestCorrection,
  ingestSessionEvent,
  toPayload,
} from '../src/trace/fold.ts'
import { fileCorrectionStore, LensTraceHub, memoryCorrectionStore } from '../src/trace/hub.ts'
import { applyGraphOverlay } from '../src/trace/overlay.ts'
import { parseCorrectionInput } from '../src/trace/payload.ts'
import {
  attachLensTrace,
  handleLensCorrection,
  openTraceStream,
  registerLensTraceRoute,
  serveLensTrace,
} from '../src/trace/route.ts'
import { projectLensGraph } from '../src/view/model.ts'
import { serveLensGraph } from '../src/web/route.ts'

function userEvent(seq: number, text: string) {
  return { type: 'user/message', seq, data: { role: 'user', content: [{ type: 'text', text }] } }
}

function sampleAnalyzer(): CodeAnalyzer {
  const analyzer = new CodeAnalyzer()
  analyzer.analyzeSourceCode('src/util.ts', `
    export function compute() { return 1 }
  `, '/root', false)
  analyzer.analyzeSourceCode('src/main.ts', `
    import { compute } from './util.ts'
    export function run() { compute() }
  `, '/root', true)
  return analyzer
}

describe('trace folding', () => {
  it('records a prompt, streamed reasoning, and the settled message', () => {
    let state = emptyTrace()
    state = ingestSessionEvent(state, 's1', { type: 'turn/start', seq: 1, data: { turn: 2 } })
    state = ingestSessionEvent(state, 's1', userEvent(2, 'Who calls run?'))
    state = ingestAssistantFrame(state, 's1', { type: 'start', attemptId: 'a', turn: 2, step: 0 })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'reasoning-delta', text: 'Check ' },
    })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'reasoning-delta', text: 'callers.' },
    })
    const live = toPayload(state)
    expect(live.records.map((record) => record.kind)).toEqual(['query', 'thought'])
    expect(live.records[1]).toMatchObject({ status: 'live', text: 'Check callers.', turn: 2 })
    expect(live.records[0]).toMatchObject({ title: 'Who calls run?', turn: 2 })

    state = ingestSessionEvent(state, 's1', userEvent(2, 'again'))
    expect(toPayload(state).records.filter((record) => record.kind === 'query')).toHaveLength(1)

    state = ingestSessionEvent(state, 's1', {
      type: 'assistant/message',
      seq: 3,
      data: {
        turn: 2,
        step: 0,
        message: {
          content: [
            { type: 'reasoning', text: 'Check callers.' },
            { type: 'text', text: 'compute calls run.' },
          ],
        },
      },
    })
    const settled = toPayload(state)
    expect(settled.records.map((record) => [record.kind, record.status, record.text])).toEqual([
      ['query', 'settled', 'Who calls run?'],
      ['thought', 'settled', 'Check callers.'],
      ['reply', 'settled', 'compute calls run.'],
    ])
    expect(settled.records.some((record) => record.id.includes('attempt'))).toBe(false)
  })

  it('pairs a streamed tool call with its result, then keeps the settled call', () => {
    let state = emptyTrace()
    state = ingestAssistantFrame(state, 's1', { type: 'start', attemptId: 'a', turn: 1, step: 1 })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'tool-call-delta', id: 'call-1', name: 'lens', argumentsDelta: '{"action":' },
    })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'tool-call-delta', id: 'call-1', argumentsDelta: '"impact"}' },
    })
    expect(toPayload(state).records[0]).toMatchObject({
      kind: 'tool',
      status: 'live',
      title: 'lens',
      text: '{"action":"impact"}',
      callId: 'call-1',
    })

    state = ingestSessionEvent(state, 's1', {
      type: 'tool/call',
      seq: 4,
      data: { turn: 1, step: 1, callId: 'call-1', name: 'lens', arguments: '{"action":"impact"}' },
    })
    state = ingestSessionEvent(state, 's1', {
      type: 'tool/result',
      seq: 5,
      data: {
        turn: 1,
        step: 1,
        message: { toolCallId: 'call-1', isError: false, content: [{ type: 'text', text: '2 callers' }] },
      },
    })
    state = ingestAssistantFrame(state, 's1', { type: 'end', attemptId: 'a' })
    const records = toPayload(state).records
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ status: 'settled', title: 'lens' })
    expect(records[0]?.text).toContain('Result: 2 callers')
  })

  it('moves a correction onto the settled thought and records a graph fact', () => {
    let state = emptyTrace()
    state = ingestAssistantFrame(state, 's1', { type: 'start', attemptId: 'a', turn: 1, step: 0 })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'reasoning-delta', text: 'run imports util' },
    })
    const liveId = toPayload(state).records[0]?.id ?? ''
    const corrected = ingestCorrection(state, {
      recordId: liveId,
      text: 'run calls compute',
      graph: { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
    }, 50)
    if ('error' in corrected) throw new Error(corrected.error)
    state = ingestSessionEvent(corrected, 's1', {
      type: 'assistant/message',
      seq: 8,
      data: {
        turn: 1,
        step: 0,
        message: { content: [{ type: 'reasoning', text: 'run imports util' }] },
      },
    })
    const payload = toPayload(state)
    expect(payload.records).toHaveLength(1)
    expect(payload.records[0]).toMatchObject({ kind: 'thought', correctedText: 'run calls compute' })
    expect(payload.overlay).toEqual([{ op: 'add', relation: 'calls', from: 'run', to: 'compute' }])
    expect(parseCorrectionInput({ recordId: '', text: 'x' })).toEqual({ error: 'Correction "recordId" is required.' })
    expect(parseCorrectionInput({ recordId: 'r', text: 'x', graph: { op: 'add', relation: 'calls', from: 'a', to: 'a' } })).toEqual({
      error: 'Correction graph endpoints must be different.',
    })
  })

  it('keeps a stored graph fact when a later save leaves the graph unchanged', () => {
    let state = emptyTrace()
    state = ingestSessionEvent(state, 's1', userEvent(1, 'hello'))
    const recordId = toPayload(state).records[0]?.id ?? ''
    const added = ingestCorrection(state, {
      recordId,
      text: 'hello',
      graph: { op: 'add', relation: 'calls', from: 'run', to: 'audit' },
    }, 1)
    if ('error' in added) throw new Error(added.error)
    const revised = ingestCorrection(added, { recordId, text: 'hello, revised' }, 2)
    if ('error' in revised) throw new Error(revised.error)
    const payload = toPayload(revised)
    expect(payload.records[0]?.correctedText).toBe('hello, revised')
    expect(payload.overlay).toEqual([{ op: 'add', relation: 'calls', from: 'run', to: 'audit' }])
  })

  it('keeps every streamed correction when several thoughts in one step settle', () => {
    let state = emptyTrace()
    state = ingestAssistantFrame(state, 's1', { type: 'start', attemptId: 'a', turn: 1, step: 0 })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk', attemptId: 'a', chunk: { type: 'reasoning-delta', text: 'first' },
    })
    state = ingestAssistantFrame(state, 's1', { type: 'start', attemptId: 'b', turn: 1, step: 0 })
    state = ingestAssistantFrame(state, 's1', {
      type: 'chunk', attemptId: 'b', chunk: { type: 'reasoning-delta', text: 'second' },
    })
    const live = toPayload(state).records.filter((record) => record.kind === 'thought')
    expect(live).toHaveLength(2)
    const first = ingestCorrection(state, {
      recordId: live[0]?.id,
      text: 'first fix',
      graph: { op: 'add', relation: 'calls', from: 'run', to: 'audit' },
    }, 1)
    if ('error' in first) throw new Error(first.error)
    const second = ingestCorrection(first, {
      recordId: live[1]?.id,
      text: 'second fix',
      graph: { op: 'add', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
    }, 2)
    if ('error' in second) throw new Error(second.error)
    state = ingestSessionEvent(second, 's1', {
      type: 'assistant/message',
      seq: 9,
      data: { turn: 1, step: 0, message: { content: [{ type: 'reasoning', text: 'settled' }] } },
    })
    const payload = toPayload(state)
    expect(payload.records.filter((record) => record.kind === 'thought')).toHaveLength(1)
    expect(payload.overlay).toEqual([
      { op: 'add', relation: 'calls', from: 'run', to: 'audit' },
      { op: 'add', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
    ])
    const settledId = payload.records.find((record) => record.kind === 'thought')?.id ?? ''
    expect(payload.records.find((record) => record.kind === 'thought')?.supersedes).toEqual(
      expect.arrayContaining(live.map((record) => record.id)),
    )
    const late = ingestCorrection(state, { recordId: live[0]?.id, text: 'after settle' }, 3)
    if ('error' in late) throw new Error(late.error)
    expect(toPayload(late).records.find((record) => record.id === settledId)?.correctedText).toBe('after settle')
    expect(toPayload(late).overlay).toHaveLength(2)
    const added = ingestCorrection(late, {
      recordId: settledId,
      text: 'after settle',
      graph: { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
    }, 4)
    if ('error' in added) throw new Error(added.error)
    expect(toPayload(added).overlay).toEqual([
      { op: 'add', relation: 'calls', from: 'run', to: 'audit' },
      { op: 'add', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
      { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
    ])
    const removed = ingestCorrection(added, {
      recordId: settledId,
      text: 'after settle',
      graph: { op: 'remove', relation: 'calls', from: 'run', to: 'audit' },
    }, 5)
    if ('error' in removed) throw new Error(removed.error)
    expect(toPayload(removed).overlay).toEqual([
      { op: 'add', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
      { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
      { op: 'remove', relation: 'calls', from: 'run', to: 'audit' },
    ])
  })
})

describe('trace corrections and the Lens graph', () => {
  it('persists a correction and draws the added call on the graph', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'lens-trace-'))
    try {
      const store = fileCorrectionStore(() => directory)
      const hub = new LensTraceHub(store)
      hub.ingestSessionEvent('s1', userEvent(1, 'audit run'))
      const recordId = hub.snapshot().records[0]?.id ?? ''
      const saved = hub.correct({
        recordId,
        text: 'run calls compute, and also calls audit',
        graph: { op: 'add', relation: 'calls', from: 'run', to: 'audit' },
      }, 10)
      if ('error' in saved) throw new Error(saved.error)
      expect(saved.payload.records[0]?.correctedText).toContain('audit')
      const kept = hub.correct({ recordId, text: 'run calls compute, and also calls audit' }, 11)
      if ('error' in kept) throw new Error(kept.error)
      const disk = JSON.parse(readFileSync(join(directory, '.dsh', 'lens-corrections.json'), 'utf8')) as {
        corrections: { graph?: { from: string; to: string } }[]
      }
      expect(disk.corrections).toHaveLength(1)
      expect(disk.corrections[0]?.graph).toMatchObject({ op: 'add', relation: 'calls', from: 'run', to: 'audit' })

      const restored = new LensTraceHub(fileCorrectionStore(() => directory))
      restored.ingestSessionEvent('s1', userEvent(1, 'audit run'))
      expect(restored.snapshot().records[0]?.correctedText).toContain('audit')
      expect(restored.overlay()).toEqual([{ op: 'add', relation: 'calls', from: 'run', to: 'audit' }])

      const workspace = join(directory, 'workspace')
      mkdirSync(join(workspace, 'src'), { recursive: true })
      writeFileSync(join(workspace, 'src/util.ts'), 'export function compute() { return 1 }\n')
      writeFileSync(join(workspace, 'src/main.ts'), 'import { compute } from \'./util.ts\'\nexport function run() { compute() }\n')
      const response = await serveLensGraph(new CodeAnalyzer(), workspace, new Request('http://lens.local/api/lens/graph?view=calls'), {
        cache: true,
        overlay: () => restored.overlay(),
      })
      expect(response.status).toBe(200)
      const body = await response.json() as { nodes?: { name: string }[]; edges?: { from: string; to: string; relation: string }[]; summary?: string; error?: string }
      expect(body.error).toBeUndefined()
      expect(body.nodes?.some((node) => node.name === 'audit')).toBe(true)
      expect(body.edges).toEqual(expect.arrayContaining([
        expect.objectContaining({ to: 'audit', relation: 'calls' }),
      ]))
      expect(body.summary).toContain('1 corrected calls edge added')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('hides a removed import from the dependency view and leaves the call view alone', () => {
    const store = sampleAnalyzer().getGraph()
    const dependencies = projectLensGraph(store, { view: 'dependencies', target: 'src/main.ts', depth: 2 })
    expect(dependencies.edges.some((edge) => edge.relation === 'imports')).toBe(true)
    const removed = applyGraphOverlay(store, dependencies, [
      { op: 'remove', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
    ])
    expect(removed.edges.some((edge) => edge.relation === 'imports')).toBe(false)
    expect(removed.summary).toContain('1 removed')

    const calls = projectLensGraph(store, { view: 'calls', target: 'run', depth: 2 })
    expect(applyGraphOverlay(store, calls, [
      { op: 'remove', relation: 'imports', from: 'src/main.ts', to: 'src/util.ts' },
    ])).toBe(calls)
  })

  it('does not attach an ambiguous name or file path to an arbitrary symbol', () => {
    const store = new GraphStore()
    store.addNode({ id: 'a.ts#run', name: 'run', kind: 'function', filePath: 'a.ts' })
    store.addNode({ id: 'b.ts#run', name: 'run', kind: 'function', filePath: 'b.ts' })
    store.addNode({ id: 'a.ts#compute', name: 'compute', kind: 'function', filePath: 'a.ts' })
    const calls = {
      view: 'calls' as const,
      target: '',
      summary: 'Calls.',
      truncated: false,
      roots: [] as string[],
      nodes: store.getAllNodes().map((node) => ({ id: node.id, name: node.name, kind: node.kind, filePath: node.filePath })),
      edges: [] as { from: string; to: string; relation: string }[],
    }
    const ambiguous = applyGraphOverlay(store, calls, [
      { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
    ])
    expect(ambiguous.edges).toEqual([{ from: 'run', to: 'a.ts#compute', relation: 'calls' }])
    expect(ambiguous.nodes.some((node) => node.id === 'run')).toBe(true)
    expect(ambiguous.edges.some((edge) => edge.from === 'a.ts#run' || edge.from === 'b.ts#run')).toBe(false)

    const byPath = applyGraphOverlay(store, calls, [
      { op: 'add', relation: 'calls', from: 'a.ts', to: 'compute' },
    ])
    expect(byPath.edges).toEqual([{ from: 'a.ts', to: 'a.ts#compute', relation: 'calls' }])

    const byId = applyGraphOverlay(store, calls, [
      { op: 'add', relation: 'calls', from: 'b.ts#run', to: 'a.ts#compute' },
    ])
    expect(byId.edges).toEqual([{ from: 'b.ts#run', to: 'a.ts#compute', relation: 'calls' }])
  })

  it('refuses a correction for an unknown row and a corrupt file starts empty', () => {
    const hub = new LensTraceHub(memoryCorrectionStore())
    expect(hub.correct({ recordId: 'missing', text: 'nope' })).toEqual({
      error: 'That trace record is no longer on the page.',
    })
    const directory = mkdtempSync(join(tmpdir(), 'lens-trace-bad-'))
    try {
      mkdirSync(join(directory, '.dsh'), { recursive: true })
      writeFileSync(join(directory, '.dsh', 'lens-corrections.json'), '{', 'utf8')
      expect(fileCorrectionStore(() => directory).load()).toEqual([])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('trace HTTP routes', () => {
  it('streams a snapshot and answers one JSON read', async () => {
    const hub = new LensTraceHub(memoryCorrectionStore())
    hub.ingestSessionEvent('s1', userEvent(1, 'hello'))
    const once = serveLensTrace(hub, new Request('http://lens.local/api/lens/trace?once=1'))
    expect(once.headers.get('cache-control')).toBe('no-store')
    await expect(once.json()).resolves.toMatchObject({
      records: [expect.objectContaining({ text: 'hello' })],
    })

    const controller = new AbortController()
    const stream = openTraceStream(hub, controller.signal)
    expect(stream.headers.get('content-type')).toContain('text/event-stream')
    const reader = stream.body?.getReader()
    const first = await reader?.read()
    expect(new TextDecoder().decode(first?.value)).toContain('event: snapshot')
    controller.abort()
    const rest = await reader?.read()
    expect(rest?.done).toBe(true)
  })

  it('accepts a posted correction and rejects the wrong method', async () => {
    const hub = new LensTraceHub(memoryCorrectionStore())
    hub.ingestSessionEvent('s1', userEvent(1, 'hello'))
    const recordId = hub.snapshot().records[0]?.id ?? ''
    const posted = await postCorrection(hub, { recordId, text: 'hello, corrected' })
    expect(posted.status).toBe(200)
    expect(JSON.parse(posted.body).records[0].correctedText).toBe('hello, corrected')

    const wrong = captureResponse()
    const request = Readable.from(['{}']) as Readable & { method?: string }
    request.method = 'GET'
    await handleLensCorrection(hub, request, wrong)
    expect(wrong.status).toBe(405)
  })

  it('replays the current session and follows later host events', () => {
    const session = {
      id: 's9',
      snapshotEvents: () => [userEvent(1, 'already asked')],
    }
    const listeners = new Map<string, (payload: unknown, event?: unknown) => void>()
    const ctx = {
      sessions: { list: () => [session] },
      on(name: string, listener: (payload: unknown, event?: unknown) => void) {
        listeners.set(name, listener)
      },
    }
    const hub = new LensTraceHub(memoryCorrectionStore())
    attachLensTrace(ctx as never, hub)
    expect(hub.snapshot().records.map((record) => record.text)).toEqual(['already asked'])

    listeners.get('agent/assistant-stream')?.({
      agent: { session: { id: 's9' } },
      frame: { type: 'start', attemptId: 'live', turn: 1, step: 0 },
    })
    listeners.get('agent/assistant-stream')?.({
      agent: { session: { id: 's9' } },
      frame: { type: 'chunk', attemptId: 'live', chunk: { type: 'reasoning-delta', text: 'thinking' } },
    })
    expect(hub.snapshot().records.some((record) => record.kind === 'thought' && record.text === 'thinking')).toBe(true)

    listeners.get('session/event')?.(session, {
      type: 'tool/call',
      seq: 6,
      data: { turn: 1, step: 0, callId: 'c', name: 'lens', arguments: '{}' },
    })
    expect(hub.snapshot().records.some((record) => record.kind === 'tool' && record.title === 'lens')).toBe(true)
  })

  it('registers the stream and the correction route', () => {
    const routes: { kind: string; path: string; resource?: unknown; handler?: unknown }[] = []
    const ctx = {
      inject(deps: string[], callback: (scoped: {
        effect: (run: () => (() => void) | void) => void
        webServer?: { register: (route: { kind: string; path: string }) => () => void }
      }) => void) {
        expect(deps).toEqual(['webServer'])
        callback({
          effect(run) { run() },
          webServer: {
            register(route) {
              routes.push(route)
              return () => {}
            },
          },
        })
      },
    }
    registerLensTraceRoute(ctx as never, new LensTraceHub(memoryCorrectionStore()))
    expect(routes.map((route) => route.path)).toEqual(['/api/lens/trace', '/api/lens/trace/corrections'])
    expect(routes[0]?.resource).toEqual(expect.any(Function))
    expect(routes[1]?.handler).toEqual(expect.any(Function))
  })
})

function captureResponse() {
  let status = 0
  let body = ''
  return {
    writeHead(code: number) { status = code },
    end(chunk?: string) { body = chunk ?? '' },
    get status() { return status },
    get body() { return body },
  }
}

async function postCorrection(hub: LensTraceHub, body: unknown) {
  const request = Readable.from([JSON.stringify(body)]) as Readable & { method?: string }
  request.method = 'POST'
  const response = captureResponse()
  await handleLensCorrection(hub, request, response)
  return response
}
