/**
 * Shape a {@link GraphStore} into the dependency or call graph the Web UI draws.
 * @module @trench-xinxin/dsh-tool-lens/view/model
 */

import type { GraphStore } from '../core/graph.ts'
import type { CodeGraphEdge, CodeGraphNode } from '../core/types.ts'
import {
  LENS_CALLS_OVERVIEW_LIMIT,
  LENS_GRAPH_NODE_LIMIT,
  type LensGraphPayload,
  type LensGraphQuery,
  type LensViewEdge,
  type LensViewNode,
} from './payload.ts'

const FILE_KINDS = new Set(['file', 'component'])

/**
 * Project the indexed workspace into one view.
 * @param store - indexed code graph.
 * @param query - view, optional focus target, and traversal depth.
 * @returns a bounded payload. `truncated` is true when nodes or call links were left out of the drawing.
 */
export function projectLensGraph(store: GraphStore, query: LensGraphQuery): LensGraphPayload {
  return query.view === 'calls'
    ? projectCalls(store, query)
    : projectDependencies(store, query)
}

function projectDependencies(store: GraphStore, query: LensGraphQuery): LensGraphPayload {
  if (!query.target) {
    const nodes = store.getAllNodes().filter((node) => FILE_KINDS.has(node.kind))
    const ids = new Set(nodes.map((node) => node.id))
    const edges = dedupeEdges(store.getAllEdges().filter((edge) =>
      edge.relation === 'imports' && ids.has(edge.from) && ids.has(edge.to)))
    const capped = capGraph(nodes, edges, LENS_GRAPH_NODE_LIMIT, new Set())
    return payload('dependencies', '', capped, rootsOf(capped.nodes),
      capped.truncated
        ? `Showing ${capped.nodes.length} of the workspace's modules with the most import links.`
        : `Workspace import graph across ${capped.nodes.length} module(s).`)
  }

  const seeds = dependencySeeds(store, query.target)
  if (seeds.length === 0) {
    return empty('dependencies', query.target, `No file or symbol matches "${query.target}".`)
  }
  const traversal = store.traverse(seeds.map((node) => node.id), 'both', query.depth)
  const nodes = traversal.nodes.filter((node) => FILE_KINDS.has(node.kind))
  const ids = new Set(nodes.map((node) => node.id))
  const edges = dedupeEdges(traversal.edges.filter((edge) =>
    edge.relation === 'imports' && ids.has(edge.from) && ids.has(edge.to)))
  const capped = capGraph(nodes, edges, LENS_GRAPH_NODE_LIMIT, new Set(seeds.map((node) => node.id)))
  const summary = capped.truncated
    ? `Import neighborhood of "${query.target}" (showing ${capped.nodes.length} modules).`
    : `Import neighborhood of "${query.target}" across ${capped.nodes.length} module(s).`
  return payload('dependencies', query.target, capped, seeds.map((node) => node.id).filter((id) =>
    capped.nodes.some((node) => node.id === id)), summary)
}

function projectCalls(store: GraphStore, query: LensGraphQuery): LensGraphPayload {
  if (!query.target) {
    return query.scope === 'all' ? projectEveryCall(store) : projectCallOverview(store)
  }

  const seeds = callSeeds(store, query.target)
  if (seeds.length === 0) {
    return empty('calls', query.target, `No symbol matches "${query.target}".`)
  }
  const traversal = store.traverse(seeds.map((node) => node.id), 'both', query.depth)
  const edges = dedupeEdges(traversal.edges.filter((edge) => edge.relation === 'calls' && edge.from !== edge.to))
  const linked = new Set<string>(seeds.map((node) => node.id))
  for (const edge of edges) {
    linked.add(edge.from)
    linked.add(edge.to)
  }
  const nodes = traversal.nodes.filter((node) => linked.has(node.id) && node.kind !== 'file')
  const neighborhood = callNeighborhood(nodes, edges, new Set(seeds.map((node) => node.id)))
  const capped = capGraph(neighborhood.nodes, neighborhood.edges, LENS_GRAPH_NODE_LIMIT, new Set(seeds.map((node) => node.id)))
  const truncated = capped.truncated || neighborhood.truncated
  const summary = truncated
    ? `Call neighborhood of "${query.target}" (showing ${capped.nodes.length} symbols).`
    : `Call neighborhood of "${query.target}" across ${capped.nodes.length} symbol(s).`
  return payload('calls', query.target, { ...capped, truncated }, seeds.map((node) => node.id).filter((id) =>
    capped.nodes.some((node) => node.id === id)), summary)
}

