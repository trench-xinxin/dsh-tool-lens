/**
 * Shape a {@link GraphStore} into the dependency or call graph the Web UI draws.
 * @module @trench-xinxin/dsh-tool-lens/view/model
 */

import type { GraphStore } from '../core/graph.ts'
import type { CodeGraphEdge, CodeGraphNode } from '../core/types.ts'
import {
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
 * @returns a bounded payload. `truncated` is true when nodes were dropped to stay drawable.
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
    const edges = dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === 'calls'))
    const ids = new Set<string>()
    for (const edge of edges) {
      ids.add(edge.from)
      ids.add(edge.to)
    }
    const nodes = store.getAllNodes().filter((node) => ids.has(node.id))
    const capped = capGraph(nodes, edges, LENS_GRAPH_NODE_LIMIT, new Set())
    return payload('calls', '', capped, rootsOf(capped.nodes),
      capped.nodes.length === 0
        ? 'No symbol calls were found in this workspace.'
        : capped.truncated
          ? `Showing ${capped.nodes.length} symbols with the most call links.`
          : `Workspace call graph across ${capped.nodes.length} symbol(s).`)
  }

  const seeds = callSeeds(store, query.target)
  if (seeds.length === 0) {
    return empty('calls', query.target, `No symbol matches "${query.target}".`)
  }
  const traversal = store.traverse(seeds.map((node) => node.id), 'both', query.depth)
  const edges = dedupeEdges(traversal.edges.filter((edge) => edge.relation === 'calls'))
  const linked = new Set<string>(seeds.map((node) => node.id))
  for (const edge of edges) {
    linked.add(edge.from)
    linked.add(edge.to)
  }
  const nodes = traversal.nodes.filter((node) => linked.has(node.id) && node.kind !== 'file')
  const capped = capGraph(nodes, edges, LENS_GRAPH_NODE_LIMIT, new Set(seeds.map((node) => node.id)))
  const summary = capped.truncated
    ? `Call neighborhood of "${query.target}" (showing ${capped.nodes.length} symbols).`
    : `Call neighborhood of "${query.target}" across ${capped.nodes.length} symbol(s).`
  return payload('calls', query.target, capped, seeds.map((node) => node.id).filter((id) =>
    capped.nodes.some((node) => node.id === id)), summary)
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
