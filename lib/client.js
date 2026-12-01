window.__ModuleLoader__.load({ id: "@trench-xinxin/dsh-tool-lens", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.ts
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(index_exports);

// src/client/graph-page.tsx
var import_react = require("react");

// src/view/layout.ts
var NODE_WIDTH = 188;
var NODE_HEIGHT = 52;
var COLUMN_GAP = 72;
var ROW_GAP = 18;
function layoutGraph(ids, edges) {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return { nodes: [], width: 0, height: 0 };
  }
  const idSet = new Set(uniqueIds);
  const outgoing = /* @__PURE__ */ new Map();
  for (const id of uniqueIds) outgoing.set(id, []);
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to) continue;
    outgoing.get(edge.from)?.push(edge.to);
  }
  const layer = /* @__PURE__ */ new Map();
  for (const id of uniqueIds) layer.set(id, 0);
  const maxLayer = uniqueIds.length;
  for (let pass = 0; pass < maxLayer; pass++) {
    let changed = false;
    for (const id of uniqueIds) {
      const next = (layer.get(id) ?? 0) + 1;
      if (next >= maxLayer) continue;
      for (const to of outgoing.get(id) ?? []) {
        if ((layer.get(to) ?? 0) < next) {
          layer.set(to, next);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const columns = /* @__PURE__ */ new Map();
  for (const id of uniqueIds) {
    const index = layer.get(id) ?? 0;
    const column = columns.get(index);
    if (column) column.push(id);
    else columns.set(index, [id]);
  }
  const layerIndexes = [...columns.keys()].sort((left, right) => left - right);
  for (const index of layerIndexes) {
    columns.get(index)?.sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  }
  let maxRows = 1;
  for (const column of columns.values()) maxRows = Math.max(maxRows, column.length);
  const width = layerIndexes.length * NODE_WIDTH + Math.max(0, layerIndexes.length - 1) * COLUMN_GAP;
  const height = maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP;
  const placed = [];
  layerIndexes.forEach((index, columnIndex) => {
    const column = columns.get(index) ?? [];
    const columnHeight = column.length * NODE_HEIGHT + Math.max(0, column.length - 1) * ROW_GAP;
    const offsetY = (height - columnHeight) / 2;
    column.forEach((id, row) => {
      placed.push({
        id,
        x: columnIndex * (NODE_WIDTH + COLUMN_GAP),
        y: offsetY + row * (NODE_HEIGHT + ROW_GAP),
        layer: index
      });
    });
  });
  return { nodes: placed, width, height };
}

// src/view/payload.ts
var LENS_PANEL_ID = "lens";
var LENS_GRAPH_PATH = "/api/lens/graph";
function isViewNode(value) {
  if (typeof value !== "object" || value === null) return false;
  const node = value;
  return typeof node.id === "string" && typeof node.name === "string" && typeof node.kind === "string" && typeof node.filePath === "string" && (node.line === void 0 || typeof node.line === "number");
}
function isViewEdge(value) {
  if (typeof value !== "object" || value === null) return false;
  const edge = value;
  return typeof edge.from === "string" && typeof edge.to === "string" && typeof edge.relation === "string";
}
function parseLensGraphPayload(value) {
  if (typeof value !== "object" || value === null) return void 0;
  const payload = value;
  if (payload.view !== "dependencies" && payload.view !== "calls") return void 0;
  if (typeof payload.target !== "string" || typeof payload.summary !== "string" || typeof payload.truncated !== "boolean") {
    return void 0;
  }
  if (!Array.isArray(payload.roots) || payload.roots.some((id) => typeof id !== "string")) return void 0;
  if (!Array.isArray(payload.nodes) || !payload.nodes.every(isViewNode)) return void 0;
  if (!Array.isArray(payload.edges) || !payload.edges.every(isViewEdge)) return void 0;
  return {
    view: payload.view,
    target: payload.target,
    summary: payload.summary,
    truncated: payload.truncated,
    roots: payload.roots,
    nodes: payload.nodes,
    edges: payload.edges
  };
}

// src/client/graph-page.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var KIND_COLOR = {
  file: "#2563eb",
  component: "#d97706",
  function: "#059669",
  class: "#7c3aed",
  interface: "#0891b2",
  type: "#64748b",
  variable: "#db2777",
  api_endpoint: "#dc2626"
};
var PAGE_STYLE = `
.dsh-lens, .dsh-lens * { box-sizing: border-box; }
.dsh-lens {
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.25rem 1.25rem;
  color: inherit;
  font: 13px/1.4 ui-sans-serif, system-ui, sans-serif;
}
.dsh-lens header { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; }
.dsh-lens h1 { margin: 0; font-size: 1.05rem; font-weight: 650; }
.dsh-lens .dsh-lens-views { display: inline-flex; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 999px; overflow: hidden; }
.dsh-lens .dsh-lens-views button, .dsh-lens form button, .dsh-lens .dsh-lens-zoom button, .dsh-lens .dsh-lens-side button {
  font: inherit; color: inherit; background: transparent; border: 0; cursor: pointer;
}
.dsh-lens .dsh-lens-views button { padding: 0.35rem 0.8rem; }
.dsh-lens .dsh-lens-views button[aria-pressed="true"] { background: color-mix(in srgb, currentColor 14%, transparent); }
.dsh-lens form { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.dsh-lens input, .dsh-lens select {
  font: inherit; color: inherit; background: transparent;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 0.4rem; padding: 0.35rem 0.55rem;
}
.dsh-lens input { min-width: 14rem; }
.dsh-lens form button, .dsh-lens .dsh-lens-zoom button {
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 0.4rem; padding: 0.35rem 0.7rem;
}
.dsh-lens .dsh-lens-summary { margin: 0; opacity: 0.8; }
.dsh-lens .dsh-lens-body { flex: 1; min-height: 0; display: flex; gap: 0.75rem; }
.dsh-lens .dsh-lens-stage {
  position: relative; flex: 1; min-width: 0; overflow: hidden; border-radius: 0.75rem;
  border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
  background:
    linear-gradient(color-mix(in srgb, currentColor 7%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, currentColor 7%, transparent) 1px, transparent 1px);
  background-size: 24px 24px;
  touch-action: none;
}
.dsh-lens .dsh-lens-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.dsh-lens .dsh-lens-node {
  position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 0.1rem;
  padding: 0.35rem 0.6rem; border-radius: 0.55rem; text-align: left; cursor: pointer;
  color: #f8fafc; border: 2px solid transparent; box-shadow: 0 1px 2px rgb(0 0 0 / 18%);
}
.dsh-lens .dsh-lens-node[aria-pressed="true"] { border-color: #f8fafc; }
.dsh-lens .dsh-lens-node strong, .dsh-lens .dsh-lens-node span {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-lens .dsh-lens-node span { opacity: 0.85; font-size: 0.75rem; }
.dsh-lens .dsh-lens-zoom { position: absolute; right: 0.6rem; bottom: 0.6rem; display: flex; gap: 0.35rem; }
.dsh-lens .dsh-lens-zoom button { background: color-mix(in srgb, Canvas 88%, transparent); }
.dsh-lens .dsh-lens-empty {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 1rem; text-align: center;
}
.dsh-lens .dsh-lens-side {
  width: 16rem; flex: none; overflow: auto; padding: 0.75rem;
  border-radius: 0.75rem; border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
}
.dsh-lens .dsh-lens-side h2 { margin: 0 0 0.35rem; font-size: 0.95rem; }
.dsh-lens .dsh-lens-side p, .dsh-lens .dsh-lens-side li { margin: 0.2rem 0; }
.dsh-lens .dsh-lens-side ul { margin: 0.35rem 0 0.75rem; padding: 0; list-style: none; }
.dsh-lens .dsh-lens-side button { padding: 0; text-align: left; text-decoration: underline; }
.dsh-lens .dsh-lens-error { color: #b91c1c; }
`;
function LensPanelIcon({ size = 16 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "4", cy: "4", r: "2", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "12", cy: "8", r: "2", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "5", cy: "12.5", r: "2", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M6 4.6 10 7.2M6.2 11.4 10.2 9", stroke: "currentColor", strokeWidth: "1.4" })
  ] });
}
function LensGraphPage() {
  const [view, setView] = (0, import_react.useState)("dependencies");
  const [draft, setDraft] = (0, import_react.useState)("");
  const [target, setTarget] = (0, import_react.useState)("");
  const [depth, setDepth] = (0, import_react.useState)(3);
  const [payload, setPayload] = (0, import_react.useState)();
  const [error, setError] = (0, import_react.useState)();
  const [loading, setLoading] = (0, import_react.useState)(true);
  const [selectedId, setSelectedId] = (0, import_react.useState)();
  (0, import_react.useEffect)(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ view, depth: String(depth) });
    if (target) params.set("target", target);
    setLoading(true);
    setError(void 0);
    fetch(`${LENS_GRAPH_PATH}?${params.toString()}`, {
      signal: controller.signal,
      headers: { accept: "application/json" }
    }).then(async (response) => {
      const body = await response.json().catch(() => void 0);
      if (!response.ok) {
        const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : `Graph request failed (${response.status}).`;
        throw new Error(message);
      }
      const parsed = parseLensGraphPayload(body);
      if (!parsed) throw new Error("Graph response was not a Lens graph.");
      return parsed;
    }).then((next) => {
      setPayload(next);
      setSelectedId((current) => current && next.nodes.some((node) => node.id === current) ? current : next.roots[0]);
      setLoading(false);
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : String(cause));
      setLoading(false);
    });
    return () => {
      controller.abort();
    };
  }, [view, target, depth]);
  const selected = payload?.nodes.find((node) => node.id === selectedId);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "dsh-lens", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("style", { children: PAGE_STYLE }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", { children: "Lens graph" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-views", role: "group", "aria-label": "Graph type", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-pressed": view === "dependencies", onClick: () => {
          setView("dependencies");
        }, children: "Dependencies" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-pressed": view === "calls", onClick: () => {
          setView("calls");
        }, children: "Calls" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "form",
        {
          onSubmit: (event) => {
            event.preventDefault();
            setTarget(draft.trim());
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "input",
              {
                "aria-label": "Focus file or symbol",
                placeholder: view === "calls" ? "Symbol or file" : "File or symbol",
                value: draft,
                onChange: (event) => {
                  setDraft(event.target.value);
                }
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
              "Depth",
              " ",
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "select",
                {
                  "aria-label": "Traversal depth",
                  value: depth,
                  onChange: (event) => {
                    setDepth(Number(event.target.value));
                  },
                  children: [1, 2, 3, 4, 5].map((value) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value, children: value }, value))
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", children: "Show" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                onClick: () => {
                  setDraft("");
                  setTarget("");
                },
                children: "Workspace"
              }
            )
          ]
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: "dsh-lens-summary", children: [
      loading ? "Indexing the workspace\u2026" : error ? error : payload?.summary,
      payload?.truncated ? " The graph is trimmed to the most connected nodes." : ""
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-body", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        GraphStage,
        {
          payload,
          selectedId,
          onSelect: setSelectedId
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("aside", { className: "dsh-lens-side", children: [
        error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dsh-lens-error", children: error }) : null,
        selected ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          NodeDetail,
          {
            node: selected,
            payload,
            onSelect: (id) => {
              setSelectedId(id);
            },
            onFocus: (id) => {
              setDraft(id);
              setTarget(id);
            }
          }
        ) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "Select a node to see its file, kind, and neighbors. Drag the background to pan, and scroll to zoom." })
      ] })
    ] })
  ] });
}
function GraphStage({
  payload,
  selectedId,
  onSelect
}) {
  const stageRef = (0, import_react.useRef)(null);
  const [camera, setCamera] = (0, import_react.useState)({ x: 24, y: 24, k: 1 });
  const drag = (0, import_react.useRef)(void 0);
  const zoomFromCenter = (factor) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const px = rect && rect.width > 0 ? rect.width / 2 : 0;
    const py = rect && rect.height > 0 ? rect.height / 2 : 0;
    setCamera((current) => zoomAround(current, factor, px, py));
  };
  const layout = (0, import_react.useMemo)(
    () => layoutGraph(payload?.nodes.map((node) => node.id) ?? [], payload?.edges ?? []),
    [payload]
  );
  const placed = (0, import_react.useMemo)(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout]);
  const byId = (0, import_react.useMemo)(() => new Map(payload?.nodes.map((node) => [node.id, node]) ?? []), [payload]);
  (0, import_react.useEffect)(() => {
    const stage = stageRef.current;
    if (!stage || layout.nodes.length === 0) return;
    const fit = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (width === 0 || height === 0) return;
      const k = Math.min(1.25, (width - 48) / layout.width, (height - 48) / layout.height);
      const scale = Number.isFinite(k) && k > 0 ? k : 1;
      setCamera({
        k: scale,
        x: (width - layout.width * scale) / 2,
        y: (height - layout.height * scale) / 2
      });
    };
    fit();
  }, [layout]);
  (0, import_react.useEffect)(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setCamera((current) => zoomAround(current, event.deltaY < 0 ? 1.12 : 0.89, px, py));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      stage.removeEventListener("wheel", onWheel);
    };
  }, []);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "div",
    {
      ref: stageRef,
      className: "dsh-lens-stage",
      role: "application",
      "aria-label": "Code graph",
      onPointerDown: (event) => {
        if (isNodeTarget(event.target) || isZoomControl(event.target)) return;
        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          originX: camera.x,
          originY: camera.y
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event) => {
        const active = drag.current;
        if (!active || active.pointer !== event.pointerId) return;
        setCamera((current) => ({
          ...current,
          x: active.originX + event.clientX - active.x,
          y: active.originY + event.clientY - active.y
        }));
      },
      onPointerUp: (event) => {
        if (drag.current?.pointer === event.pointerId) drag.current = void 0;
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "div",
          {
            className: "dsh-lens-world",
            style: {
              width: layout.width,
              height: layout.height,
              transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`
            },
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("svg", { width: layout.width, height: layout.height, style: { position: "absolute", inset: 0, overflow: "visible" }, children: payload?.edges.map((edge) => {
                const from = placed.get(edge.from);
                const to = placed.get(edge.to);
                if (!from || !to) return null;
                const x1 = from.x + NODE_WIDTH;
                const y1 = from.y + NODE_HEIGHT / 2;
                const x2 = to.x;
                const y2 = to.y + NODE_HEIGHT / 2;
                const bend = Math.max(36, Math.abs(x2 - x1) / 2);
                return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "path",
                  {
                    d: edge.from === edge.to ? `M ${from.x + NODE_WIDTH - 8} ${from.y + 8} C ${from.x + NODE_WIDTH + 28} ${from.y - 20}, ${from.x + NODE_WIDTH + 28} ${from.y + 28}, ${from.x + NODE_WIDTH - 8} ${from.y + 16}` : `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
                    fill: "none",
                    stroke: "currentColor",
                    strokeOpacity: 0.45,
                    strokeWidth: 1.4
                  },
                  `${edge.from}->${edge.to}:${edge.relation}`
                );
              }) }),
              layout.nodes.map((place) => {
                const node = byId.get(place.id);
                if (!node) return null;
                return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  NodeButton,
                  {
                    node,
                    place,
                    pressed: place.id === selectedId,
                    onSelect
                  },
                  place.id
                );
              })
            ]
          }
        ),
        payload && payload.nodes.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lens-empty", children: payload.summary }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "div",
          {
            className: "dsh-lens-zoom",
            onPointerDown: (event) => {
              event.stopPropagation();
            },
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-label": "Zoom out", onClick: () => {
                zoomFromCenter(1 / 1.2);
              }, children: "\u2212" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-label": "Zoom in", onClick: () => {
                zoomFromCenter(1.2);
              }, children: "+" })
            ]
          }
        )
      ]
    }
  );
}
function NodeButton({
  node,
  place,
  pressed,
  onSelect
}) {
  const subtitle = node.kind === "file" || node.kind === "component" ? node.kind : `${node.kind} \xB7 ${fileName(node.filePath)}`;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "button",
    {
      type: "button",
      "data-lens-node": "",
      className: "dsh-lens-node",
      "aria-pressed": pressed,
      style: {
        left: place.x,
        top: place.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        background: KIND_COLOR[node.kind] ?? "#475569"
      },
      onClick: () => {
        onSelect(node.id);
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: node.name }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: subtitle })
      ]
    }
  );
}
function NodeDetail({
  node,
  payload,
  onSelect,
  onFocus
}) {
  const byId = new Map(payload?.nodes.map((item) => [item.id, item]) ?? []);
  const outgoing = payload?.edges.filter((edge) => edge.from === node.id) ?? [];
  const incoming = payload?.edges.filter((edge) => edge.to === node.id) ?? [];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: node.name }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: node.kind }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: node.line !== void 0 ? `${node.filePath}:${node.line}` : node.filePath }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: () => {
      onFocus(node.id);
    }, children: "Focus this node" }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NeighborList, { title: "Outgoing", edges: outgoing, end: "to", byId, onSelect }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NeighborList, { title: "Incoming", edges: incoming, end: "from", byId, onSelect })
  ] });
}
function NeighborList({
  title,
  edges,
  end,
  byId,
  onSelect
}) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: title }),
    edges.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "None in this view." }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { children: edges.map((edge) => {
      const id = edge[end];
      const neighbor = byId.get(id);
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: () => {
          onSelect(id);
        }, children: neighbor?.name ?? id }),
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
          "(",
          edge.relation,
          ")"
        ] })
      ] }, `${edge.from}->${edge.to}:${edge.relation}`);
    }) })
  ] });
}
function fileName(filePath) {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}
function isNodeTarget(target) {
  const element = target;
  return typeof element?.closest === "function" && element.closest("[data-lens-node]") != null;
}
function isZoomControl(target) {
  const element = target;
  return typeof element?.closest === "function" && element.closest(".dsh-lens-zoom") != null;
}
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
function zoomAround(current, factor, px, py) {
  const nextK = clamp(current.k * factor, 0.2, 2.5);
  if (nextK === current.k) return current;
  return {
    k: nextK,
    x: px - (px - current.x) * nextK / current.k,
    y: py - (py - current.y) * nextK / current.k
  };
}

// src/client/index.ts
var inject = ["slots"];
var name = "tool-lens-graph";
function apply(ctx) {
  ctx.slots.inject("sidebar.panellist", () => {
    ctx.slots.register({
      name: "sidebar.panellist",
      id: LENS_PANEL_ID,
      order: 30,
      label: "Lens"
    }, LensPanelIcon);
  });
  ctx.slots.inject("main", () => {
    ctx.slots.register({
      name: "main",
      key: LENS_PANEL_ID
    }, LensGraphPage);
  });
}
return module.exports; } });
