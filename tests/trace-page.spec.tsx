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
})

function setControl(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = Object.getPrototypeOf(element) as object
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
  descriptor?.set?.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}
