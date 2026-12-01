/** @vitest-environment happy-dom */

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LENS_GRAPH_REFRESH_EVENT } from '../src/trace/payload.ts'
import { LensGraphPage } from '../src/client/graph-page.tsx'
import type { LensGraphPayload } from '../src/view/payload.ts'

const dependencies: LensGraphPayload = {
  view: 'dependencies',
  target: '',
  summary: 'Two modules.',
  truncated: false,
  roots: ['a.ts'],
  nodes: [
    { id: 'a.ts', name: 'a.ts', kind: 'file', filePath: 'a.ts' },
    { id: 'b.ts', name: 'b.ts', kind: 'file', filePath: 'b.ts' },
  ],
  edges: [{ from: 'a.ts', to: 'b.ts', relation: 'imports' }],
}

const calls: LensGraphPayload = {
  view: 'calls',
  target: '',
  summary: 'One call.',
  truncated: false,
  roots: ['run'],
  nodes: [
    { id: 'main.ts#run', name: 'run', kind: 'function', filePath: 'main.ts', line: 4 },
    { id: 'util.ts#compute', name: 'compute', kind: 'function', filePath: 'util.ts', line: 2 },
  ],
  edges: [{ from: 'main.ts#run', to: 'util.ts#compute', relation: 'calls' }],
}

describe('Lens graph page', () => {
  let root: Root | undefined
  let host: HTMLDivElement | undefined

  afterEach(() => {
    act(() => { root?.unmount() })
    host?.remove()
    vi.unstubAllGlobals()
  })

  it('draws the dependency graph, zooms, selects a node, and switches to calls', async () => {
    const requests: string[] = []
    vi.stubGlobal('fetch', vi.fn((input: string) => {
      requests.push(String(input))
      const view = new URL(input, 'http://lens.local').searchParams.get('view')
      const body = view === 'calls' ? calls : dependencies
      return Promise.resolve(new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    }))

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensGraphPage />) })
    await act(async () => { await Promise.resolve() })

    expect(host.textContent).toContain('Two modules.')
    expect(host.querySelector('[aria-label="Code graph"]')).not.toBeNull()
    const edge = host.querySelector('path')
    expect(edge?.getAttribute('d')).toContain('M ')

    const stage = host.querySelector('.dsh-lens-stage')
    expect(stage).not.toBeNull()
    await act(async () => {
      stage?.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: 40, clientY: 40, bubbles: true, cancelable: true }))
    })
    const world = host.querySelector('.dsh-lens-world') as HTMLElement
    expect(world.style.transform).toMatch(/scale\(1\.\d+\)/)

    const target = [...host.querySelectorAll('[data-lens-node]')].find((node) => node.textContent?.includes('b.ts'))
    expect(target).toBeTruthy()
    await act(async () => { (target as HTMLButtonElement).click() })
    expect(host.textContent).toContain('Focus this node')
    expect(host.textContent).toContain('imports')

    const callsButton = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Calls')
    await act(async () => { callsButton?.click() })
    await act(async () => { await Promise.resolve() })
    expect(requests.some((url) => url.includes('view=calls'))).toBe(true)
    expect(host.textContent).toContain('One call.')
    expect(host.textContent).toContain('compute')
  })

  it('reloads the graph when a trace correction is saved in this tab', async () => {
    const requests: string[] = []
    vi.stubGlobal('fetch', vi.fn((input: string) => {
      requests.push(String(input))
      return Promise.resolve(new Response(JSON.stringify(dependencies), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    }))
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => { root?.render(<LensGraphPage />) })
    await act(async () => { await Promise.resolve() })
    expect(requests).toHaveLength(1)

    await act(async () => {
      window.dispatchEvent(new CustomEvent(LENS_GRAPH_REFRESH_EVENT))
      await Promise.resolve()
    })
    expect(requests).toHaveLength(2)
  })
})