/** Entry points drawn on the left of the calls overview. */
const CALL_OVERVIEW_SEED_COUNT = 5
/** Principal callees kept for each symbol in the calls overview. */
const CALL_OVERVIEW_BRANCH = 2
/** Hops drawn past an entry point. Deeper links stay available on focus. */
const CALL_OVERVIEW_DEPTH = 1
/** Focused calls keep the nearest symbols once the direct neighborhood is on screen. */
const FOCUS_CONTEXT_LIMIT = 24
/** Connectors at or above this degree are drawn, but not walked through, unless focused. */
const FOCUS_BRIDGE_DEGREE = 18
/** A signal graph denser than this is thinned to principal calls. */
const CALL_OVERVIEW_EDGE_FACTOR = 2
/** Small signal graphs are drawn whole. Larger ones use the principal-chain budget. */
const CALL_OVERVIEW_FULL_LIMIT = 12

/**
 * Leaf names that become star-shaped sinks when many symbols call them.
 * `Store.has` and `Object.keys` are the usual ones. A same-named function that
 * itself calls other symbols is not a sink and stays eligible.
 */
const GENERIC_SINK_NAMES = new Set([
  'has', 'get', 'set', 'add', 'delete', 'remove', 'clear',
  'size', 'keys', 'values', 'entries', 'forEach',
  'map', 'filter', 'reduce', 'find', 'some', 'every', 'flat', 'flatMap',
  'push', 'pop', 'shift', 'unshift', 'splice', 'slice', 'concat',
  'includes', 'indexOf', 'join', 'split', 'trim', 'replace',
  'match', 'test', 'exec', 'search',
  'apply', 'call', 'bind',
  'toString', 'valueOf', 'toJSON',
  'then', 'catch', 'finally',
  'parse', 'stringify',
  'log', 'warn', 'error', 'debug', 'info', 'trace',
  'from', 'of', 'is',
  'length',
])

/**
 * Wider workspace call graph, capped by degree.
 * This is the previous overview and the explicit All calls view.
 * @param store - indexed code graph.
 * @param limit - maximum symbols to draw.
 * @returns the degree-capped call graph.
 */
function projectEveryCall(store: GraphStore, limit = LENS_GRAPH_NODE_LIMIT): LensGraphPayload {
  const edges = dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === 'calls'))
  const ids = new Set<string>()
  for (const edge of edges) {
    ids.add(edge.from)
    ids.add(edge.to)
  }
  const nodes = store.getAllNodes().filter((node) => ids.has(node.id))
  const capped = capGraph(nodes, edges, limit, new Set())
  return payload('calls', '', capped, rootsOf(capped.nodes),
    capped.nodes.length === 0
      ? 'No symbol calls were found in this workspace.'
      : capped.truncated
        ? `Showing ${capped.nodes.length} symbols with the most call links.`
        : `Workspace call graph across ${capped.nodes.length} symbol(s).`)
}

/**
 * Default Calls workspace overview.
 * Ranking by degree keeps utility sinks and draws a hairball, so the overview
 * follows a handful of high-signal entry points through their principal callees
 * and leaves pure utility hubs out. Focus a symbol, or `scope=all`, for the rest.
 * @param store - indexed code graph.
 * @returns the principal-call payload.
 */
