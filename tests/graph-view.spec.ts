import { describe, expect, it, vi } from 'vitest'
import { CodeAnalyzer } from '../src/analyzer.ts'
import { GraphStore } from '../src/core/graph.ts'
import { apply as applyClient, inject as clientInject, name as clientName } from '../src/client/index.ts'
import { layoutGraph } from '../src/view/layout.ts'
import { projectLensGraph } from '../src/view/model.ts'
import { LENS_TRACE_PANEL_ID } from '../src/trace/payload.ts'
import { LENS_GRAPH_NODE_LIMIT, LENS_GRAPH_PATH, LENS_PANEL_ID, parseLensGraphPayload, parseLensGraphQuery } from '../src/view/payload.ts'
import { registerLensGraphRoute, serveLensGraph } from '../src/web/route.ts'

vi.mock('@deepseek-ai/schemastery', () => ({ default: {} }))
vi.mock('@deepseek-ai/dsh-tools', () => ({ defineTool: (tool: unknown) => tool }))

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

describe('Lens graph query and layout', () => {
  it('rejects an unknown view and an out-of-range depth', () => {
    expect(parseLensGraphQuery(new URLSearchParams('view=impact'))).toEqual({
      error: 'Query "view" must be "dependencies" or "calls".',
    })
    expect(parseLensGraphQuery(new URLSearchParams('depth=9'))).toEqual({
      error: 'Query "depth" must be an integer from 1 to 5.',
    })
    expect(parseLensGraphQuery(new URLSearchParams('target=src/main.ts'))).toEqual({
      view: 'dependencies',
      target: 'src/main.ts',
      depth: 3,
    })
  })

  it('places callers to the left of callees', () => {
    const layout = layoutGraph(['a', 'b', 'c'], [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ])
    const x = Object.fromEntries(layout.nodes.map((node) => [node.id, node.x]))
    expect(x.a).toBeLessThan(x.b ?? 0)
    expect(x.b).toBeLessThan(x.c ?? 0)
    expect(layout.width).toBeGreaterThan(0)
  })

  it('keeps a cycle on the canvas', () => {
    const layout = layoutGraph(['a', 'b'], [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ])
    expect(layout.nodes).toHaveLength(2)
    expect(layout.nodes.every((node) => node.x >= 0 && node.y >= 0)).toBe(true)
  })

  it('projects file imports and symbol calls from the same index', () => {
    const store = sampleAnalyzer().getGraph()
    const dependencies = projectLensGraph(store, { view: 'dependencies', target: 'src/main.ts', depth: 2 })
    expect(dependencies.nodes.map((node) => node.kind).every((kind) => kind === 'file' || kind === 'component')).toBe(true)
    expect(dependencies.edges.some((edge) => edge.relation === 'imports')).toBe(true)
    expect(dependencies.edges.some((edge) => edge.relation === 'calls')).toBe(false)

    const calls = projectLensGraph(store, { view: 'calls', target: 'run', depth: 2 })
    expect(calls.nodes.map((node) => node.name)).toEqual(expect.arrayContaining(['run', 'compute']))
    expect(calls.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ relation: 'calls' }),
    ]))
    expect(parseLensGraphPayload(calls)?.view).toBe('calls')
  })

  it('keeps the highest-degree module when the overview exceeds the node limit', () => {
    const store = new GraphStore()
    store.addNode({ id: 'hub.ts', name: 'hub.ts', kind: 'file', filePath: 'hub.ts' })
    for (let index = 0; index < LENS_GRAPH_NODE_LIMIT + 5; index++) {
      const id = `leaf${index}.ts`
      store.addNode({ id, name: id, kind: 'file', filePath: id })
      store.addEdge({ from: 'hub.ts', to: id, relation: 'imports' })
    }
    const overview = projectLensGraph(store, { view: 'dependencies', target: '', depth: 3 })
    expect(overview.truncated).toBe(true)
    expect(overview.nodes).toHaveLength(LENS_GRAPH_NODE_LIMIT)
    expect(overview.nodes.some((node) => node.id === 'hub.ts')).toBe(true)
    expect(overview.edges.every((edge) => overview.nodes.some((node) => node.id === edge.from) && overview.nodes.some((node) => node.id === edge.to))).toBe(true)
  })
})

describe('Lens graph HTTP resource', () => {
  it('returns the call graph as JSON', async () => {
    const analyzer = sampleAnalyzer()
    const store = analyzer.getGraph()
    const response = await serveLensGraph(
      { indexDirectory: async () => store } as unknown as CodeAnalyzer,
      '/root',
      new Request('http://lens.local/api/lens/graph?view=calls&target=run&depth=2'),
      { cache: true },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = parseLensGraphPayload(await response.json())
    expect(body?.view).toBe('calls')
    expect(body?.nodes.map((node) => node.name)).toEqual(expect.arrayContaining(['run', 'compute']))
  })

  it('returns 400 for a bad view', async () => {
    const response = await serveLensGraph(
      sampleAnalyzer(),
      '/root',
      new Request('http://lens.local/api/lens/graph?view=nope'),
      { cache: true },
    )
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Query "view" must be "dependencies" or "calls".',
    })
  })

  it('registers the exact Web UI route when the server service is present', () => {
    const routes: { kind: string; path: string }[] = []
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
    registerLensGraphRoute(ctx as never, sampleAnalyzer(), {
      cache: true,
      workspaceRoot: () => '/root',
    })
    expect(routes).toEqual([{ kind: 'exact', path: LENS_GRAPH_PATH, resource: expect.any(Function) }])
  })
})

describe('Lens Web UI panel', () => {
  it('registers the Lens and Trace sidebar rows and main panels', () => {
    const registrations: { name: string; id?: string; key?: string; label?: string }[] = []
    const slots = {
      inject(_name: string, callback: () => void) { callback() },
      register(options: { name: string; id?: string; key?: string; label?: string }) {
        registrations.push(options)
        return () => {}
      },
    }
    expect(clientInject).toEqual(['slots'])
    expect(clientName).toBe('tool-lens-graph')
    applyClient({ slots })
    expect(registrations).toEqual([
      { name: 'sidebar.panellist', id: LENS_PANEL_ID, order: 30, label: 'Lens' },
      { name: 'sidebar.panellist', id: LENS_TRACE_PANEL_ID, order: 31, label: 'Trace' },
      { name: 'main', key: LENS_PANEL_ID },
      { name: 'main', key: LENS_TRACE_PANEL_ID },
    ])
  })
})
