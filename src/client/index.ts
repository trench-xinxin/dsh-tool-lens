/**
 * Browser half of DeepSeek Lens.
 *
 * DSH loads this file from `package.json` `dsh.client` as `lib/client.js`.
 * The bundle registers a factory with `window.__ModuleLoader__`. Cordis then
 * calls `apply`, which occupies the sidebar panel list and the layout `main`
 * slot under the same id. The page reads `GET /api/lens/graph`.
 * @module @trench-xinxin/dsh-tool-lens/client
 */

import { LensGraphPage, LensPanelIcon } from './graph-page.tsx'
import { LENS_PANEL_ID } from '../view/payload.ts'

/** Cordis service this client entry waits for. */
export const inject = ['slots']

/** Distinct from the host tool plugin name `tool-lens`. */
export const name = 'tool-lens-graph'

interface LensSlots {
  inject(name: string, callback: () => void): void
  register(options: {
    name: string
    id?: string
    key?: string
    order?: number
    label?: string
  }, component: unknown): () => void
}

/**
 * Mount the Lens graph into the Web UI sidebar and main panel.
 * @param ctx - browser context. `slots` is present because of {@link inject}.
 */
export function apply(ctx: { slots: LensSlots }): void {
  ctx.slots.inject('sidebar.panellist', () => {
    ctx.slots.register({
      name: 'sidebar.panellist',
      id: LENS_PANEL_ID,
      order: 30,
      label: 'Lens',
    }, LensPanelIcon)
  })
  ctx.slots.inject('main', () => {
    ctx.slots.register({
      name: 'main',
      key: LENS_PANEL_ID,
    }, LensGraphPage)
  })
}
