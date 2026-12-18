import { describe, expect, it, vi } from 'vitest'
import { CodeAnalyzer } from '../src/analyzer.ts'
import { GraphStore } from '../src/core/graph.ts'
import { apply as applyClient, inject as clientInject, name as clientName } from '../src/client/index.ts'
import { layoutGraph } from '../src/view/layout.ts'
import { projectLensGraph } from '../src/view/model.ts'
import { fileURLToPath } from 'node:url'
import { LENS_TRACE_PANEL_ID } from '../src/trace/payload.ts'
import { LENS_CALLS_OVERVIEW_LIMIT, LENS_GRAPH_NODE_LIMIT, LENS_GRAPH_PATH, LENS_PANEL_ID, parseLensGraphPayload, parseLensGraphQuery } from '../src/view/payload.ts'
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
    expect(parseLensGraphQuery(new URLSearchParams('scope=wider'))).toEqual({
      error: 'Query "scope" must be "overview" or "all".',
    })
    expect(parseLensGraphQuery(new URLSearchParams('target=src/main.ts'))).toEqual({
      view: 'dependencies',
      target: 'src/main.ts',
      depth: 3,
      scope: 'overview',
    })
    expect(parseLensGraphQuery(new URLSearchParams('view=calls&scope=all'))).toEqual({
      view: 'calls',
      target: '',
      depth: 3,
      scope: 'all',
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

  it('draws principal call chains in the calls overview and keeps utility hubs for All calls and focus', () => {
    const store = new GraphStore()
    const symbol = (id: string, name = id) => {
      store.addNode({ id, name, kind: 'function', filePath: `${id}.ts`, line: 1 })
    }
    const call = (from: string, to: string) => {
      store.addEdge({ from, to, relation: 'calls' })
    }
    symbol('main')
    symbol('load', 'loadConfig')
    symbol('read', 'readFile')
    symbol('parse', 'parseConfig')
    symbol('serve', 'startServer')
    symbol('listen')
    call('main', 'load')
    call('load', 'read')
    call('read', 'parse')
    call('main', 'serve')
    call('serve', 'listen')
    symbol('has', 'IncrementalCacheStore.has')
    call('main', 'has')
    for (let index = 0; index < 40; index++) {
      const id = `caller${index}`
      symbol(id)
      call(id, 'has')
    }

    const overview = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(overview.nodes.map((node) => node.name)).toEqual(expect.arrayContaining([
      'main', 'loadConfig', 'readFile', 'parseConfig', 'startServer', 'listen',
    ]))
    expect(overview.nodes.some((node) => node.name === 'IncrementalCacheStore.has')).toBe(false)
    expect(overview.nodes.some((node) => node.name.startsWith('caller'))).toBe(false)
    expect(overview.truncated).toBe(true)
    expect(overview.summary).toContain('All calls')
    expect(overview.edges.every((edge) => edge.relation === 'calls')).toBe(true)

    const again = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(again.nodes.map((node) => node.id)).toEqual(overview.nodes.map((node) => node.id))
    expect(again.edges).toEqual(overview.edges)

    const all = projectLensGraph(store, { view: 'calls', target: '', depth: 3, scope: 'all' })
    expect(all.nodes.some((node) => node.name === 'IncrementalCacheStore.has')).toBe(true)
    expect(all.nodes.length).toBeGreaterThan(overview.nodes.length)
    expect(all.summary).not.toContain('principal')

    const focused = projectLensGraph(store, { view: 'calls', target: 'main', depth: 3, scope: 'overview' })
    expect(focused.nodes.map((node) => node.name)).toEqual(expect.arrayContaining([
      'main', 'loadConfig', 'readFile', 'parseConfig', 'startServer', 'listen', 'IncrementalCacheStore.has',
    ]))
    expect(focused.nodes.some((node) => node.name === 'caller0')).toBe(false)
    expect(focused.summary).toContain('Call neighborhood of "main"')

    const hub = projectLensGraph(store, { view: 'calls', target: 'IncrementalCacheStore.has', depth: 2 })
    expect(hub.nodes.map((node) => node.name)).toEqual(expect.arrayContaining([
      'IncrementalCacheStore.has', 'main', 'caller0',
    ]))
  })

  it('keeps a wide calls overview inside the signal budget and still resolves a focused hub', async () => {
    const store = new GraphStore()
    for (let index = 0; index < 30; index++) {
      const id = `orch${String(index).padStart(2, '0')}`
      store.addNode({ id, name: id, kind: 'function', filePath: `${id}.ts`, line: 1 })
      for (let child = 0; child < 3; child++) {
        const callee = `${id}-c${child}`
        store.addNode({ id: callee, name: callee, kind: 'function', filePath: `${callee}.ts`, line: 1 })
        store.addEdge({ from: id, to: callee, relation: 'calls' })
      }
    }
    const overview = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(overview.nodes.length).toBeLessThanOrEqual(LENS_CALLS_OVERVIEW_LIMIT)
    expect(overview.nodes.length).toBeGreaterThan(1)
    expect(overview.truncated).toBe(true)
    expect(overview.edges.length).toBeGreaterThan(0)
    expect(overview.edges.length).toBeLessThanOrEqual(overview.nodes.length * 3)
    expect(overview.nodes.some((node) => node.id === 'orch00')).toBe(true)
    expect(endpointsInGraph(overview.nodes, overview.edges)).toBe(true)

    const focused = projectLensGraph(store, { view: 'calls', target: 'orch00', depth: 2, scope: 'overview' })
    expect(focused.nodes.map((node) => node.id).sort()).toEqual(['orch00', 'orch00-c0', 'orch00-c1', 'orch00-c2'])
  })

  it('keeps a call between two overview entry points', () => {
    const store = new GraphStore()
    const symbol = (id: string) => {
      store.addNode({ id, name: id, kind: 'function', filePath: `${id}.ts`, line: 1 })
    }
    const call = (from: string, to: string) => {
      store.addEdge({ from, to, relation: 'calls' })
    }
    symbol('boot')
    symbol('alpha')
    symbol('beta')
    symbol('main')
    symbol('helper')
    call('boot', 'alpha')
    call('boot', 'beta')
    call('main', 'boot')
    call('main', 'helper')

    const overview = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(overview.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(['boot', 'main', 'alpha', 'beta']))
    expect(overview.edges).toEqual(expect.arrayContaining([
      { from: 'main', to: 'boot', relation: 'calls' },
      { from: 'boot', to: 'alpha', relation: 'calls' },
      { from: 'boot', to: 'beta', relation: 'calls' },
    ]))
  })

  it('thins a dense call graph instead of drawing every link', () => {
    const store = new GraphStore()
    const ids = Array.from({ length: 10 }, (_, index) => `fn${index}`)
    for (const id of ids) store.addNode({ id, name: id, kind: 'function', filePath: `${id}.ts`, line: 1 })
    for (const from of ids) {
      for (const to of ids) {
        if (from !== to) store.addEdge({ from, to, relation: 'calls' })
      }
    }
    const overview = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(overview.nodes.length).toBeLessThanOrEqual(LENS_CALLS_OVERVIEW_LIMIT)
    expect(overview.edges.length).toBeLessThan(90)
    expect(overview.edges.length).toBeGreaterThan(0)
    expect(overview.truncated).toBe(true)
    expect(endpointsInGraph(overview.nodes, overview.edges)).toBe(true)
  })

  it('leaves the dependency overview unchanged when scope=all is set', () => {
    const store = sampleAnalyzer().getGraph()
    const plain = projectLensGraph(store, { view: 'dependencies', target: '', depth: 3 })
    const wide = projectLensGraph(store, { view: 'dependencies', target: '', depth: 3, scope: 'all' })
    expect(wide).toEqual(plain)
    const calls = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(calls.truncated).toBe(false)
    expect(calls.nodes.map((node) => node.name).sort()).toEqual(['compute', 'run'])
    expect(calls.summary).toContain('Workspace call graph')
  })

  it('omits utility hubs from this workspace calls overview', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const store = await new CodeAnalyzer().indexDirectory(root)
    const overview = projectLensGraph(store, { view: 'calls', target: '', depth: 3 })
    expect(overview.nodes.length).toBeGreaterThan(4)
    expect(overview.nodes.length).toBeLessThanOrEqual(LENS_CALLS_OVERVIEW_LIMIT)
    expect(overview.edges.length).toBeGreaterThan(0)
    expect(overview.edges.length).toBeLessThanOrEqual(overview.nodes.length * 3)
    expect(endpointsInGraph(overview.nodes, overview.edges)).toBe(true)
    const columns = columnSizes(overview.nodes.map((node) => node.id), overview.edges)
    expect(columns.length).toBeLessThanOrEqual(2)
    expect(Math.max(...columns)).toBeLessThanOrEqual(10)
    for (const name of ['IncrementalCacheStore.has', 'IncrementalCacheStore.get', 'IncrementalCacheStore.set']) {
      expect(overview.nodes.some((node) => node.name === name)).toBe(false)
    }
    expect(overview.truncated).toBe(true)
    expect(overview.summary).toContain('All calls')

    const all = projectLensGraph(store, { view: 'calls', target: '', depth: 3, scope: 'all' })
    expect(all.nodes.some((node) => node.name === 'IncrementalCacheStore.has')).toBe(true)
    expect(all.nodes.length).toBeGreaterThan(overview.nodes.length)
    expect(all.nodes.length).toBeLessThanOrEqual(LENS_GRAPH_NODE_LIMIT)

    const focused = projectLensGraph(store, { view: 'calls', target: 'IncrementalCacheStore.has', depth: 1 })
    expect(focused.nodes.some((node) => node.name === 'IncrementalCacheStore.has')).toBe(true)
    expect(focused.edges.some((edge) => edge.relation === 'calls' && edge.to !== edge.from)).toBe(true)
    expect(focused.summary).toContain('IncrementalCacheStore.has')
  })
})

function columnSizes(ids: readonly string[], edges: readonly { from: string; to: string }[]): number[] {
  const layout = layoutGraph(ids, edges)
  const counts = new Map<number, number>()
  for (const node of layout.nodes) counts.set(node.layer, (counts.get(node.layer) ?? 0) + 1)
  return [...counts.values()]
}

function endpointsInGraph(
  nodes: readonly { id: string }[],
  edges: readonly { from: string; to: string }[],
): boolean {
  const ids = new Set(nodes.map((node) => node.id))
  return edges.every((edge) => ids.has(edge.from) && ids.has(edge.to))
}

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

  it('returns 400 for a bad scope', async () => {
    const response = await serveLensGraph(
      sampleAnalyzer(),
      '/root',
      new Request('http://lens.local/api/lens/graph?view=calls&scope=wider'),
      { cache: true },
    )
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Query "scope" must be "overview" or "all".',
    })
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
