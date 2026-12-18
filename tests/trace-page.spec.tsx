/** @vitest-environment happy-dom */

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LensTracePage } from '../src/client/trace-page.tsx'
import { LENS_TRACE_CORRECTION_PATH, LENS_TRACE_PATH, type LensTracePayload } from '../src/trace/payload.ts'

class FakeEventSource {
  static latest: FakeEventSource | undefined
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private listeners = new Map<string, (event: Event) => void>()

  constructor(readonly url: string) {
    FakeEventSource.latest = this
  }

  addEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.set(type, listener)
  }

  removeEventListener(type: string) {
    this.listeners.delete(type)
  }

  close() {}

  emit(type: string, data: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent)
  }
}

const snapshot: LensTracePayload = {
  revision: 2,
  records: [
    {
      id: 's:1:query',
      kind: 'query',
      status: 'settled',
      title: 'Who calls run?',
      text: 'Who calls run?',
      sessionId: 's',
    },
    {
      id: 's:2:tool',
      kind: 'tool',
      status: 'live',
      title: 'lens',
      text: '{"action":"impact","target":"run"}',
      sessionId: 's',
      toolName: 'lens',
      callId: 'call-1',
    },
  ],
  overlay: [],
}

describe('Lens trace page', () => {
  let root: Root | undefined
  let host: HTMLDivElement | undefined

  afterEach(() => {
    act(() => { root?.unmount() })
    host?.remove()
    vi.unstubAllGlobals()
    FakeEventSource.latest = undefined
  })

  it('shows a streamed tool call and records a correction that updates the graph', async () => {
    const requests: { url: string; body?: string }[] = []
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn((input: string, init?: { body?: string }) => {
      requests.push({ url: String(input), body: init?.body })
      const corrected: LensTracePayload = {
        revision: 3,
        records: [
          snapshot.records[0]!,
          { ...snapshot.records[1]!, text: snapshot.records[1]!.text, correctedText: 'The impact target is compute, not run.' },
        ],
        overlay: [{ op: 'add', relation: 'calls', from: 'run', to: 'compute' }],
      }
      return Promise.resolve(new Response(JSON.stringify(corrected), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    }))

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    expect(FakeEventSource.latest?.url).toBe(LENS_TRACE_PATH)

    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', snapshot)
      FakeEventSource.latest?.onopen?.()
    })
    expect(host.textContent).toContain('Who calls run?')
    expect(host.textContent).toContain('streaming')
    expect(host.textContent).toContain('Live')

    const tool = host.querySelector('[data-lens-kind="tool"]')
    await act(async () => { tool?.querySelector('button')?.click() })
    const graph = host.querySelector('[aria-label="Graph change"]') as HTMLSelectElement
    const from = () => host?.querySelector('[aria-label="From symbol or file"]') as HTMLInputElement
    const to = () => host?.querySelector('[aria-label="To symbol or file"]') as HTMLInputElement
    await act(async () => {
      setControl(graph, 'add')
    })
    await act(async () => {
      setControl(from(), 'run')
      setControl(to(), 'compute')
      const text = host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement
      setControl(text, 'The impact target is compute, not run.')
    })
    await act(async () => {
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(requests[0]?.url).toBe(LENS_TRACE_CORRECTION_PATH)
    expect(JSON.parse(requests[0]?.body ?? '{}')).toMatchObject({
      recordId: 's:2:tool',
      text: 'The impact target is compute, not run.',
      graph: { op: 'add', relation: 'calls', from: 'run', to: 'compute' },
    })
    expect(host.textContent).toContain('The impact target is compute, not run.')
    expect(host.textContent).toContain('Added calls: run → compute')
    expect(host.querySelector('[aria-label="Corrected graph edges"]')).not.toBeNull()
  })

  it('keeps a newer snapshot when a correction response is older', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      revision: 3,
      records: [{ id: 's:1:query', kind: 'query', status: 'settled', title: 'Old', text: 'old row', sessionId: 's' }],
      overlay: [],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))))

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 5,
        records: [{ id: 's:9:query', kind: 'query', status: 'settled', title: 'Newer', text: 'newer row', sessionId: 's' }],
        overlay: [],
      })
    })
    await act(async () => { host?.querySelector('button')?.click() })
    await act(async () => {
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(host?.textContent).toContain('newer row')
    expect(host?.textContent).not.toContain('old row')
    expect(host?.querySelector('form')).toBeNull()
  })

  it('accepts the first snapshot after the trace reconnects', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 5,
        records: [{ id: 's:9:query', kind: 'query', status: 'settled', title: 'Newer', text: 'newer row', sessionId: 's' }],
        overlay: [],
      })
    })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 1,
        records: [{ id: 's:1:query', kind: 'query', status: 'settled', title: 'Restarted', text: 'restarted row', sessionId: 's' }],
        overlay: [],
      })
    })
    expect(host?.textContent).toContain('newer row')
    await act(async () => {
      FakeEventSource.latest?.onopen?.()
      FakeEventSource.latest?.emit('snapshot', {
        revision: 1,
        records: [{ id: 's:1:query', kind: 'query', status: 'settled', title: 'Restarted', text: 'restarted row', sessionId: 's' }],
        overlay: [],
      })
    })
    expect(host?.textContent).toContain('restarted row')
    expect(host?.textContent).not.toContain('newer row')
  })

  it('drops a draft when the correction is cancelled', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => { FakeEventSource.latest?.emit('snapshot', snapshot) })
    await act(async () => { host?.querySelector('button')?.click() })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement, 'discarded text')
      setControl(host?.querySelector('[aria-label="Graph change"]') as HTMLSelectElement, 'add')
    })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="From symbol or file"]') as HTMLInputElement, 'run')
      ;(host?.querySelector('.dsh-lens-trace-cancel') as HTMLButtonElement).click()
    })
    await act(async () => { host?.querySelector('button')?.click() })
    const text = host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement
    const graph = host?.querySelector('[aria-label="Graph change"]') as HTMLSelectElement
    expect(text.value).toBe('Who calls run?')
    expect(graph.value).toBe('unchanged')
    expect(host?.querySelector('[aria-label="From symbol or file"]')).toBeNull()
  })

  it('keeps save disabled when a different streamed row settles during the request', async () => {
    let finish: (response: Response) => void = () => {}
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve })))
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 4,
        records: [
          { id: 's:attempt:a:thought', kind: 'thought', status: 'live', title: 'Thought', text: 'first', sessionId: 's' },
          { id: 's:attempt:b:thought', kind: 'thought', status: 'live', title: 'Thought', text: 'second', sessionId: 's' },
        ],
        overlay: [],
      })
    })
    const correct = host?.querySelectorAll('[data-lens-kind="thought"] button')
    await act(async () => { (correct?.[1] as HTMLButtonElement | undefined)?.click() })
    await act(async () => {
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 6,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          supersedes: ['s:attempt:a:thought', 's:attempt:b:thought'],
        }],
        overlay: [],
      })
    })
    expect((host?.querySelector('.dsh-lens-trace-save') as HTMLButtonElement | null)?.disabled).toBe(true)
    await act(async () => {
      finish(new Response(JSON.stringify({
        revision: 7,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          correctedText: 'second',
        }],
        overlay: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      await Promise.resolve()
    })
  })

  it('keeps an open correction when a streamed row settles', async () => {
    const requests: { body?: string }[] = []
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn((_input: string, init?: { body?: string }) => {
      requests.push({ body: init?.body })
      return Promise.resolve(new Response(JSON.stringify({
        revision: 8,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          supersedes: ['s:attempt:a:thought'],
          correctedText: 'draft text',
        }],
        overlay: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
    }))

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 4,
        records: [{
          id: 's:attempt:a:thought',
          kind: 'thought',
          status: 'live',
          title: 'Thought',
          text: 'thinking',
          sessionId: 's',
        }],
        overlay: [],
      })
    })
    await act(async () => { host?.querySelector('button')?.click() })
    const text = host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement
    await act(async () => { setControl(text, 'draft text') })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 6,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          supersedes: ['s:attempt:a:thought'],
        }],
        overlay: [],
      })
    })
    const kept = host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement
    expect(kept?.value).toBe('draft text')
    await act(async () => {
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(JSON.parse(requests[0]?.body ?? '{}')).toMatchObject({ recordId: 's:9:thought', text: 'draft text' })
  })

  it('does not restore a saved draft that was copied when the row settled', async () => {
    let finish: (response: Response) => void = () => {}
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve })))
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 4,
        records: [{
          id: 's:attempt:a:thought',
          kind: 'thought',
          status: 'live',
          title: 'Thought',
          text: 'thinking',
          sessionId: 's',
        }],
        overlay: [],
      })
    })
    await act(async () => { host?.querySelector('button')?.click() })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement, 'typed locally')
      setControl(host?.querySelector('[aria-label="Graph change"]') as HTMLSelectElement, 'add')
    })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="From symbol or file"]') as HTMLInputElement, 'run')
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => {
      FakeEventSource.latest?.emit('snapshot', {
        revision: 6,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          supersedes: ['s:attempt:a:thought'],
        }],
        overlay: [],
      })
    })
    await act(async () => {
      finish(new Response(JSON.stringify({
        revision: 7,
        records: [{
          id: 's:9:thought',
          kind: 'thought',
          status: 'settled',
          title: 'Thought',
          text: 'settled thought',
          sessionId: 's',
          supersedes: ['s:attempt:a:thought'],
          correctedText: 'saved on server',
        }],
        overlay: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      await Promise.resolve()
    })
    expect(host?.querySelector('form')).toBeNull()
    await act(async () => { host?.querySelector('button')?.click() })
    const text = host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement
    const graph = host?.querySelector('[aria-label="Graph change"]') as HTMLSelectElement
    expect(text.value).toBe('saved on server')
    expect(graph.value).toBe('unchanged')
    expect(host?.querySelector('[aria-label="From symbol or file"]')).toBeNull()
  })

  it('keeps another row draft when this correction is cancelled or an earlier save finishes', async () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensTracePage />) })
    await act(async () => { FakeEventSource.latest?.emit('snapshot', snapshot) })
    await act(async () => { (host?.querySelector('[data-lens-kind="query"] button') as HTMLButtonElement).click() })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement, 'keep me')
    })
    await act(async () => { (host?.querySelector('[data-lens-kind="tool"] button') as HTMLButtonElement).click() })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement, 'other row')
      ;(host?.querySelector('.dsh-lens-trace-cancel') as HTMLButtonElement).click()
    })
    await act(async () => { (host?.querySelector('[data-lens-kind="query"] button') as HTMLButtonElement).click() })
    expect((host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement).value).toBe('keep me')

    let finish: (response: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve })))
    await act(async () => {
      host?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => { (host?.querySelector('[data-lens-kind="tool"] button') as HTMLButtonElement).click() })
    await act(async () => {
      setControl(host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement, 'typed during save')
    })
    await act(async () => {
      finish(new Response(JSON.stringify({
        revision: 3,
        records: [
          { ...snapshot.records[0]!, correctedText: 'saved on server' },
          snapshot.records[1]!,
        ],
        overlay: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      await Promise.resolve()
    })
    expect((host?.querySelector('[aria-label="Corrected record"]') as HTMLTextAreaElement).value).toBe('typed during save')
  })
})

function setControl(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = Object.getPrototypeOf(element) as object
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
  descriptor?.set?.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}