function projectCallOverview(store: GraphStore): LensGraphPayload {
  const edges = dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === 'calls' && edge.from !== edge.to))
  const endpoints = new Set<string>()
  for (const edge of edges) {
    endpoints.add(edge.from)
    endpoints.add(edge.to)
  }
  const nodes = store.getAllNodes().filter((node) => endpoints.has(node.id))
  if (nodes.length === 0) {
    return payload('calls', '', { nodes: [], edges: [], truncated: false }, [],
      'No symbol calls were found in this workspace.')
  }

  const inbound = new Map<string, number>()
  const outbound = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const node of nodes) {
    inbound.set(node.id, 0)
    outbound.set(node.id, 0)
    outgoing.set(node.id, [])
  }
  for (const edge of edges) {
    outbound.set(edge.from, (outbound.get(edge.from) ?? 0) + 1)
    inbound.set(edge.to, (inbound.get(edge.to) ?? 0) + 1)
    outgoing.get(edge.from)?.push(edge.to)
  }

  const byId = new Map(nodes.map((node) => [node.id, node]))
  const hubIds = new Set<string>()
  for (const node of nodes) {
    if (isUtilityHub(node.name, inbound.get(node.id) ?? 0, outbound.get(node.id) ?? 0)) hubIds.add(node.id)
  }

  const scoreOf = new Map<string, number>()
  for (const node of nodes) {
    scoreOf.set(node.id, hubIds.has(node.id) ? 0 : callSignalScore(node.name, inbound.get(node.id) ?? 0, outbound.get(node.id) ?? 0))
  }

  const calleeCache = new Map<string, string[]>()
  const rankedCallees = (id: string): string[] => {
    const cached = calleeCache.get(id)
    if (cached) return cached
    const seen = new Set<string>()
    const callees: string[] = []
    for (const to of outgoing.get(id) ?? []) {
      if (to === id || hubIds.has(to) || seen.has(to) || !byId.has(to)) continue
      seen.add(to)
      callees.push(to)
    }
    callees.sort((left, right) => compareScore(scoreOf, left, right))
    calleeCache.set(id, callees)
    return callees
  }

  const signalEdges = edges.filter((edge) => !hubIds.has(edge.from) && !hubIds.has(edge.to))
  const incident = new Set<string>()
  for (const edge of signalEdges) {
    incident.add(edge.from)
    incident.add(edge.to)
  }
  if (incident.size === 0) return utilityOverview(store)

  const signalNodes = nodes.filter((node) => incident.has(node.id))
  const dense = signalEdges.length > signalNodes.length * CALL_OVERVIEW_EDGE_FACTOR
  if (signalNodes.length <= CALL_OVERVIEW_FULL_LIMIT && !dense) {
    const ranked = [...signalNodes].sort((left, right) => compareScore(scoreOf, left.id, right.id))
    const hidden = nodes.length !== signalNodes.length || signalEdges.length !== edges.length
    return payload('calls', '', { nodes: ranked, edges: signalEdges, truncated: hidden }, ranked.slice(0, 1).map((node) => node.id),
      hidden
        ? principalSummary(signalNodes.length, nodes.length)
        : `Workspace call graph across ${signalNodes.length} symbol(s).`)
  }

  const orchestrators = signalNodes
    .filter((node) => rankedCallees(node.id).length > 0)
    .sort((left, right) => compareScore(scoreOf, left.id, right.id))
  if (orchestrators.length === 0) return utilityOverview(store)

  const chosen: CodeGraphNode[] = []
  for (const candidate of orchestrators) {
    if (chosen.length >= CALL_OVERVIEW_SEED_COUNT) break
    const covered = chosen.some((seed) => rankedCallees(seed.id).slice(0, CALL_OVERVIEW_BRANCH).includes(candidate.id))
    if (covered) continue
    chosen.push(candidate)
  }

  const kept: CodeGraphNode[] = []
  const used = new Set<string>()
  const keptEdges: CodeGraphEdge[] = []
  const seenEdges = new Set<string>()
  const queue: string[] = []
  const expanded = new Set<string>()
  const depthOf = new Map<string, number>()

  const take = (node: CodeGraphNode, depth: number) => {
    if (used.has(node.id) || kept.length >= LENS_CALLS_OVERVIEW_LIMIT) return
    used.add(node.id)
    kept.push(node)
    depthOf.set(node.id, depth)
    queue.push(node.id)
  }

  const drain = () => {
    while (queue.length > 0) {
      const id = queue.shift()
      if (id === undefined || expanded.has(id)) continue
      expanded.add(id)
      const depth = depthOf.get(id) ?? 0
      if (depth >= CALL_OVERVIEW_DEPTH) continue
      let linked = 0
      for (const callee of rankedCallees(id)) {
        if (linked >= CALL_OVERVIEW_BRANCH) break
        const isNew = !used.has(callee)
        if (!isNew && depth + 1 > (depthOf.get(callee) ?? 0)) continue
        if (isNew && kept.length >= LENS_CALLS_OVERVIEW_LIMIT) {
          linked++
          continue
        }
        if (isNew) {
          const node = byId.get(callee)
          if (!node) continue
          used.add(callee)
          kept.push(node)
          depthOf.set(callee, depth + 1)
          queue.push(callee)
        }
        const key = `${id}\0${callee}`
        if (!seenEdges.has(key)) {
          seenEdges.add(key)
          keptEdges.push({ from: id, to: callee, relation: 'calls' })
        }
        linked++
      }
    }
  }

  for (const seed of chosen) take(seed, 0)
  drain()
  for (const seed of orchestrators) {
    if (kept.length >= LENS_CALLS_OVERVIEW_LIMIT) break
    const roots = [...depthOf.values()].filter((depth) => depth === 0).length
    if (roots >= CALL_OVERVIEW_SEED_COUNT) break
    take(seed, 0)
    drain()
  }

  const complete = kept.length === nodes.length && keptEdges.length === edges.length
  return payload('calls', '', { nodes: kept, edges: keptEdges, truncated: !complete }, kept.slice(0, 1).map((node) => node.id),
    complete
      ? `Workspace call graph across ${kept.length} symbol(s).`
      : principalSummary(kept.length, nodes.length))
}

