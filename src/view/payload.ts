/**
 * JSON contract for the Lens graph page.
 * Shared by the host route and the Web UI client.
 * @module @trench-xinxin/dsh-tool-lens/view/payload
 */

/** Sidebar panel id and the matching `main` slot key. */
export const LENS_PANEL_ID = 'lens'

/** Exact Web UI route that serves one graph snapshot. */
export const LENS_GRAPH_PATH = '/api/lens/graph'

/** Hard cap so a large workspace stays drawable. Focused neighborhoods use this cap. */
export const LENS_GRAPH_NODE_LIMIT = 100

/**
 * Calls workspace overview budget.
 * The unfocused Calls view draws principal call chains inside this limit.
 * `scope=all` and a focused symbol still use {@link LENS_GRAPH_NODE_LIMIT}.
 */
export const LENS_CALLS_OVERVIEW_LIMIT = 16

export type LensGraphViewName = 'dependencies' | 'calls'

/** How much of the workspace call graph to draw when no symbol is focused. */
export type LensGraphScope = 'overview' | 'all'

export interface LensViewNode {
  id: string
  name: string
  kind: string
  filePath: string
  line?: number
}

export interface LensViewEdge {
  from: string
  to: string
  relation: string
}

/** One drawable dependency or call graph. */
export interface LensGraphPayload {
  view: LensGraphViewName
  target: string
  summary: string
  truncated: boolean
  roots: string[]
  nodes: LensViewNode[]
  edges: LensViewEdge[]
}

export interface LensGraphQuery {
  view: LensGraphViewName
  target: string
  depth: number
  /**
   * Workspace calls only. `overview` keeps principal call chains.
   * `all` restores the wider degree-capped graph. Ignored when `target` is set,
   * and ignored for dependencies.
   */
  scope?: LensGraphScope
}

/**
 * Parse a graph query string.
 * @param search - URL search params.
 * @returns the query, or an error message when a field is invalid.
 */
export function parseLensGraphQuery(search: URLSearchParams): LensGraphQuery | { error: string } {
  const rawView = search.get('view')
  const view = rawView === null || rawView === '' || rawView === 'dependencies'
    ? 'dependencies'
    : rawView === 'calls'
      ? 'calls'
      : undefined
  if (view === undefined) {
    return { error: 'Query "view" must be "dependencies" or "calls".' }
  }

  const rawDepth = search.get('depth')
  let depth = 3
  if (rawDepth !== null && rawDepth !== '') {
    const parsed = Number(rawDepth)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
      return { error: 'Query "depth" must be an integer from 1 to 5.' }
    }
    depth = parsed
  }

  const rawScope = search.get('scope')
  let scope: LensGraphScope = 'overview'
  if (rawScope !== null && rawScope !== '') {
    if (rawScope !== 'overview' && rawScope !== 'all') {
      return { error: 'Query "scope" must be "overview" or "all".' }
    }
    scope = rawScope
  }

  return {
    view,
    target: (search.get('target') ?? '').trim(),
    depth,
    scope,
  }
}

function isViewNode(value: unknown): value is LensViewNode {
  if (typeof value !== 'object' || value === null) return false
  const node = value as Record<string, unknown>
  return typeof node.id === 'string'
    && typeof node.name === 'string'
    && typeof node.kind === 'string'
    && typeof node.filePath === 'string'
    && (node.line === undefined || typeof node.line === 'number')
}

function isViewEdge(value: unknown): value is LensViewEdge {
  if (typeof value !== 'object' || value === null) return false
  const edge = value as Record<string, unknown>
  return typeof edge.from === 'string' && typeof edge.to === 'string' && typeof edge.relation === 'string'
}

/**
 * Narrow an unknown JSON value to a graph payload.
 * @param value - parsed JSON.
 * @returns the payload, or undefined when the shape does not match.
 */
export function parseLensGraphPayload(value: unknown): LensGraphPayload | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const payload = value as Record<string, unknown>
  if (payload.view !== 'dependencies' && payload.view !== 'calls') return undefined
  if (typeof payload.target !== 'string' || typeof payload.summary !== 'string' || typeof payload.truncated !== 'boolean') {
    return undefined
  }
  if (!Array.isArray(payload.roots) || payload.roots.some((id) => typeof id !== 'string')) return undefined
  if (!Array.isArray(payload.nodes) || !payload.nodes.every(isViewNode)) return undefined
  if (!Array.isArray(payload.edges) || !payload.edges.every(isViewEdge)) return undefined
  return {
    view: payload.view,
    target: payload.target,
    summary: payload.summary,
    truncated: payload.truncated,
    roots: payload.roots,
    nodes: payload.nodes,
    edges: payload.edges,
  }
}
