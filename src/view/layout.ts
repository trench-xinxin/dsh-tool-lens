/**
 * Layered placement for a directed graph.
 * Sources sit on the left and edges point to the right, which matches
 * import and call direction. Cycles stop increasing depth once every node
 * has been relaxed once per node, so a loop cannot push a node off the canvas.
 * @module @trench-xinxin/dsh-tool-lens/view/layout
 */

export const NODE_WIDTH = 200
export const NODE_HEIGHT = 52
/** Room between cards so curves do not sit on the node borders. */
const COLUMN_GAP = 88
const ROW_GAP = 22

export interface PlacedNode {
  id: string
  x: number
  y: number
  layer: number
}

export interface GraphLayout {
  nodes: PlacedNode[]
  width: number
  height: number
}

/**
 * Place nodes in columns by longest-path depth.
 * @param ids - node ids to place. Order is only a tie-break.
 * @param edges - directed edges. Edges that leave the id set are ignored.
 * @returns top-left coordinates and the canvas size that contains every node.
 */
export function layoutGraph(
  ids: readonly string[],
  edges: readonly { from: string; to: string }[],
): GraphLayout {
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) {
    return { nodes: [], width: 0, height: 0 }
  }

  const idSet = new Set(uniqueIds)
  const outgoing = new Map<string, string[]>()
  for (const id of uniqueIds) outgoing.set(id, [])
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to) continue
    outgoing.get(edge.from)?.push(edge.to)
  }

  const layer = new Map<string, number>()
  for (const id of uniqueIds) layer.set(id, 0)
  const maxLayer = uniqueIds.length
  for (let pass = 0; pass < maxLayer; pass++) {
    let changed = false
    for (const id of uniqueIds) {
      const next = (layer.get(id) ?? 0) + 1
      if (next >= maxLayer) continue
      for (const to of outgoing.get(id) ?? []) {
        if ((layer.get(to) ?? 0) < next) {
          layer.set(to, next)
          changed = true
        }
      }
    }
    if (!changed) break
  }

  const columns = new Map<number, string[]>()
  for (const id of uniqueIds) {
    const index = layer.get(id) ?? 0
    const column = columns.get(index)
    if (column) column.push(id)
    else columns.set(index, [id])
  }
  const layerIndexes = [...columns.keys()].sort((left, right) => left - right)
  for (const index of layerIndexes) {
    columns.get(index)?.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  }

  let maxRows = 1
  for (const column of columns.values()) maxRows = Math.max(maxRows, column.length)
  const width = layerIndexes.length * NODE_WIDTH + Math.max(0, layerIndexes.length - 1) * COLUMN_GAP
  const height = maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP
  const placed: PlacedNode[] = []
  layerIndexes.forEach((index, columnIndex) => {
    const column = columns.get(index) ?? []
    const columnHeight = column.length * NODE_HEIGHT + Math.max(0, column.length - 1) * ROW_GAP
    const offsetY = (height - columnHeight) / 2
    column.forEach((id, row) => {
      placed.push({
        id,
        x: columnIndex * (NODE_WIDTH + COLUMN_GAP),
        y: offsetY + row * (NODE_HEIGHT + ROW_GAP),
        layer: index,
      })
    })
  })

  return { nodes: placed, width, height }
}
