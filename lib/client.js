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
var NODE_WIDTH = 200;
var NODE_HEIGHT = 52;
var COLUMN_GAP = 88;
var ROW_GAP = 22;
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

// src/trace/payload.ts
var LENS_TRACE_PANEL_ID = "lens-trace";
var LENS_TRACE_PATH = "/api/lens/trace";
var LENS_TRACE_CORRECTION_PATH = "/api/lens/trace/corrections";
var LENS_GRAPH_REFRESH_EVENT = "dsh-lens-graph-refresh";
var KINDS = /* @__PURE__ */ new Set(["query", "thought", "reply", "tool"]);
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
function isFact(value) {
  if (!isRecord(value)) return false;
  return (value.op === "add" || value.op === "remove") && (value.relation === "calls" || value.relation === "imports") && typeof value.from === "string" && typeof value.to === "string";
}
function isTraceRecord(value) {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.kind === "string" && KINDS.has(value.kind) && (value.status === "live" || value.status === "settled") && typeof value.title === "string" && typeof value.text === "string" && typeof value.sessionId === "string" && (value.turn === void 0 || typeof value.turn === "number") && (value.step === void 0 || typeof value.step === "number") && (value.toolName === void 0 || typeof value.toolName === "string") && (value.callId === void 0 || typeof value.callId === "string") && (value.correctedText === void 0 || typeof value.correctedText === "string") && (value.supersedes === void 0 || Array.isArray(value.supersedes) && value.supersedes.every((id) => typeof id === "string"));
}
function parseLensTracePayload(value) {
  if (!isRecord(value) || typeof value.revision !== "number" || !Number.isFinite(value.revision)) return void 0;
  if (!Array.isArray(value.records) || !value.records.every(isTraceRecord)) return void 0;
  if (!Array.isArray(value.overlay) || !value.overlay.every(isFact)) return void 0;
  return {
    revision: value.revision,
    records: value.records,
    overlay: value.overlay
  };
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
var KIND_ACCENT = {
  file: "var(--dsw-static-deepseek-500, #4176e6)",
  component: "var(--dsw-static-amber-600, #dd8629)",
  function: "var(--dsw-static-green-500, #1f9d55)",
  class: "#6d5bd0",
  interface: "#0e7490",
  type: "var(--dsw-static-neutral-500, #7f8287)",
  variable: "#c43b78",
  api_endpoint: "var(--dsw-static-red-400, #e11d48)"
};
var KIND_LABEL = {
  file: "File",
  component: "Component",
  function: "Function",
  class: "Class",
  interface: "Interface",
  type: "Type",
  variable: "Variable",
  api_endpoint: "API endpoint"
};
var PAGE_STYLE = `
.dsh-lens, .dsh-lens * { box-sizing: border-box; }
.dsh-lens {
  --lens-ink: var(--dsw-alias-label-primary, #0f1115);
  --lens-secondary: var(--dsw-alias-label-secondary, #61666b);
  --lens-tertiary: var(--dsw-alias-label-tertiary, #81858c);
  --lens-caption: var(--dsw-alias-label-caption, #adb2b8);
  --lens-fill: var(--dsw-alias-button-elevated-fill, #fff);
  --lens-canvas: var(--dsw-alias-bg-module-platform, #f5f6f7);
  --lens-line: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  --lens-line-strong: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
  --lens-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  --lens-accent: var(--dsw-alias-state-business-primary, #4176e6);
  --lens-primary: var(--dsw-alias-button-primary-fill, #0f1115);
  --lens-primary-ink: var(--dsw-alias-label-primary-foreground, #fff);
  --lens-primary-hover: var(--dsw-alias-button-primary-hover, #43454a);
  --lens-radius: var(--dsw-radius-sm, 8px);
  --lens-control: 32px;
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px 16px;
  color: var(--lens-ink);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif);
  font-size: 14px;
  line-height: 22px;
}
.dsh-lens button, .dsh-lens input, .dsh-lens select { font: inherit; color: inherit; }
.dsh-lens button { background: transparent; border: 0; cursor: pointer; }
.dsh-lens header {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px;
}
.dsh-lens h1 {
  margin: 0; font-size: 16px; font-weight: 600; line-height: var(--lens-control);
  letter-spacing: -0.011em;
}
.dsh-lens .dsh-lens-views {
  display: inline-flex; align-items: center; height: var(--lens-control);
  padding: 2px; gap: 2px; border-radius: var(--lens-radius);
  background: color-mix(in srgb, var(--lens-ink) 8%, transparent);
}
.dsh-lens .dsh-lens-views button {
  height: 28px; padding: 0 12px; border-radius: 6px;
  color: var(--lens-secondary); font-weight: 500; white-space: nowrap;
}
.dsh-lens .dsh-lens-views button[aria-pressed="true"] {
  background: var(--lens-fill); color: var(--lens-ink); font-weight: 600;
  box-shadow:
    0 1px 2px color-mix(in srgb, var(--lens-ink) 14%, transparent),
    0 0 0 0.5px color-mix(in srgb, var(--lens-ink) 10%, transparent);
}
.dsh-lens form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsh-lens .dsh-lens-search { position: relative; display: inline-flex; align-items: center; }
.dsh-lens .dsh-lens-search svg {
  position: absolute; left: 10px; color: var(--lens-caption); pointer-events: none;
}
.dsh-lens input, .dsh-lens select {
  height: var(--lens-control); border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill);
  padding: 0 10px;
}
.dsh-lens input { width: 16rem; padding-left: 30px; }
.dsh-lens input::placeholder { color: var(--lens-caption); }
.dsh-lens input:focus-visible, .dsh-lens select:focus-visible, .dsh-lens button:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--lens-accent));
  outline-offset: 1px;
}
.dsh-lens .dsh-lens-field { display: inline-flex; align-items: center; gap: 6px; color: var(--lens-secondary); font-size: 13px; }
.dsh-lens select {
  appearance: none; padding: 0 26px 0 10px; cursor: pointer;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%2381858c' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/></svg>");
  background-repeat: no-repeat; background-position: right 8px center;
}
.dsh-lens .dsh-lens-show, .dsh-lens .dsh-lens-workspace {
  height: var(--lens-control); padding: 0 12px; border-radius: var(--lens-radius); font-weight: 500;
}
.dsh-lens .dsh-lens-show { background: var(--lens-primary); color: var(--lens-primary-ink); }
.dsh-lens .dsh-lens-workspace {
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill);
}
@media (hover: hover) {
  .dsh-lens .dsh-lens-views button:hover { color: var(--lens-ink); }
  .dsh-lens .dsh-lens-show:hover { background: var(--lens-primary-hover); }
  .dsh-lens .dsh-lens-workspace:hover,
  .dsh-lens .dsh-lens-focus:hover,
  .dsh-lens .dsh-lens-neighbor:hover,
  .dsh-lens .dsh-lens-zoom button:hover { background: var(--lens-hover); }
}
.dsh-lens .dsh-lens-summary {
  margin: -4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-body { flex: 1; min-height: 0; display: flex; gap: 12px; }
.dsh-lens .dsh-lens-stage {
  position: relative; flex: 1; min-width: 0; overflow: hidden;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line);
  background-color: var(--lens-canvas);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--lens-ink) 9%, transparent) 0.7px, transparent 0.85px);
  background-size: 20px 20px;
  cursor: grab; touch-action: none; user-select: none;
}
.dsh-lens .dsh-lens-stage.is-panning { cursor: grabbing; }
.dsh-lens .dsh-lens-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.dsh-lens .dsh-lens-edge {
  fill: none; stroke: color-mix(in srgb, var(--lens-secondary) 62%, transparent);
  stroke-width: 1.35; stroke-linecap: round; vector-effect: non-scaling-stroke;
}
.dsh-lens .dsh-lens-edge[data-state="hot"] { stroke: var(--lens-accent); stroke-width: 1.9; }
.dsh-lens .dsh-lens-edge[data-state="dim"] { stroke: color-mix(in srgb, var(--lens-tertiary) 72%, transparent); stroke-width: 1.15; }
.dsh-lens .dsh-lens-node {
  position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 1px;
  padding: 6px 10px 6px 12px; border-radius: var(--lens-radius); text-align: left; cursor: pointer;
  color: var(--lens-ink); border: 0.5px solid var(--lens-line-strong);
  background:
    linear-gradient(var(--node-accent, var(--lens-accent)), var(--node-accent, var(--lens-accent))) left / 3px 100% no-repeat,
    var(--lens-fill);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lens-ink) 6%, transparent);
}
.dsh-lens .dsh-lens-node strong, .dsh-lens .dsh-lens-node span {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-lens .dsh-lens-node strong { font-size: 12.5px; font-weight: 600; line-height: 16px; letter-spacing: -0.011em; }
.dsh-lens .dsh-lens-node span { font-size: 11px; line-height: 14px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-node[aria-pressed="true"] {
  border-color: var(--lens-accent); z-index: 1;
  background:
    linear-gradient(var(--node-accent, var(--lens-accent)), var(--node-accent, var(--lens-accent))) left / 3px 100% no-repeat,
    color-mix(in srgb, var(--lens-accent) 8%, var(--lens-fill));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--lens-accent) 18%, transparent);
}
@media (hover: hover) {
  .dsh-lens .dsh-lens-node:hover { border-color: color-mix(in srgb, var(--lens-ink) 22%, transparent); }
  .dsh-lens .dsh-lens-node[aria-pressed="true"]:hover { border-color: var(--lens-accent); }
}
.dsh-lens .dsh-lens-zoom {
  position: absolute; right: 12px; bottom: 12px;
  display: flex; align-items: center; height: 36px; padding: 2px;
  border-radius: 10px; border: 0.5px solid var(--lens-line-strong);
  background: var(--lens-fill);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--lens-ink) 10%, transparent);
}
.dsh-lens .dsh-lens-zoom button {
  width: 32px; height: 32px; border-radius: 8px; display: grid; place-items: center; color: var(--lens-ink);
}
.dsh-lens .dsh-lens-zoom-level {
  min-width: 2.75rem; text-align: center; font-size: 11px; line-height: 16px;
  font-variant-numeric: tabular-nums; color: var(--lens-tertiary);
}
.dsh-lens .dsh-lens-empty {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center;
  color: var(--lens-secondary); font-size: 13px;
}
.dsh-lens .dsh-lens-side {
  width: 18.5rem; flex: none; min-height: 0; overflow: auto; padding: 0;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line); background: var(--lens-fill);
  scrollbar-gutter: stable;
}
.dsh-lens .dsh-lens-side-head {
  position: sticky; top: 0; z-index: 1;
  padding: 14px 14px 12px; background: var(--lens-fill);
  border-bottom: 0.5px solid var(--lens-line);
}
.dsh-lens .dsh-lens-side-body { padding: 0 14px 16px; }
.dsh-lens .dsh-lens-side-empty { padding: 14px; }
.dsh-lens .dsh-lens-kind {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-kind i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--node-accent, var(--lens-accent));
}
.dsh-lens .dsh-lens-side h2 {
  margin: 2px 0 0; font-size: 15px; font-weight: 600; line-height: 20px;
  letter-spacing: -0.011em; word-break: break-word;
}
.dsh-lens .dsh-lens-path {
  margin: 4px 0 0; font-family: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', Consolas, 'Liberation Mono', Menlo, Courier);
  font-size: 12px; line-height: 18px; color: var(--lens-secondary); word-break: break-all;
}
.dsh-lens .dsh-lens-focus {
  width: 100%; height: var(--lens-control); margin-top: 12px; border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill); font-weight: 500;
}
.dsh-lens .dsh-lens-section {
  display: flex; align-items: center; justify-content: space-between;
  margin: 16px 0 0; font-size: 12px; font-weight: 600; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens .dsh-lens-section span:last-child {
  font-weight: 500; color: var(--lens-tertiary); font-variant-numeric: tabular-nums;
}
.dsh-lens .dsh-lens-none { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-side ul { margin: 4px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.dsh-lens .dsh-lens-neighbor {
  width: 100%; display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: 6px; text-align: left;
}
.dsh-lens .dsh-lens-neighbor-name {
  min-width: 0; font-weight: 500; line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-lens .dsh-lens-rel { flex: none; font-size: 11px; line-height: 16px; color: var(--lens-tertiary); }
.dsh-lens .dsh-lens-side-empty p { margin: 0; color: var(--lens-secondary); font-size: 13px; line-height: 20px; }
.dsh-lens .dsh-lens-side-empty .dsh-lens-hint { margin-top: 8px; color: var(--lens-tertiary); font-size: 12px; line-height: 18px; }
.dsh-lens .dsh-lens-error { color: var(--dsw-static-red-400, #dc2626); }
.dsh-lens .dsh-lens-side > .dsh-lens-error { margin: 14px 14px 0; }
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
  const [callScope, setCallScope] = (0, import_react.useState)("overview");
  const [draft, setDraft] = (0, import_react.useState)("");
  const [target, setTarget] = (0, import_react.useState)("");
  const [depth, setDepth] = (0, import_react.useState)(3);
  const [payload, setPayload] = (0, import_react.useState)();
  const [error, setError] = (0, import_react.useState)();
  const [loading, setLoading] = (0, import_react.useState)(true);
  const [selectedId, setSelectedId] = (0, import_react.useState)();
  const [overlayTick, setOverlayTick] = (0, import_react.useState)(0);
  (0, import_react.useEffect)(() => {
    const refresh = () => {
      setOverlayTick((value) => value + 1);
    };
    window.addEventListener(LENS_GRAPH_REFRESH_EVENT, refresh);
    return () => {
      window.removeEventListener(LENS_GRAPH_REFRESH_EVENT, refresh);
    };
  }, []);
  (0, import_react.useEffect)(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ view, depth: String(depth) });
    if (target) params.set("target", target);
    else if (view === "calls" && callScope === "all") params.set("scope", "all");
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
  }, [view, target, depth, callScope, overlayTick]);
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
      view === "calls" && target === "" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-views", role: "group", "aria-label": "Calls detail", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            "aria-pressed": callScope === "overview",
            title: "Highest-signal call chains",
            onClick: () => {
              setCallScope("overview");
            },
            children: "Overview"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            "aria-pressed": callScope === "all",
            title: "Every call link, trimmed only when the graph is too large to draw",
            onClick: () => {
              setCallScope("all");
            },
            children: "All calls"
          }
        )
      ] }) : null,
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "form",
        {
          onSubmit: (event) => {
            event.preventDefault();
            setTarget(draft.trim());
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dsh-lens-search", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SearchIcon, {}),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  "aria-label": "Focus file or symbol",
                  placeholder: view === "calls" ? "Symbol or file" : "File or symbol",
                  value: draft,
                  autoComplete: "off",
                  spellCheck: false,
                  onChange: (event) => {
                    setDraft(event.target.value);
                  }
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dsh-lens-field", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Depth" }),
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
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", className: "dsh-lens-show", children: "Show" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                className: "dsh-lens-workspace",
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
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { className: error ? "dsh-lens-summary dsh-lens-error" : "dsh-lens-summary", children: [
      loading ? "Indexing the workspace\u2026" : error ? error : payload?.summary,
      payload?.truncated && !(view === "calls" && target === "" && callScope === "overview") ? view === "calls" && target !== "" ? " The graph is trimmed to the nearest calls." : " The graph is trimmed to the most connected nodes." : ""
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
        ) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-side-empty", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "Select a node to see its file, kind, and neighbors." }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dsh-lens-hint", children: "Drag the canvas to pan. Scroll or use the zoom controls to zoom." })
        ] })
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
  const edges = (0, import_react.useMemo)(() => orderedEdges(payload?.edges ?? [], selectedId), [payload, selectedId]);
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
  const endPan = (event) => {
    event.currentTarget.classList.remove("is-panning");
    if (drag.current?.pointer === event.pointerId) drag.current = void 0;
  };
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
        event.currentTarget.classList.add("is-panning");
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
      onPointerUp: endPan,
      onPointerCancel: endPan,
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
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: layout.width, height: layout.height, style: { position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("defs", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: "dsh-lens-arrow-hot", viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "9", markerHeight: "9", orient: "auto", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("polygon", { points: "0,1 9,5 0,9", fill: "#4176e6" }) }) }),
                edges.map((edge) => {
                  const from = placed.get(edge.from);
                  const to = placed.get(edge.to);
                  if (!from || !to) return null;
                  const state = edgeState(edge, selectedId);
                  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                    "path",
                    {
                      className: "dsh-lens-edge",
                      "data-state": state,
                      d: edgePath(from, to),
                      markerEnd: state === "hot" ? "url(#dsh-lens-arrow-hot)" : void 0
                    },
                    `${edge.from}->${edge.to}:${edge.relation}`
                  );
                })
              ] }),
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
              }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ZoomGlyph, { kind: "out" }) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dsh-lens-zoom-level", children: [
                Math.round(camera.k * 100),
                "%"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-label": "Zoom in", onClick: () => {
                zoomFromCenter(1.2);
              }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ZoomGlyph, { kind: "in" }) })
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
  const lines = nodeLines(node);
  const located = node.line !== void 0 ? `${node.filePath}:${node.line}` : node.filePath;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "button",
    {
      type: "button",
      "data-lens-node": "",
      className: "dsh-lens-node",
      "aria-pressed": pressed,
      title: node.name === located ? located : `${node.name} \u2014 ${located}`,
      style: {
        left: place.x,
        top: place.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        ["--node-accent"]: kindAccent(node.kind)
      },
      onClick: () => {
        onSelect(node.id);
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: lines.title }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: lines.meta })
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
  const location = node.line !== void 0 ? `${node.filePath}:${node.line}` : node.filePath;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-side-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-kind", style: { ["--node-accent"]: kindAccent(node.kind) }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { "aria-hidden": "true" }),
        kindLabel(node.kind)
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { children: node.name }),
      location !== node.name ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dsh-lens-path", children: location }) : null,
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-lens-focus", onClick: () => {
        onFocus(node.id);
      }, children: "Focus this node" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-side-body", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NeighborList, { title: "Outgoing", edges: outgoing, end: "to", byId, onSelect }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NeighborList, { title: "Incoming", edges: incoming, end: "from", byId, onSelect })
    ] })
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
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lens-section", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: title }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: edges.length })
    ] }),
    edges.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "dsh-lens-none", children: "None in this view." }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { children: edges.map((edge) => {
      const id = edge[end];
      const neighbor = byId.get(id);
      const label = neighbor?.name ?? id;
      return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", className: "dsh-lens-neighbor", title: label, onClick: () => {
        onSelect(id);
      }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lens-neighbor-name", children: label }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lens-rel", children: edge.relation })
      ] }) }, `${edge.from}->${edge.to}:${edge.relation}`);
    }) })
  ] });
}
function SearchIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "14", height: "14", viewBox: "0 0 14 14", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "6.25", cy: "6.25", r: "3.75", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("line", { x1: "9.2", y1: "9.2", x2: "12", y2: "12", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round" })
  ] });
}
function ZoomGlyph({ kind }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "14", height: "14", viewBox: "0 0 14 14", fill: "none", "aria-hidden": "true", children: [
    kind === "in" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M7 3v8M3 7h8", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }) : null,
    kind === "out" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3 7h8", stroke: "currentColor", strokeWidth: "1.6", strokeLinecap: "round" }) : null
  ] });
}
function nodeLines(node) {
  if (node.kind === "file" || node.kind === "component") {
    const title = fileName(node.name);
    const directory = directoryName(node.name);
    return { title, meta: directory || kindLabel(node.kind) };
  }
  const dot = node.name.lastIndexOf(".");
  if (dot > 0 && dot < node.name.length - 1) {
    return {
      title: node.name.slice(dot + 1),
      meta: `${node.name.slice(0, dot)} \xB7 ${fileName(node.filePath)}`
    };
  }
  return { title: node.name, meta: `${kindLabel(node.kind)} \xB7 ${fileName(node.filePath)}` };
}
function kindAccent(kind) {
  return KIND_ACCENT[kind] ?? "var(--dsw-static-neutral-500, #7f8287)";
}
function kindLabel(kind) {
  return KIND_LABEL[kind] ?? kind.replaceAll("_", " ");
}
function fileName(filePath) {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}
function directoryName(filePath) {
  const parts = filePath.split(/[/\\]/).filter(Boolean);
  parts.pop();
  return parts.join("/");
}
function orderedEdges(edges, selectedId) {
  if (!selectedId) return [...edges];
  return [...edges].sort((left, right) => Number(touches(left, selectedId)) - Number(touches(right, selectedId)));
}
function edgeState(edge, selectedId) {
  if (!selectedId) return "idle";
  return touches(edge, selectedId) ? "hot" : "dim";
}
function touches(edge, id) {
  return edge.from === id || edge.to === id;
}
function edgePath(from, to) {
  if (from.id === to.id) {
    return `M ${from.x + NODE_WIDTH - 10} ${from.y + 8} C ${from.x + NODE_WIDTH + 28} ${from.y - 22}, ${from.x + NODE_WIDTH + 28} ${from.y + 30}, ${from.x + NODE_WIDTH - 10} ${from.y + 18}`;
  }
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x - 2;
  const y2 = to.y + NODE_HEIGHT / 2;
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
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

// src/client/trace-page.tsx
var import_react2 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
var KIND_LABEL2 = {
  query: "Query",
  thought: "Thought",
  reply: "Reply",
  tool: "Tool"
};
var KIND_ACCENT2 = {
  query: "var(--dsw-static-deepseek-500, #4176e6)",
  thought: "#6d5bd0",
  reply: "var(--dsw-static-green-500, #1f9d55)",
  tool: "var(--dsw-static-amber-600, #dd8629)"
};
var PAGE_STYLE2 = `
.dsh-lens-trace, .dsh-lens-trace * { box-sizing: border-box; }
.dsh-lens-trace {
  --lens-ink: var(--dsw-alias-label-primary, #0f1115);
  --lens-secondary: var(--dsw-alias-label-secondary, #61666b);
  --lens-tertiary: var(--dsw-alias-label-tertiary, #81858c);
  --lens-caption: var(--dsw-alias-label-caption, #adb2b8);
  --lens-fill: var(--dsw-alias-button-elevated-fill, #fff);
  --lens-canvas: var(--dsw-alias-bg-module-platform, #f5f6f7);
  --lens-line: var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1));
  --lens-line-strong: var(--dsw-alias-border-l3, rgba(0, 0, 0, 0.12));
  --lens-hover: var(--dsw-alias-interactive-bg-hover, rgba(38, 49, 72, 0.06));
  --lens-accent: var(--dsw-alias-state-business-primary, #4176e6);
  --lens-primary: var(--dsw-alias-button-primary-fill, #0f1115);
  --lens-primary-ink: var(--dsw-alias-label-primary-foreground, #fff);
  --lens-primary-hover: var(--dsw-alias-button-primary-hover, #43454a);
  --lens-radius: var(--dsw-radius-sm, 8px);
  --lens-control: 32px;
  height: 100%;
  min-height: 24rem;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px 16px;
  color: var(--lens-ink);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Helvetica, Arial, sans-serif);
  font-size: 14px;
  line-height: 22px;
}
.dsh-lens-trace button, .dsh-lens-trace input, .dsh-lens-trace select, .dsh-lens-trace textarea { font: inherit; color: inherit; }
.dsh-lens-trace button { background: transparent; border: 0; cursor: pointer; }
.dsh-lens-trace header.dsh-lens-trace-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px;
}
.dsh-lens-trace h1 {
  margin: 0; font-size: 16px; font-weight: 600; line-height: var(--lens-control);
  letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-live {
  display: inline-flex; align-items: center; gap: 6px; height: var(--lens-control);
  margin: 0; padding: 0 10px; border-radius: var(--lens-radius);
  background: color-mix(in srgb, var(--lens-ink) 8%, transparent);
  color: var(--lens-secondary); font-size: 13px; font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-live i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--lens-caption);
}
.dsh-lens-trace .dsh-lens-trace-live[data-connected="true"] { color: var(--lens-ink); }
.dsh-lens-trace .dsh-lens-trace-live[data-connected="true"] i {
  background: var(--dsw-static-green-500, #1f9d55);
}
.dsh-lens-trace .dsh-lens-trace-summary {
  margin: -4px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-body { flex: 1; min-height: 0; display: flex; gap: 12px; }
.dsh-lens-trace .dsh-lens-trace-stage {
  flex: 1; min-width: 0; min-height: 0; overflow: auto;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line);
  background-color: var(--lens-canvas);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--lens-ink) 9%, transparent) 0.7px, transparent 0.85px);
  background-size: 20px 20px;
  padding: 12px;
}
.dsh-lens-trace ol {
  margin: 0; padding: 0; list-style: none;
  display: flex; flex-direction: column; gap: 8px;
}
.dsh-lens-trace article {
  --row-accent: var(--lens-accent);
  border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong);
  background:
    linear-gradient(var(--row-accent), var(--row-accent)) left / 3px 100% no-repeat,
    var(--lens-fill);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--lens-ink) 6%, transparent);
  padding: 10px 12px 12px 14px;
}
.dsh-lens-trace article[data-status="live"] {
  border-color: color-mix(in srgb, var(--row-accent) 55%, var(--lens-line-strong));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--row-accent) 14%, transparent);
}
.dsh-lens-trace article header {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.dsh-lens-trace article h2 {
  margin: 0; min-width: 0; font-size: 13px; font-weight: 600; line-height: 18px;
  letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-kind {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-kind i {
  width: 8px; height: 8px; border-radius: 99px; background: var(--row-accent);
}
.dsh-lens-trace .dsh-lens-trace-chip {
  margin-left: auto; font-size: 11px; line-height: 16px; font-weight: 500;
  color: var(--lens-tertiary);
}
.dsh-lens-trace article[data-status="live"] .dsh-lens-trace-chip { color: var(--row-accent); }
.dsh-lens-trace pre {
  margin: 8px 0 0; white-space: pre-wrap; word-break: break-word;
  font-family: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', Consolas, 'Liberation Mono', Menlo, Courier);
  font-size: 12px; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace .dsh-lens-trace-original {
  margin: 6px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary);
}
.dsh-lens-trace .dsh-lens-trace-session {
  margin: 6px 0 0; font-size: 12px; line-height: 18px; color: var(--lens-tertiary);
}
.dsh-lens-trace .dsh-lens-trace-correct,
.dsh-lens-trace .dsh-lens-trace-cancel {
  height: var(--lens-control); margin-top: 10px; padding: 0 12px;
  border-radius: var(--lens-radius); border: 0.5px solid var(--lens-line-strong);
  background: var(--lens-fill); font-weight: 500;
}
.dsh-lens-trace form { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.dsh-lens-trace form label {
  display: flex; flex-direction: column; gap: 4px; min-width: 0;
  font-size: 12px; line-height: 18px; font-weight: 500; color: var(--lens-secondary);
}
.dsh-lens-trace input, .dsh-lens-trace select, .dsh-lens-trace textarea {
  width: 100%; border-radius: var(--lens-radius);
  border: 0.5px solid var(--lens-line-strong); background: var(--lens-fill); color: var(--lens-ink);
}
.dsh-lens-trace input, .dsh-lens-trace select { height: var(--lens-control); padding: 0 10px; }
.dsh-lens-trace textarea { min-height: 4.5rem; padding: 8px 10px; resize: vertical; line-height: 20px; }
.dsh-lens-trace input::placeholder { color: var(--lens-caption); }
.dsh-lens-trace select {
  appearance: none; padding-right: 26px; cursor: pointer;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'><path d='M2.5 4.5 6 8l3.5-3.5' fill='none' stroke='%2381858c' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/></svg>");
  background-repeat: no-repeat; background-position: right 8px center;
}
.dsh-lens-trace input:focus-visible, .dsh-lens-trace select:focus-visible,
.dsh-lens-trace textarea:focus-visible, .dsh-lens-trace button:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--lens-accent));
  outline-offset: 1px;
}
.dsh-lens-trace .dsh-lens-trace-fields { display: flex; flex-wrap: wrap; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-fields label { flex: 1; min-width: 8rem; }
.dsh-lens-trace .dsh-lens-trace-row { display: flex; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-actions { display: flex; gap: 8px; }
.dsh-lens-trace .dsh-lens-trace-save {
  height: var(--lens-control); padding: 0 12px; border-radius: var(--lens-radius);
  background: var(--lens-primary); color: var(--lens-primary-ink); font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-save:disabled { opacity: 0.55; cursor: default; }
.dsh-lens-trace .dsh-lens-trace-cancel { margin-top: 0; }
@media (hover: hover) {
  .dsh-lens-trace .dsh-lens-trace-save:hover { background: var(--lens-primary-hover); }
  .dsh-lens-trace .dsh-lens-trace-correct:hover,
  .dsh-lens-trace .dsh-lens-trace-cancel:hover { background: var(--lens-hover); }
}
.dsh-lens-trace aside {
  width: 18.5rem; flex: none; min-height: 0; overflow: auto; padding: 0;
  border-radius: var(--dsw-radius-md, 12px);
  border: 0.5px solid var(--lens-line); background: var(--lens-fill);
}
.dsh-lens-trace .dsh-lens-trace-side-head {
  position: sticky; top: 0; z-index: 1;
  padding: 14px 14px 12px; background: var(--lens-fill);
  border-bottom: 0.5px solid var(--lens-line);
}
.dsh-lens-trace .dsh-lens-trace-side-kicker {
  margin: 0; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--lens-secondary);
}
.dsh-lens-trace aside h2 {
  margin: 2px 0 0; font-size: 15px; font-weight: 600; line-height: 20px; letter-spacing: -0.011em;
}
.dsh-lens-trace .dsh-lens-trace-side-body { padding: 0 14px 16px; }
.dsh-lens-trace .dsh-lens-trace-hint {
  margin: 14px 0 0; font-size: 13px; line-height: 20px; color: var(--lens-secondary);
}
.dsh-lens-trace aside ul { margin: 12px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.dsh-lens-trace aside li {
  padding: 6px 8px; border-radius: 6px; font-size: 13px; line-height: 18px; font-weight: 500;
}
.dsh-lens-trace .dsh-lens-trace-error {
  margin: 12px 0 0; color: var(--dsw-static-red-400, #dc2626); font-size: 13px; line-height: 20px;
}
.dsh-lens-trace .dsh-lens-trace-empty {
  min-height: 12rem; display: grid; place-items: center; padding: 24px; text-align: center;
  color: var(--lens-secondary); font-size: 13px; line-height: 20px;
}
.dsh-lens-trace .dsh-lens-trace-sketch { width: 100%; height: auto; display: block; margin-top: 12px; }
.dsh-lens-trace .dsh-lens-trace-sketch path {
  stroke: var(--lens-accent); stroke-width: 1.6; fill: none; stroke-linecap: round;
}
.dsh-lens-trace .dsh-lens-trace-sketch text {
  fill: var(--lens-secondary); font-size: 12px; font-family: inherit;
}
`;
function LensTraceIcon({ size = 16 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("circle", { cx: "3", cy: "3.5", r: "1.6", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("circle", { cx: "8", cy: "8", r: "1.6", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("circle", { cx: "13", cy: "12.5", r: "1.6", stroke: "currentColor", strokeWidth: "1.4" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("path", { d: "M4.2 4.6 6.6 6.8M9.4 9.2 11.8 11.4", stroke: "currentColor", strokeWidth: "1.4" })
  ] });
}
function LensTracePage() {
  const [payload, setPayload] = (0, import_react2.useState)();
  const [connected, setConnected] = (0, import_react2.useState)(false);
  const [error, setError] = (0, import_react2.useState)();
  const [editing, setEditing] = (0, import_react2.useState)();
  const [drafts, setDrafts] = (0, import_react2.useState)({});
  const shownRevision = (0, import_react2.useRef)(-1);
  const acceptNextSnapshot = (0, import_react2.useRef)(true);
  const editingRef = (0, import_react2.useRef)(void 0);
  const formKey = (0, import_react2.useRef)(void 0);
  const draftLinks = (0, import_react2.useRef)({});
  const linkDraft = (from, to) => {
    const add = (left, right) => {
      const list = draftLinks.current[left] ?? [];
      if (!list.includes(right)) draftLinks.current[left] = [...list, right];
    };
    add(from, to);
    add(to, from);
  };
  const forgetDraft = (ids) => {
    const drop = /* @__PURE__ */ new Set();
    const visit = (id) => {
      if (drop.has(id)) return;
      drop.add(id);
      for (const linked of draftLinks.current[id] ?? []) visit(linked);
    };
    for (const id of ids) visit(id);
    setDrafts((current) => {
      let changed = false;
      const next = { ...current };
      for (const id of drop) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : current;
    });
    for (const id of drop) delete draftLinks.current[id];
    return drop;
  };
  const closeIfOwned = (owned) => {
    if (!editingRef.current || !owned.has(editingRef.current)) return;
    editingRef.current = void 0;
    formKey.current = void 0;
    setEditing(void 0);
  };
  const adopt = (next, source) => {
    const fresh = source === "stream" && acceptNextSnapshot.current;
    if (source === "stream") acceptNextSnapshot.current = false;
    if (!fresh && shownRevision.current >= 0 && next.revision < shownRevision.current) return false;
    shownRevision.current = next.revision;
    setPayload(next);
    const currentId = editingRef.current;
    if (!currentId || next.records.some((record) => record.id === currentId)) return true;
    const settled = next.records.find((record) => record.supersedes?.includes(currentId));
    if (!settled) return true;
    setDrafts((current) => {
      const prior = current[currentId];
      return prior ? { ...current, [settled.id]: prior } : current;
    });
    linkDraft(currentId, settled.id);
    editingRef.current = settled.id;
    setEditing(settled.id);
    return true;
  };
  (0, import_react2.useEffect)(() => {
    if (typeof EventSource !== "function") {
      setError("This browser cannot open the live trace.");
      return void 0;
    }
    let source;
    try {
      source = new EventSource(LENS_TRACE_PATH);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return void 0;
    }
    const onSnapshot = (event) => {
      const data = event.data;
      let parsed;
      try {
        parsed = parseLensTracePayload(JSON.parse(String(data)));
      } catch {
        parsed = void 0;
      }
      if (!parsed) {
        setError("Trace response was not a Lens trace.");
        return;
      }
      adopt(parsed, "stream");
      setError(void 0);
    };
    source.addEventListener("snapshot", onSnapshot);
    source.onopen = () => {
      setConnected(true);
      acceptNextSnapshot.current = true;
    };
    source.onerror = () => {
      setConnected(false);
    };
    return () => {
      source.removeEventListener("snapshot", onSnapshot);
      source.close();
    };
  }, []);
  const sessions = new Set(payload?.records.map((record) => record.sessionId) ?? []);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "dsh-lens-trace", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("style", { children: PAGE_STYLE2 }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("header", { className: "dsh-lens-trace-toolbar", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h1", { children: "Lens trace" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { className: "dsh-lens-trace-live", "data-connected": connected ? "true" : "false", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("i", {}),
        connected ? "Live" : "Connecting to the agent session\u2026"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "dsh-lens-trace-summary", children: "Prompts, reasoning, and tool calls from this session. A correction can add or remove an edge on the Lens graph." }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-body", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "dsh-lens-trace-stage", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ol", { "aria-live": "polite", "aria-label": "Agent trace", children: (payload?.records.length ?? 0) === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("li", { className: "dsh-lens-trace-empty", children: "Waiting for this session. Prompts, reasoning, and tool calls show up here as the agent runs, including tokens that are still streaming." }) : payload?.records.map((record) => {
        const pinned = formKey.current;
        const key = pinned && (record.id === pinned || record.supersedes?.includes(pinned)) ? pinned : record.supersedes?.[0] ?? record.id;
        return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("li", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          TraceRow,
          {
            record,
            draft: drafts[record.id] ?? record.supersedes?.map((id) => drafts[id]).find((item) => item !== void 0),
            showSession: sessions.size > 1,
            editing: editing === record.id,
            onEdit: () => {
              formKey.current = record.supersedes?.[0] ?? record.id;
              editingRef.current = record.id;
              setEditing(record.id);
            },
            onCancel: () => {
              closeIfOwned(forgetDraft([record.id, ...record.supersedes ?? []]));
            },
            onDraft: (draft) => {
              setDrafts((current) => ({ ...current, [record.id]: draft }));
            },
            onSaved: (next) => {
              const owned = [record.id, ...record.supersedes ?? []];
              adopt(next, "save");
              closeIfOwned(forgetDraft(owned));
              setError(void 0);
              window.dispatchEvent(new CustomEvent(LENS_GRAPH_REFRESH_EVENT));
            },
            onError: setError
          }
        ) }, key);
      }) }) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("aside", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-side-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "dsh-lens-trace-side-kicker", children: "Lens" }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { children: "Graph overlay" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-side-body", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(OverlaySketch, { facts: payload?.overlay ?? [] }),
          error ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "dsh-lens-trace-error", children: error }) : null
        ] })
      ] })
    ] })
  ] });
}
function TraceRow({
  record,
  draft,
  showSession,
  editing,
  onEdit,
  onCancel,
  onDraft,
  onSaved,
  onError
}) {
  const shown = record.correctedText ?? record.text;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("article", { "data-lens-kind": record.kind, "data-status": record.status, style: { ["--row-accent"]: KIND_ACCENT2[record.kind] }, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("header", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "dsh-lens-trace-kind", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("i", {}),
        KIND_LABEL2[record.kind]
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { children: record.title }),
      record.status === "live" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "dsh-lens-trace-chip", children: "streaming" }) : null,
      record.correctedText !== void 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "dsh-lens-trace-chip", children: "corrected" }) : null
    ] }),
    showSession ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "dsh-lens-trace-session", children: record.sessionId }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: shown }),
    record.correctedText !== void 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { className: "dsh-lens-trace-original", children: [
      "Original: ",
      record.text
    ] }) : null,
    editing ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      CorrectionForm,
      {
        record,
        draft,
        onDraft,
        onCancel,
        onSaved,
        onError
      }
    ) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", className: "dsh-lens-trace-correct", onClick: onEdit, children: "Correct" })
  ] });
}
function CorrectionForm({
  record,
  draft,
  onDraft,
  onCancel,
  onSaved,
  onError
}) {
  const [text, setText] = (0, import_react2.useState)(draft?.text ?? record.correctedText ?? record.text);
  const [graphOp, setGraphOp] = (0, import_react2.useState)(draft?.graphOp ?? "unchanged");
  const [relation, setRelation] = (0, import_react2.useState)(draft?.relation ?? "calls");
  const [from, setFrom] = (0, import_react2.useState)(draft?.from ?? "");
  const [to, setTo] = (0, import_react2.useState)(draft?.to ?? "");
  const [saving, setSaving] = (0, import_react2.useState)(false);
  const onDraftRef = (0, import_react2.useRef)(onDraft);
  onDraftRef.current = onDraft;
  const onSavedRef = (0, import_react2.useRef)(onSaved);
  onSavedRef.current = onSaved;
  (0, import_react2.useEffect)(() => {
    onDraftRef.current({ text, graphOp, relation, from, to });
  }, [text, graphOp, relation, from, to]);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
    "form",
    {
      onSubmit: (event) => {
        event.preventDefault();
        const body = { recordId: record.id, text };
        if (graphOp !== "unchanged") body.graph = { op: graphOp, relation, from, to };
        setSaving(true);
        fetch(LENS_TRACE_CORRECTION_PATH, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(body)
        }).then(async (response) => {
          const payload = await response.json().catch(() => void 0);
          if (!response.ok) {
            const message = typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string" ? payload.error : `Correction failed (${response.status}).`;
            throw new Error(message);
          }
          const parsed = parseLensTracePayload(payload);
          if (!parsed) throw new Error("Correction response was not a Lens trace.");
          onSavedRef.current(parsed);
        }).catch((cause) => {
          onError(cause instanceof Error ? cause.message : String(cause));
        }).finally(() => {
          setSaving(false);
        });
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
          "Corrected record",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("textarea", { "aria-label": "Corrected record", value: text, onChange: (event) => {
            setText(event.target.value);
          } })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-fields", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            "Graph",
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { "aria-label": "Graph change", value: graphOp, onChange: (event) => {
              setGraphOp(event.target.value);
            }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "unchanged", children: "Leave the graph unchanged" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "add", children: "Add an edge" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "remove", children: "Remove an edge" })
            ] })
          ] }),
          graphOp !== "unchanged" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            "Relation",
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { "aria-label": "Edge relation", value: relation, onChange: (event) => {
              setRelation(event.target.value);
            }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "calls", children: "calls" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "imports", children: "imports" })
            ] })
          ] }) : null
        ] }),
        graphOp !== "unchanged" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { "aria-label": "From symbol or file", placeholder: "From", value: from, onChange: (event) => {
            setFrom(event.target.value);
          } }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { "aria-label": "To symbol or file", placeholder: "To", value: to, onChange: (event) => {
            setTo(event.target.value);
          } })
        ] }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "dsh-lens-trace-actions", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "submit", className: "dsh-lens-trace-save", disabled: saving, children: "Save correction" }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", className: "dsh-lens-trace-cancel", onClick: onCancel, children: "Cancel" })
        ] })
      ]
    }
  );
}
function OverlaySketch({ facts }) {
  const added = facts.filter((fact) => fact.op === "add");
  const layout = (0, import_react2.useMemo)(() => {
    const ids = [...new Set(added.flatMap((fact) => [fact.from, fact.to]))];
    return layoutGraph(ids, added);
  }, [facts]);
  const placed = new Map(layout.nodes.map((node) => [node.id, node]));
  if (facts.length === 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "dsh-lens-trace-hint", children: "A correction is stored with the session trace. Fill From and To to add or remove a call or import edge. Open Lens to see that edge on the code graph. Call edges show under Calls, import edges under Dependencies." });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { children: facts.map((fact) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { children: [
      fact.op === "add" ? "Added" : "Removed",
      " ",
      fact.relation,
      ": ",
      fact.from,
      " \u2192 ",
      fact.to
    ] }, `${fact.op}:${fact.relation}:${fact.from}:${fact.to}`)) }),
    added.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("svg", { className: "dsh-lens-trace-sketch", viewBox: `0 0 ${Math.max(layout.width, 1)} ${Math.max(layout.height, 1)}`, role: "img", "aria-label": "Corrected graph edges", children: [
      added.map((fact) => {
        const from = placed.get(fact.from);
        const to = placed.get(fact.to);
        if (!from || !to) return null;
        return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "path",
          {
            d: `M ${from.x + 28} ${from.y + 16} L ${to.x} ${to.y + 16}`
          },
          `${fact.from}:${fact.to}:${fact.relation}`
        );
      }),
      layout.nodes.map((node) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("text", { x: node.x, y: node.y + 20, children: node.id }, node.id))
    ] }) : null
  ] });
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
  ctx.slots.inject("sidebar.panellist", () => {
    ctx.slots.register({
      name: "sidebar.panellist",
      id: LENS_TRACE_PANEL_ID,
      order: 31,
      label: "Trace"
    }, LensTraceIcon);
  });
  ctx.slots.inject("main", () => {
    ctx.slots.register({
      name: "main",
      key: LENS_PANEL_ID
    }, LensGraphPage);
  });
  ctx.slots.inject("main", () => {
    ctx.slots.register({
      name: "main",
      key: LENS_TRACE_PANEL_ID
    }, LensTracePage);
  });
}
return module.exports; } });
