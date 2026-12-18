/**
 * Host route that serves the Lens graph to the Web UI.
 * The page is a client plugin; this route is the data it reads.
 * Registration waits for `webServer`, so headless runs keep the tool and skip the route.
 * @module @trench-xinxin/dsh-tool-lens/web/route
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CodeAnalyzer } from '../analyzer.ts'
import { applyGraphOverlay } from '../trace/overlay.ts'
import type { LensGraphFact } from '../trace/payload.ts'
import { projectLensGraph } from '../view/model.ts'
import { LENS_GRAPH_PATH, parseLensGraphQuery } from '../view/payload.ts'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
} as const

export interface LensGraphRouteOptions {
  /** Reuse the session analyzer's incremental cache when true. */
  cache: boolean
  /** Workspace directory indexed for the request. */
  workspaceRoot: () => string
  /** Correction facts drawn on top of the indexed graph. */
  overlay?: () => readonly LensGraphFact[]
}

/**
 * Answer `GET /api/lens/graph`.
 * @param analyzer - shared indexer.
 * @param workspaceRoot - directory to scan.
 * @param request - Fetch request. Its URL carries `view`, `target`, `depth`, and optional `scope`.
 * @param options - cache policy and optional correction overlay.
 * @returns JSON graph payload, or a JSON error.
 */
export async function serveLensGraph(
  analyzer: CodeAnalyzer,
  workspaceRoot: string,
  request: Request,
  options: { cache: boolean; overlay?: () => readonly LensGraphFact[] },
): Promise<Response> {
  const query = parseLensGraphQuery(new URL(request.url).searchParams)
  if ('error' in query) {
    return Response.json({ error: query.error }, { status: 400, headers: JSON_HEADERS })
  }

  try {
    const store = await analyzer.indexDirectory(workspaceRoot, request.signal, {
      forceReindex: !options.cache,
    })
    const projected = projectLensGraph(store, query)
    const facts = options.overlay?.() ?? []
    return Response.json(applyGraphOverlay(store, projected, facts), { headers: JSON_HEADERS })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Response.json({ error: message }, { status: 500, headers: JSON_HEADERS })
  }
}

/**
 * Register the graph route once the Web UI server is up.
 * @param ctx - host context. No-op when this runtime has no `inject` (unit tests, non-cordis hosts).
 * @param analyzer - shared indexer.
 * @param options - cache policy and workspace lookup.
 */
export function registerLensGraphRoute(
  ctx: Context,
  analyzer: CodeAnalyzer,
  options: LensGraphRouteOptions,
): void {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(() => {
      const dispose = scoped.webServer?.register({
        kind: 'exact',
        path: LENS_GRAPH_PATH,
        resource: (request) => serveLensGraph(analyzer, options.workspaceRoot(), request, options),
      })
      return () => { dispose?.() }
    })
  })
}