/**
 * Call edges around the focused symbols.
 * Direct callers and callees are always kept. Farther symbols are added nearest-first
 * until the context budget. Utility hubs and very high-degree connectors are drawn
 * when a focused symbol touches them, and are not walked through unless focused.
 * @param nodes - symbols reached by the depth-limited traversal.
 * @param edges - call edges among those symbols.
 * @param seedIds - focused symbol ids.
 * @returns the neighborhood drawn for a focused Calls query. `truncated` is true when farther reached symbols were left out.
 */
function callNeighborhood(
  nodes: CodeGraphNode[],
  edges: CodeGraphEdge[],
  seedIds: Set<string>,
): { nodes: CodeGraphNode[]; edges: CodeGraphEdge[]; truncated: boolean } {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const inbound = new Map<string, number>()
  const outbound = new Map<string, number>()
  const incident = new Map<string, CodeGraphEdge[]>()
  for (const node of nodes) {
    inbound.set(node.id, 0)
    outbound.set(node.id, 0)
    incident.set(node.id, [])
  }
  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) continue
    outbound.set(edge.from, (outbound.get(edge.from) ?? 0) + 1)
    inbound.set(edge.to, (inbound.get(edge.to) ?? 0) + 1)
    incident.get(edge.from)?.push(edge)
    incident.get(edge.to)?.push(edge)
  }

  const bridges = new Set<string>()
  for (const node of nodes) {
    if (seedIds.has(node.id)) continue
    const inn = inbound.get(node.id) ?? 0
    const out = outbound.get(node.id) ?? 0
    if (isUtilityHub(node.name, inn, out) || inn + out >= FOCUS_BRIDGE_DEGREE) bridges.add(node.id)
  }

  const distance = new Map<string, number>()
  const queue: string[] = []
  for (const id of seedIds) {
    if (!byId.has(id) || distance.has(id)) continue
    distance.set(id, 0)
    queue.push(id)
  }
  while (queue.length > 0) {
    const id = queue.shift()
    if (id === undefined || bridges.has(id)) continue
    const next = (distance.get(id) ?? 0) + 1
    for (const edge of incident.get(id) ?? []) {
      const other = edge.from === id ? edge.to : edge.from
      if (distance.has(other)) continue
      distance.set(other, next)
      queue.push(other)
    }
  }

  const ranked = [...distance.entries()]
    .filter(([id]) => byId.has(id))
    .sort((left, right) => {
      if (left[1] !== right[1]) return left[1] - right[1]
      return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0
    })
  const directCount = ranked.filter(([, hop]) => hop <= 1).length
  const budget = Math.max(FOCUS_CONTEXT_LIMIT, directCount)
  const keptIds = new Set(ranked.slice(0, Math.min(budget, LENS_GRAPH_NODE_LIMIT)).map(([id]) => id))
  return {
    nodes: [...keptIds].flatMap((id) => {
      const node = byId.get(id)
      return node ? [node] : []
    }),
    edges: edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to)),
    truncated: keptIds.size < ranked.length,
  }
}

function utilityOverview(store: GraphStore): LensGraphPayload {
  const result = projectEveryCall(store, LENS_CALLS_OVERVIEW_LIMIT)
  if (!result.truncated) return result
  return { ...result, summary: `${result.summary} Choose All calls for a wider graph.` }
}

function principalSummary(shown: number, total: number): string {
  return `Showing ${shown} principal call symbols of ${total}. Focus a symbol, or choose All calls, for every link.`
}

function callLeafName(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1) : name
}

/** A pure sink with a generic or tiny name. These stars tangle the overview. */
function isUtilityHub(name: string, inbound: number, outbound: number): boolean {
  if (outbound !== 0 || inbound < 4) return false
  const leaf = callLeafName(name)
  return GENERIC_SINK_NAMES.has(leaf) || leaf.length <= 2
}

function callSignalScore(name: string, inbound: number, outbound: number): number {
  const leaf = callLeafName(name)
  let weight = 1
  if (GENERIC_SINK_NAMES.has(leaf)) weight *= 0.8
  else if (leaf.length <= 2) weight *= 0.55
  if (inbound === 0 && outbound >= 3) weight *= 1.25
  const structure = 1 + outbound * 4 + Math.min(inbound, outbound) * 2 + Math.sqrt(Math.min(inbound, 6))
  return weight * structure
}

