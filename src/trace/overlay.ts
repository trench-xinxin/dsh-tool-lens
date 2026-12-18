/**
 * Apply recorded graph facts on top of a projected Lens graph.
 * Facts do not rewrite the AST index. A later index refresh still shows them,
 * and a remove hides an edge that the indexer currently believes.
 * Import facts apply on the Dependencies view. Call facts apply on Calls.
 * @module @trench-xinxin/dsh-tool-lens/trace/overlay
 */

import type { GraphStore } from '../core/graph.ts'
import type { CodeGraphNode } from '../core/types.ts'
import type { LensGraphPayload, LensViewEdge, LensViewNode } from '../view/payload.ts'
import type { LensGraphFact } from './payload.ts'

/**
 * Overlay correction facts onto one graph payload.
 * @param store - indexed graph. A label attaches to a node only when the match is unique: an id wins, then a single name, then a single file path. An ambiguous label is drawn as its own overlay node.
 * @param payload - graph the page would draw without corrections.
 * @param facts - correction facts, last one winning for each endpoint pair.
 * @returns the same payload when no fact changes this view, otherwise a copy that includes the overlay.
 */
export function applyGraphOverlay(
  store: GraphStore,
  payload: LensGraphPayload,
  facts: readonly LensGraphFact[],
): LensGraphPayload {
  const relation = payload.view === 'calls' ? 'calls' : 'imports'
  const relevant = facts.filter((fact) => fact.relation === relation)
  if (relevant.length === 0) return payload

  let nodes = payload.nodes.slice()
  let edges = payload.edges.slice()
  let added = 0
  let removed = 0
  for (const fact of relevant) {
    const from = endpoint(store, fact.from, relation)
    const to = endpoint(store, fact.to, relation)
    if (fact.op === 'remove') {
      const before = edges.length
      edges = edges.filter((edge) => !matches(edge, relation, from.ids, to.ids))
      removed += before - edges.length
      continue
    }
    if (!nodes.some((node) => node.id === from.node.id)) nodes = nodes.concat(from.node)
    if (!nodes.some((node) => node.id === to.node.id)) nodes = nodes.concat(to.node)
    if (edges.some((edge) => edge.from === from.node.id && edge.to === to.node.id && edge.relation === relation)) continue
    edges = edges.concat({ from: from.node.id, to: to.node.id, relation })
    added += 1
  }
  if (added === 0 && removed === 0) return payload
  const note = [
    added > 0 ? `${added} corrected ${relation} edge${added === 1 ? '' : 's'} added` : '',
    removed > 0 ? `${removed} removed` : '',
  ].filter((part) => part.length > 0).join(', ')
  return {
    ...payload,
    nodes,
    edges,
    summary: `${payload.summary} ${note}.`,
  }
}

function endpoint(
  store: GraphStore,
  label: string,
  relation: 'calls' | 'imports',
): { node: LensViewNode; ids: Set<string> } {
  const match = exactNode(store, label, relation)
  const node = match ? toViewNode(match) : {
    id: label,
    name: label,
    kind: relation === 'imports' ? 'file' : 'function',
    filePath: relation === 'imports' ? label : '(correction)',
  }
  return { node, ids: new Set([label, node.id]) }
}

function exactNode(store: GraphStore, label: string, relation: 'calls' | 'imports'): CodeGraphNode | undefined {
  const matches = store.findNodes(label).filter((node) =>
    node.id === label || node.name === label || node.filePath === label)
  const byId = matches.filter((node) => node.id === label)
  if (byId.length === 1) return byId[0]
  if (byId.length > 1) return undefined
  const preferred = relation === 'imports'
    ? matches.filter((node) => node.kind === 'file' || node.kind === 'component')
    : matches.filter((node) => node.kind !== 'file' && node.kind !== 'component')
  const byName = preferred.filter((node) => node.name === label)
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) return undefined
  const byPath = preferred.filter((node) => node.filePath === label)
  if (byPath.length === 1) return byPath[0]
  return undefined
}

function matches(edge: LensViewEdge, relation: string, from: Set<string>, to: Set<string>): boolean {
  return edge.relation === relation && from.has(edge.from) && to.has(edge.to)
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