function compareScore(scoreOf: Map<string, number>, left: string, right: string): number {
  const byScore = (scoreOf.get(right) ?? 0) - (scoreOf.get(left) ?? 0)
  if (byScore !== 0) return byScore
  return left < right ? -1 : left > right ? 1 : 0
}

function dependencySeeds(store: GraphStore, target: string): CodeGraphNode[] {
  const matched = store.findNodes(target)
  const files = matched.filter((node) => FILE_KINDS.has(node.kind))
  if (files.length > 0) return files
  const paths = [...new Set(matched.map((node) => node.filePath))]
  return paths.flatMap((filePath) => {
    const node = fileNode(store, filePath)
    return node ? [node] : []
  })
}

function callSeeds(store: GraphStore, target: string): CodeGraphNode[] {
  const matched = store.findNodes(target)
  const symbols = matched.filter((node) => node.kind !== 'file')
  if (symbols.length > 0) return symbols
  const fileIds = new Set(matched.map((node) => node.id))
  const contained = store.getAllEdges()
    .filter((edge) => edge.relation === 'contains' && fileIds.has(edge.from))
    .flatMap((edge) => {
      const node = store.getNode(edge.to)
      return node && node.kind !== 'file' ? [node] : []
    })
  return contained
}

function fileNode(store: GraphStore, filePath: string): CodeGraphNode | undefined {
  const direct = store.getNode(filePath)
  if (direct && FILE_KINDS.has(direct.kind)) return direct
  return store.getAllNodes().find((node) => FILE_KINDS.has(node.kind) && node.filePath === filePath)
}

function dedupeEdges(edges: CodeGraphEdge[]): CodeGraphEdge[] {
  const seen = new Set<string>()
  const unique: CodeGraphEdge[] = []
  for (const edge of edges) {
    const key = `${edge.from}\0${edge.to}\0${edge.relation}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(edge)
  }
  return unique
}

function capGraph(
  nodes: CodeGraphNode[],
  edges: CodeGraphEdge[],
  limit: number,
  seedIds: Set<string>,
): { nodes: CodeGraphNode[]; edges: CodeGraphEdge[]; truncated: boolean } {
  const unique = new Map<string, CodeGraphNode>()
  for (const node of nodes) unique.set(node.id, node)
  const list = [...unique.values()]
  if (list.length <= limit) {
    const ids = new Set(list.map((node) => node.id))
    return {
      nodes: list,
      edges: edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
      truncated: false,
    }
  }

  const degree = new Map<string, number>()
  for (const node of list) degree.set(node.id, 0)
  for (const edge of edges) {
    if (degree.has(edge.from)) degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1)
    if (degree.has(edge.to)) degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1)
  }
  const seeds = list.filter((node) => seedIds.has(node.id))
  const rest = list
    .filter((node) => !seedIds.has(node.id))
    .sort((left, right) => {
      const byDegree = (degree.get(right.id) ?? 0) - (degree.get(left.id) ?? 0)
      if (byDegree !== 0) return byDegree
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
    })
  const kept = [...seeds, ...rest].slice(0, limit)
  const ids = new Set(kept.map((node) => node.id))
  return {
    nodes: kept,
    edges: edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
    truncated: true,
  }
}

function rootsOf(nodes: CodeGraphNode[]): string[] {
  return nodes.slice(0, 1).map((node) => node.id)
}

function payload(
  view: LensGraphPayload['view'],
  target: string,
  graph: { nodes: CodeGraphNode[]; edges: CodeGraphEdge[]; truncated: boolean },
  roots: string[],
  summary: string,
): LensGraphPayload {
  return {
    view,
    target,
    summary,
    truncated: graph.truncated,
    roots,
    nodes: graph.nodes.map(toViewNode),
    edges: graph.edges.map(toViewEdge),
  }
}

function empty(view: LensGraphPayload['view'], target: string, summary: string): LensGraphPayload {
  return { view, target, summary, truncated: false, roots: [], nodes: [], edges: [] }
}

function toViewNode(node: CodeGraphNode): LensViewNode {
  return {
    id: node.id,
    name: node.name,
    kind: node.kind,
    filePath: node.filePath,
    ...(node.line !== undefined ? { line: node.line } : {}),
  }
}

function toViewEdge(edge: CodeGraphEdge): LensViewEdge {
  return { from: edge.from, to: edge.to, relation: edge.relation }
}
