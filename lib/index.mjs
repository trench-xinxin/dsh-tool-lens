import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import Schema from "@deepseek-ai/schemastery";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, watch, writeFileSync } from "node:fs";
import ts from "typescript";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
//#region src/core/cache.ts
/**
* High-performance incremental cache manager based on mtime and content hashing.
* Supports in-memory caching and JSON disk snapshots (.dsh/lens-cache.json).
* @module @trench-xinxin/dsh-tool-lens/core/cache
*/
const CACHE_VERSION = "1.0.0";
var IncrementalCacheStore = class {
	cache = /* @__PURE__ */ new Map();
	/** Get cached index for a relative file path. */
	get(relPath) {
		return this.cache.get(relPath);
	}
	/** Set or update cached index for a file. */
	set(relPath, fileCache) {
		this.cache.set(relPath, fileCache);
	}
	/** Check if a file is in cache. */
	has(relPath) {
		return this.cache.has(relPath);
	}
	/** Delete a file from cache. */
	delete(relPath) {
		return this.cache.delete(relPath);
	}
	/** Clear all cached file data. */
	clear() {
		this.cache.clear();
	}
	/** Total number of cached files. */
	get size() {
		return this.cache.size;
	}
	/** List of all relative file paths currently cached. */
	getAllFiles() {
		return Array.from(this.cache.keys());
	}
	/**
	* Fast SHA-256 content hashing.
	*/
	computeHash(content) {
		return createHash("sha256").update(content).digest("hex");
	}
	/**
	* Determines if a file has changed by inspecting mtime and fallback content hash.
	* @param relPath - Relative path from rootDir
	* @param rootDir - Workspace root directory
	*/
	checkFileStatus(relPath, rootDir) {
		const absPath = join(rootDir, relPath);
		if (!existsSync(absPath)) return {
			status: this.cache.has(relPath) ? "deleted" : "unchanged",
			mtimeMs: 0
		};
		try {
			const stats = statSync(absPath);
			if (!stats.isFile()) return {
				status: "deleted",
				mtimeMs: 0
			};
			const currentMtime = stats.mtimeMs;
			const cached = this.cache.get(relPath);
			if (!cached) {
				const content = readFileSync(absPath, "utf8");
				return {
					status: "added",
					mtimeMs: currentMtime,
					hash: this.computeHash(content),
					content
				};
			}
			if (cached.mtimeMs === currentMtime) return {
				status: "unchanged",
				mtimeMs: currentMtime,
				hash: cached.hash
			};
			const content = readFileSync(absPath, "utf8");
			const hash = this.computeHash(content);
			if (cached.hash === hash) {
				cached.mtimeMs = currentMtime;
				return {
					status: "unchanged",
					mtimeMs: currentMtime,
					hash
				};
			}
			return {
				status: "modified",
				mtimeMs: currentMtime,
				hash,
				content
			};
		} catch {
			return {
				status: "deleted",
				mtimeMs: 0
			};
		}
	}
	/**
	* Serializes current cache to disk JSON snapshot.
	* @param snapshotPath - File path (e.g. `<workspace>/.dsh/lens-cache.json`)
	* @param rootDir - Workspace root directory
	*/
	saveToFile(snapshotPath, rootDir) {
		try {
			const parentDir = dirname(snapshotPath);
			if (!existsSync(parentDir)) mkdirSync(parentDir, { recursive: true });
			const filesObj = {};
			for (const [key, value] of this.cache.entries()) filesObj[key] = value;
			writeFileSync(snapshotPath, JSON.stringify({
				version: CACHE_VERSION,
				timestamp: Date.now(),
				rootDir,
				files: filesObj
			}), "utf8");
			return true;
		} catch {
			return false;
		}
	}
	/**
	* Loads cache snapshot from disk JSON file.
	* @param snapshotPath - File path to load
	*/
	loadFromFile(snapshotPath) {
		if (!existsSync(snapshotPath)) return false;
		try {
			const content = readFileSync(snapshotPath, "utf8");
			const snapshot = JSON.parse(content);
			if (snapshot.version !== CACHE_VERSION || !snapshot.files) return false;
			this.cache.clear();
			for (const [key, val] of Object.entries(snapshot.files)) this.cache.set(key, val);
			return true;
		} catch {
			return false;
		}
	}
};
//#endregion
//#region src/core/graph.ts
/**
* An in-memory directed graph with bidirectional adjacency indexes
* supporting fast depth-bounded exploration, cycle detection, and architecture metrics.
*/
var GraphStore = class {
	nodes = /* @__PURE__ */ new Map();
	outbound = /* @__PURE__ */ new Map();
	inbound = /* @__PURE__ */ new Map();
	/** Add or update a node in the graph. */
	addNode(node) {
		this.nodes.set(node.id, node);
		if (!this.outbound.has(node.id)) this.outbound.set(node.id, /* @__PURE__ */ new Set());
		if (!this.inbound.has(node.id)) this.inbound.set(node.id, /* @__PURE__ */ new Set());
	}
	/** Add a directed edge from source to target. */
	addEdge(edge) {
		if (!this.outbound.has(edge.from)) this.outbound.set(edge.from, /* @__PURE__ */ new Set());
		if (!this.inbound.has(edge.to)) this.inbound.set(edge.to, /* @__PURE__ */ new Set());
		this.outbound.get(edge.from).add(edge);
		this.inbound.get(edge.to).add(edge);
	}
	/** Batch add nodes and edges to graph. */
	bulkAdd(nodes, edges) {
		for (const node of nodes) this.addNode(node);
		for (const edge of edges) this.addEdge(edge);
	}
	/**
	* Safely removes all nodes and edges belonging to a file path.
	* Cleans up both outbound and inbound edges from connecting external nodes.
	*/
	removeFile(filePath) {
		const targetNodeIds = /* @__PURE__ */ new Set();
		for (const node of this.nodes.values()) if (node.filePath === filePath || node.id === filePath) targetNodeIds.add(node.id);
		if (targetNodeIds.size === 0) return;
		for (const id of targetNodeIds) {
			const outEdges = this.outbound.get(id);
			if (outEdges) {
				for (const edge of outEdges) {
					const targetInbound = this.inbound.get(edge.to);
					if (targetInbound) targetInbound.delete(edge);
				}
				this.outbound.delete(id);
			}
			const inEdges = this.inbound.get(id);
			if (inEdges) {
				for (const edge of inEdges) {
					const sourceOutbound = this.outbound.get(edge.from);
					if (sourceOutbound) sourceOutbound.delete(edge);
				}
				this.inbound.delete(id);
			}
			this.nodes.delete(id);
		}
	}
	/** Retrieve a node by its unique ID. */
	getNode(id) {
		return this.nodes.get(id);
	}
	/** Retrieve all nodes. */
	getAllNodes() {
		return Array.from(this.nodes.values());
	}
	/** Retrieve all edges. */
	getAllEdges() {
		const allEdges = [];
		for (const edgeSet of this.outbound.values()) for (const edge of edgeSet) allEdges.push(edge);
		return allEdges;
	}
	/** Get outbound edges for a node. */
	getOutboundEdges(nodeId) {
		const edges = this.outbound.get(nodeId);
		return edges ? Array.from(edges) : [];
	}
	/** Get inbound edges for a node. */
	getInboundEdges(nodeId) {
		const edges = this.inbound.get(nodeId);
		return edges ? Array.from(edges) : [];
	}
	/** Find all nodes whose name, filePath, or ID match the query string. */
	findNodes(query) {
		const raw = query.trim();
		if (!raw) return [];
		const cleanQuery = raw.replace(/^[./\\]+/, "").replace(/\\/g, "/");
		const normalized = cleanQuery.toLowerCase();
		const rawNorm = raw.toLowerCase();
		const exactMatches = [];
		const fileSuffixMatches = [];
		const symbolSuffixMatches = [];
		const pathFallbackMatches = [];
		const fuzzyInclusionMatches = [];
		for (const node of this.nodes.values()) {
			const nodeId = node.id.toLowerCase();
			const nodeName = node.name.toLowerCase();
			const nodePath = node.filePath.toLowerCase().replace(/\\/g, "/");
			if (nodeId === normalized || nodeName === normalized || nodePath === normalized || nodeId === rawNorm || nodePath === rawNorm) {
				exactMatches.push(node);
				continue;
			}
			if (nodeName.endsWith(`.${normalized}`) || nodeName.endsWith(`#${normalized}`) || nodeId.endsWith(`#${normalized}`)) {
				symbolSuffixMatches.push(node);
				continue;
			}
			if ((node.kind === "file" || node.kind === "component") && (nodePath.endsWith(`/${normalized}`) || nodePath === normalized || nodePath.endsWith(`/${cleanQuery.toLowerCase()}`))) {
				fileSuffixMatches.push(node);
				continue;
			}
			if (nodePath.endsWith(`/${normalized}`) || nodePath === normalized) {
				pathFallbackMatches.push(node);
				continue;
			}
			if (nodeName.includes(normalized) || nodePath.includes(normalized)) fuzzyInclusionMatches.push(node);
		}
		if (exactMatches.length > 0) return exactMatches;
		if (fileSuffixMatches.length > 0) return fileSuffixMatches;
		if (symbolSuffixMatches.length > 0) return symbolSuffixMatches;
		if (pathFallbackMatches.length > 0) return pathFallbackMatches;
		return fuzzyInclusionMatches;
	}
	/**
	* Breadth-first traversal up to maxDepth starting from the specified root IDs.
	* @param rootIds - The starting node IDs.
	* @param direction - 'inbound' (upstream callers/importers), 'outbound' (downstream callees/dependencies), or 'both'.
	* @param maxDepth - Maximum edge traversal depth.
	*/
	traverse(rootIds, direction = "both", maxDepth = 2) {
		const visitedNodes = /* @__PURE__ */ new Set();
		const collectedEdges = /* @__PURE__ */ new Set();
		let currentLevel = /* @__PURE__ */ new Set();
		for (const id of rootIds) if (this.nodes.has(id)) {
			visitedNodes.add(id);
			currentLevel.add(id);
		}
		for (let depth = 0; depth < maxDepth && currentLevel.size > 0; depth++) {
			const nextLevel = /* @__PURE__ */ new Set();
			for (const nodeId of currentLevel) {
				if (direction === "outbound" || direction === "both") {
					const outEdges = this.outbound.get(nodeId);
					if (outEdges) for (const edge of outEdges) {
						collectedEdges.add(edge);
						if (!visitedNodes.has(edge.to)) {
							visitedNodes.add(edge.to);
							nextLevel.add(edge.to);
						}
					}
				}
				if (direction === "inbound" || direction === "both") {
					const inEdges = this.inbound.get(nodeId);
					if (inEdges) for (const edge of inEdges) {
						collectedEdges.add(edge);
						if (!visitedNodes.has(edge.from)) {
							visitedNodes.add(edge.from);
							nextLevel.add(edge.from);
						}
					}
				}
			}
			currentLevel = nextLevel;
		}
		const resultNodes = [];
		for (const id of visitedNodes) {
			const node = this.nodes.get(id);
			if (node) resultNodes.push(node);
		}
		return {
			nodes: resultNodes,
			edges: Array.from(collectedEdges)
		};
	}
	/**
	* Detects all circular dependency cycles (e.g., file imports A -> B -> C -> A).
	* Uses DFS cycle detection with canonical cycle normalization to avoid duplicates.
	*/
	findCircularDependencies(options) {
		const relationFilter = options?.edgeRelation ?? "imports";
		const scopePrefix = options?.scopePrefix;
		const adj = /* @__PURE__ */ new Map();
		const nodeIds = /* @__PURE__ */ new Set();
		for (const node of this.nodes.values()) {
			if (node.kind !== "file") continue;
			if (scopePrefix && !node.filePath.startsWith(scopePrefix)) continue;
			nodeIds.add(node.id);
			adj.set(node.id, /* @__PURE__ */ new Set());
		}
		for (const [fromId, edges] of this.outbound.entries()) {
			if (!nodeIds.has(fromId)) continue;
			for (const edge of edges) if (edge.relation === relationFilter && nodeIds.has(edge.to) && edge.to !== fromId) adj.get(fromId).add(edge.to);
		}
		const cycles = [];
		const visited = /* @__PURE__ */ new Set();
		const recursionStack = [];
		const recursionSet = /* @__PURE__ */ new Set();
		const discoveredCyclesSignatures = /* @__PURE__ */ new Set();
		const dfs = (current) => {
			visited.add(current);
			recursionStack.push(current);
			recursionSet.add(current);
			const neighbors = adj.get(current);
			if (neighbors) {
				for (const neighbor of neighbors) if (!visited.has(neighbor)) dfs(neighbor);
				else if (recursionSet.has(neighbor)) {
					const cycleStartIndex = recursionStack.indexOf(neighbor);
					if (cycleStartIndex !== -1) {
						const cyclePath = recursionStack.slice(cycleStartIndex);
						cyclePath.push(neighbor);
						const rawCycle = cyclePath.slice(0, -1);
						let minIndex = 0;
						for (let i = 1; i < rawCycle.length; i++) if (rawCycle[i] < rawCycle[minIndex]) minIndex = i;
						const normalized = [...rawCycle.slice(minIndex), ...rawCycle.slice(0, minIndex)];
						const signature = normalized.join(" -> ");
						if (!discoveredCyclesSignatures.has(signature)) {
							discoveredCyclesSignatures.add(signature);
							cycles.push({
								cycle: [...normalized, normalized[0]],
								length: normalized.length
							});
						}
					}
				}
			}
			recursionSet.delete(current);
			recursionStack.pop();
		};
		for (const id of nodeIds) if (!visited.has(id)) dfs(id);
		return cycles.sort((a, b) => a.length - b.length);
	}
	/**
	* Computes architecture coupling metrics (Ca, Ce, Instability) and Top Hubs.
	*/
	calculateMetrics() {
		const fileNodes = Array.from(this.nodes.values()).filter((n) => n.kind === "file" || n.kind === "component");
		const fileMap = /* @__PURE__ */ new Map();
		for (const f of fileNodes) fileMap.set(f.id, f);
		const moduleMetrics = [];
		let totalInstability = 0;
		for (const file of fileNodes) {
			const inEdges = this.inbound.get(file.id) ?? /* @__PURE__ */ new Set();
			const caSet = /* @__PURE__ */ new Set();
			for (const e of inEdges) if (e.relation === "imports" && e.from !== file.id && fileMap.has(e.from)) caSet.add(e.from);
			const ca = caSet.size;
			const outEdges = this.outbound.get(file.id) ?? /* @__PURE__ */ new Set();
			const ceSet = /* @__PURE__ */ new Set();
			for (const e of outEdges) if (e.relation === "imports" && e.to !== file.id && fileMap.has(e.to)) ceSet.add(e.to);
			const ce = ceSet.size;
			const totalCoupling = ca + ce;
			const instability = totalCoupling === 0 ? 0 : Number((ce / totalCoupling).toFixed(3));
			totalInstability += instability;
			moduleMetrics.push({
				filePath: file.filePath,
				afferentCoupling: ca,
				efferentCoupling: ce,
				instability
			});
		}
		moduleMetrics.sort((a, b) => b.afferentCoupling - a.afferentCoupling || b.efferentCoupling - a.efferentCoupling);
		const hubs = [];
		for (const node of this.nodes.values()) {
			const inCount = this.inbound.get(node.id)?.size ?? 0;
			const outCount = this.outbound.get(node.id)?.size ?? 0;
			const degree = inCount + outCount;
			if (degree > 0) hubs.push({
				id: node.id,
				name: node.name,
				kind: node.kind,
				filePath: node.filePath,
				degree,
				inboundDegree: inCount,
				outboundDegree: outCount
			});
		}
		hubs.sort((a, b) => b.degree - a.degree);
		const topHubs = hubs.slice(0, 10);
		const averageInstability = fileNodes.length > 0 ? Number((totalInstability / fileNodes.length).toFixed(3)) : 0;
		return {
			totalFiles: fileNodes.length,
			totalSymbols: this.nodes.size - fileNodes.length,
			totalEdges: this.getAllEdges().length,
			modules: moduleMetrics,
			topHubs,
			averageInstability
		};
	}
	/**
	* Analyzes refactoring blast-radius impact for a specific node with 3 tiers.
	*/
	analyzeImpactTiers(targetId) {
		const targetNode = this.nodes.get(targetId);
		if (!targetNode) return void 0;
		const directBreaking = /* @__PURE__ */ new Set();
		const internalCascading = /* @__PURE__ */ new Set();
		const transitiveImporters = /* @__PURE__ */ new Set();
		const inEdges = this.inbound.get(targetId) ?? /* @__PURE__ */ new Set();
		for (const edge of inEdges) {
			if (edge.relation === "contains") continue;
			const callerNode = this.nodes.get(edge.from);
			if (!callerNode) continue;
			if (callerNode.filePath === targetNode.filePath) internalCascading.add(callerNode);
			else directBreaking.add(callerNode);
		}
		const fullTraversal = this.traverse([targetId], "inbound", 3);
		for (const node of fullTraversal.nodes) {
			if (node.id === targetId) continue;
			if (!directBreaking.has(node) && !internalCascading.has(node)) transitiveImporters.add(node);
		}
		return {
			targetNode,
			directBreaking: Array.from(directBreaking),
			internalCascading: Array.from(internalCascading),
			transitiveImporters: Array.from(transitiveImporters)
		};
	}
	/** Total number of nodes in the graph. */
	get size() {
		return this.nodes.size;
	}
	/** Clear all graph data. */
	clear() {
		this.nodes.clear();
		this.outbound.clear();
		this.inbound.clear();
	}
};
//#endregion
//#region src/parsers/config-parser.ts
/**
* tsconfig.json, pyproject.toml, go.mod, and Cargo.toml path mapping & module resolver.
* @module @trench-xinxin/dsh-tool-lens/parsers/config-parser
*/
const SUPPORTED_EXTENSIONS = [
	".ts",
	".tsx",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".vue",
	".svelte",
	".py",
	".go",
	".rs",
	".java"
];
var ConfigParser = class {
	rootDir;
	baseUrl;
	pathRules = [];
	goModuleName;
	rustCrateName;
	constructor(rootDir) {
		this.rootDir = rootDir;
		this.baseUrl = rootDir;
		this.loadTsConfig();
		this.loadGoMod();
		this.loadCargoToml();
	}
	loadTsConfig() {
		const tsconfigPath = join(this.rootDir, "tsconfig.json");
		const jsconfigPath = join(this.rootDir, "jsconfig.json");
		const configPath = existsSync(tsconfigPath) ? tsconfigPath : existsSync(jsconfigPath) ? jsconfigPath : null;
		if (!configPath) return;
		try {
			const sanitized = readFileSync(configPath, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
			const opts = JSON.parse(sanitized).compilerOptions;
			if (!opts) return;
			const base = opts.baseUrl ? resolve(this.rootDir, opts.baseUrl) : this.rootDir;
			if (opts.paths && typeof opts.paths === "object") for (const [key, rawTargets] of Object.entries(opts.paths)) {
				const targets = Array.isArray(rawTargets) ? rawTargets.map((t) => resolve(base, t)) : [resolve(base, String(rawTargets))];
				if (key.includes("*")) {
					const prefix = key.slice(0, key.indexOf("*"));
					const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
					const pattern = new RegExp(`^${escaped}(.*)$`);
					this.pathRules.push({
						pattern,
						prefix,
						targets
					});
				} else {
					const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
					const pattern = new RegExp(`^${escaped}$`);
					this.pathRules.push({
						pattern,
						prefix: key,
						targets
					});
				}
			}
		} catch {}
	}
	loadGoMod() {
		const goModPath = join(this.rootDir, "go.mod");
		if (existsSync(goModPath)) try {
			const match = readFileSync(goModPath, "utf8").match(/^module\s+([^\s\r\n]+)/m);
			if (match) this.goModuleName = match[1];
		} catch {}
	}
	loadCargoToml() {
		const cargoPath = join(this.rootDir, "Cargo.toml");
		if (existsSync(cargoPath)) try {
			const match = readFileSync(cargoPath, "utf8").match(/\[package\][\s\S]*?name\s*=\s*"([^"]+)"/);
			if (match) this.rustCrateName = match[1];
		} catch {}
	}
	getGoModuleName() {
		return this.goModuleName;
	}
	getRustCrateName() {
		return this.rustCrateName;
	}
	resolveAlias(specifier) {
		for (const rule of this.pathRules) {
			const match = specifier.match(rule.pattern);
			if (match) {
				const wildcard = match[1] ?? "";
				return rule.targets.map((target) => target.replace("*", wildcard));
			}
		}
		return [];
	}
};
/**
* Resolves a module specifier to a relative file path in the workspace.
* Supports TypeScript, Vue, Svelte, Python, Go, and Rust.
*/
function resolveModulePath(currentRelPath, moduleSpecifier, rootDir, configParser, knownFiles) {
	if (!moduleSpecifier) return null;
	const currentDir = dirname(join(rootDir, currentRelPath));
	if (currentRelPath.endsWith(".py")) {
		const pyResolved = resolvePythonModulePath(currentRelPath, moduleSpecifier, rootDir, knownFiles);
		if (pyResolved) return pyResolved;
	}
	if (currentRelPath.endsWith(".go")) {
		if (configParser?.getGoModuleName()) {
			const goMod = configParser.getGoModuleName();
			if (moduleSpecifier.startsWith(goMod)) {
				const subPath = moduleSpecifier.slice(goMod.length).replace(/^\/+/, "");
				const candidateDir = join(rootDir, subPath);
				if (existsSync(candidateDir)) return normalize(relative(rootDir, candidateDir));
				return normalize(subPath);
			}
		}
		if (knownFiles) {
			for (const known of knownFiles) if (known.includes(moduleSpecifier)) return known;
		}
	}
	if (currentRelPath.endsWith(".rs")) {
		const rustResolved = resolveRustModulePath(currentRelPath, moduleSpecifier, rootDir, knownFiles);
		if (rustResolved) return rustResolved;
	}
	if (currentRelPath.endsWith(".java")) {
		const javaResolved = resolveJavaModulePath(currentRelPath, moduleSpecifier, rootDir, knownFiles);
		if (javaResolved) return javaResolved;
	}
	if (moduleSpecifier.startsWith("./") || moduleSpecifier.startsWith("../")) {
		const rawTarget = resolve(currentDir, moduleSpecifier);
		const exact = probeFileVariants(rawTarget);
		if (exact) return normalize(relative(rootDir, exact));
		const candidateRel = normalize(relative(rootDir, rawTarget));
		if (knownFiles) {
			for (const known of knownFiles) if (known === candidateRel) return known;
			for (const ext of SUPPORTED_EXTENSIONS) {
				const withExt = `${candidateRel}${ext}`;
				for (const known of knownFiles) if (known === withExt) return known;
			}
		}
		for (const ext of SUPPORTED_EXTENSIONS) if (candidateRel.endsWith(ext)) return candidateRel;
	}
	if (configParser) {
		const candidatePaths = configParser.resolveAlias(moduleSpecifier);
		for (const cand of candidatePaths) {
			const exact = probeFileVariants(cand);
			if (exact) return normalize(relative(rootDir, exact));
			const candidateRel = normalize(relative(rootDir, cand));
			if (knownFiles) {
				for (const known of knownFiles) if (known === candidateRel) return known;
				for (const ext of SUPPORTED_EXTENSIONS) {
					const withExt = `${candidateRel}${ext}`;
					for (const known of knownFiles) if (known === withExt) return known;
				}
			}
		}
	}
	if (knownFiles) for (const ext of SUPPORTED_EXTENSIONS) {
		const candidate = `${moduleSpecifier}${ext}`;
		for (const known of knownFiles) if (known === candidate || known.endsWith(`/${candidate}`) || known.endsWith(`/${moduleSpecifier}`)) return known;
	}
	return null;
}
function resolvePythonModulePath(currentRelPath, specifier, rootDir, knownFiles) {
	const currentDir = dirname(join(rootDir, currentRelPath));
	if (specifier.startsWith(".")) {
		let dotCount = 0;
		while (specifier.charAt(dotCount) === ".") dotCount++;
		const remainder = specifier.slice(dotCount).replace(/\./g, "/");
		let targetBaseDir = currentDir;
		for (let i = 1; i < dotCount; i++) targetBaseDir = dirname(targetBaseDir);
		const candidatePath = remainder ? join(targetBaseDir, remainder) : targetBaseDir;
		const exact = probeFileVariants(candidatePath, [".py"]);
		if (exact) return normalize(relative(rootDir, exact));
		const candidateRel = normalize(relative(rootDir, candidatePath));
		if (knownFiles) {
			for (const known of knownFiles) if (known === candidateRel || known === `${candidateRel}.py`) return known;
		}
		return candidateRel.endsWith(".py") ? candidateRel : `${candidateRel}.py`;
	}
	const relFromRoot = specifier.replace(/\./g, "/");
	const exactRoot = probeFileVariants(join(rootDir, relFromRoot), [".py"]);
	if (exactRoot) return normalize(relative(rootDir, exactRoot));
	if (knownFiles) {
		for (const known of knownFiles) if (known === relFromRoot || known === `${relFromRoot}.py`) return known;
	}
	return `${relFromRoot}.py`;
}
function resolveJavaModulePath(currentRelPath, specifier, rootDir, knownFiles) {
	const relPath = specifier.replace(/\.\*$/, "").replace(/\./g, "/");
	const exactMaven = probeFileVariants(join(rootDir, "src/main/java", relPath), [".java"]);
	if (exactMaven) return normalize(relative(rootDir, exactMaven));
	const exactRoot = probeFileVariants(join(rootDir, relPath), [".java"]);
	if (exactRoot) return normalize(relative(rootDir, exactRoot));
	if (knownFiles) {
		const candidateJava = `${relPath}.java`;
		for (const known of knownFiles) if (known.endsWith(candidateJava) || known.endsWith(`/${candidateJava}`)) return known;
	}
	return `${relPath}.java`;
}
function resolveRustModulePath(currentRelPath, specifier, rootDir, knownFiles) {
	const relPathSegments = specifier.replace(/^crate::/, "").replace(/^self::/, "").split("::");
	for (let i = relPathSegments.length; i >= 1; i--) {
		const filePath = relPathSegments.slice(0, i).join("/");
		const exactSrc = probeFileVariants(join(rootDir, "src", filePath), [".rs"]);
		if (exactSrc) return normalize(relative(rootDir, exactSrc));
		const candidateRelSrc = normalize(`src/${filePath}.rs`);
		if (knownFiles) {
			for (const known of knownFiles) if (known === candidateRelSrc) return known;
		}
		const exactRoot = probeFileVariants(join(rootDir, filePath), [".rs"]);
		if (exactRoot) return normalize(relative(rootDir, exactRoot));
		const candidateRelRoot = normalize(`${filePath}.rs`);
		if (knownFiles) {
			for (const known of knownFiles) if (known === candidateRelRoot) return known;
		}
	}
	return null;
}
/**
* Checks for direct file existence, file with extensions, or index files in a folder.
*/
function probeFileVariants(basePath, customExtensions) {
	const extensions = customExtensions ?? SUPPORTED_EXTENSIONS;
	if (existsSync(basePath)) {
		const stat = statSync(basePath);
		if (stat.isFile()) return basePath;
		if (stat.isDirectory()) for (const ext of extensions) {
			const indexFile = join(basePath, `index${ext}`);
			if (existsSync(indexFile) && statSync(indexFile).isFile()) return indexFile;
			const pyInit = join(basePath, `__init__.py`);
			if (existsSync(pyInit) && statSync(pyInit).isFile()) return pyInit;
			const rustMod = join(basePath, `mod.rs`);
			if (existsSync(rustMod) && statSync(rustMod).isFile()) return rustMod;
		}
	}
	for (const ext of extensions) {
		const candidate = `${basePath}${ext}`;
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return null;
}
//#endregion
//#region src/parsers/driver.ts
/**
* Extensible Language Driver registry for multi-ecosystem AST analysis.
* Supports TypeScript, JavaScript, Vue, Svelte, Python, Go, Rust, and Java.
* @module @trench-xinxin/dsh-tool-lens/parsers/driver
*/
var TSLanguageDriver = class {
	name = "typescript";
	extensions = [
		".ts",
		".tsx",
		".js",
		".jsx",
		".mjs",
		".cjs"
	];
	canHandle(filePath) {
		const ext = extname(filePath).toLowerCase();
		return this.extensions.includes(ext);
	}
};
var SFCLanguageDriver = class {
	name = "sfc";
	extensions = [".vue", ".svelte"];
	canHandle(filePath) {
		const ext = extname(filePath).toLowerCase();
		return this.extensions.includes(ext);
	}
};
var PythonLanguageDriver = class {
	name = "python";
	extensions = [".py"];
	canHandle(filePath) {
		return filePath.toLowerCase().endsWith(".py");
	}
};
var GoLanguageDriver = class {
	name = "go";
	extensions = [".go"];
	canHandle(filePath) {
		return filePath.toLowerCase().endsWith(".go");
	}
};
var RustLanguageDriver = class {
	name = "rust";
	extensions = [".rs"];
	canHandle(filePath) {
		return filePath.toLowerCase().endsWith(".rs");
	}
};
var JavaLanguageDriver = class {
	name = "java";
	extensions = [".java"];
	canHandle(filePath) {
		return filePath.toLowerCase().endsWith(".java");
	}
};
var DriverRegistry = class {
	drivers = [];
	constructor() {
		this.register(new TSLanguageDriver());
		this.register(new SFCLanguageDriver());
		this.register(new PythonLanguageDriver());
		this.register(new GoLanguageDriver());
		this.register(new RustLanguageDriver());
		this.register(new JavaLanguageDriver());
	}
	register(driver) {
		this.drivers.push(driver);
	}
	getDriverForFile(filePath) {
		return this.drivers.find((d) => d.canHandle(filePath));
	}
	isSupported(filePath) {
		return this.getDriverForFile(filePath) !== void 0;
	}
};
//#endregion
//#region src/parsers/go-parser.ts
/**
* Parses Go source code into symbols, imports, heritages, and calls.
*/
function parseGoSource(content, _relPath) {
	const lines = content.split(/\r?\n/);
	const symbols = [];
	const imports = [];
	const heritages = [];
	const calls = [];
	let inImportBlock = false;
	let currentFunc = null;
	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i];
		const lineNum = i + 1;
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("//")) continue;
		if (trimmed.startsWith("import (")) {
			inImportBlock = true;
			continue;
		}
		if (inImportBlock) {
			if (trimmed.startsWith(")")) {
				inImportBlock = false;
				continue;
			}
			const itemMatch = trimmed.match(/^(?:([a-zA-Z0-9_]+)\s+)?"([^"]+)"/);
			if (itemMatch) {
				const alias = itemMatch[1];
				const pkgPath = itemMatch[2];
				const local = alias || pkgPath.split("/").pop();
				imports.push({
					specifier: pkgPath,
					importedName: "*",
					localName: local,
					isNamespace: true
				});
			}
			continue;
		}
		const singleImportMatch = trimmed.match(/^import\s+(?:([a-zA-Z0-9_]+)\s+)?"([^"]+)"/);
		if (singleImportMatch) {
			const alias = singleImportMatch[1];
			const pkgPath = singleImportMatch[2];
			const local = alias || pkgPath.split("/").pop();
			imports.push({
				specifier: pkgPath,
				importedName: "*",
				localName: local,
				isNamespace: true
			});
			continue;
		}
		const structMatch = trimmed.match(/^type\s+([a-zA-Z0-9_]+)\s+struct\b/);
		if (structMatch) {
			const structName = structMatch[1];
			symbols.push({
				name: structName,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const ifaceMatch = trimmed.match(/^type\s+([a-zA-Z0-9_]+)\s+interface\b/);
		if (ifaceMatch) {
			const ifaceName = ifaceMatch[1];
			symbols.push({
				name: ifaceName,
				kind: "interface",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const receiverMatch = trimmed.match(/^func\s+\(\s*(?:[a-zA-Z0-9_]+\s+)?\*?([a-zA-Z0-9_]+)\s*\)\s*([a-zA-Z0-9_]+)\s*\(/);
		if (receiverMatch) {
			const receiverType = receiverMatch[1];
			const fullName = `${receiverType}.${receiverMatch[2]}`;
			currentFunc = {
				name: fullName,
				startLine: lineNum
			};
			symbols.push({
				name: fullName,
				kind: "function",
				line: lineNum,
				endLine: lineNum,
				parentName: receiverType
			});
			continue;
		}
		const funcMatch = trimmed.match(/^func\s+([a-zA-Z0-9_]+)\s*\(/);
		if (funcMatch) {
			const funcName = funcMatch[1];
			currentFunc = {
				name: funcName,
				startLine: lineNum
			};
			symbols.push({
				name: funcName,
				kind: "function",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		if (currentFunc && rawLine.startsWith("}")) currentFunc = null;
		if (currentFunc) extractGoCalls(trimmed, (calleeName, calleeObject) => {
			calls.push({
				callerName: currentFunc.name,
				calleeName,
				calleeObject
			});
		});
	}
	return {
		symbols,
		imports,
		heritages,
		calls
	};
}
function extractGoCalls(line, onCall) {
	const callRegex = /\b([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\s*\(/g;
	let match;
	while ((match = callRegex.exec(line)) !== null) {
		const rawExpr = match[1];
		if ([
			"func",
			"if",
			"for",
			"switch",
			"select",
			"return",
			"make",
			"new",
			"len",
			"cap",
			"append",
			"panic",
			"recover"
		].includes(rawExpr)) continue;
		if (rawExpr.includes(".")) {
			const parts = rawExpr.split(".");
			onCall(parts.pop(), parts.join("."));
		} else onCall(rawExpr);
	}
}
//#endregion
//#region src/parsers/java-parser.ts
/**
* Parses Java source code into symbols, imports, heritages, and calls.
*/
function parseJavaSource(content, _relPath) {
	const lines = content.split(/\r?\n/);
	const symbols = [];
	const imports = [];
	const heritages = [];
	const calls = [];
	let currentClass = null;
	let currentMethod = null;
	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i];
		const lineNum = i + 1;
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) continue;
		const pkgMatch = trimmed.match(/^package\s+([a-zA-Z0-9_.]+)\s*;/);
		if (pkgMatch) {
			pkgMatch[1];
			continue;
		}
		const importMatch = trimmed.match(/^import\s+(?:static\s+)?([a-zA-Z0-9_.*]+)\s*;/);
		if (importMatch) {
			const fullPath = importMatch[1];
			const parts = fullPath.split(".");
			const importedName = parts.pop();
			const localName = importedName === "*" ? parts[parts.length - 1] || "util" : importedName;
			imports.push({
				specifier: fullPath,
				importedName,
				localName,
				isNamespace: importedName === "*"
			});
			continue;
		}
		const classMatch = trimmed.match(/^(?:public|protected|private|abstract|final|static|\s)*\bclass\s+([a-zA-Z0-9_]+)(?:<[^>]*>)?(?:\s+extends\s+([a-zA-Z0-9_]+(?:<[^>]*>)?))?(?:\s+implements\s+([a-zA-Z0-9_,\s<>]+))?/);
		if (classMatch) {
			const className = classMatch[1];
			const extendsClass = classMatch[2];
			const implementsIfaces = classMatch[3];
			currentClass = {
				name: className,
				startLine: lineNum
			};
			currentMethod = null;
			symbols.push({
				name: className,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			if (extendsClass) {
				const cleanExtends = extendsClass.replace(/<[^>]*>/g, "").trim();
				if (cleanExtends && cleanExtends !== "Object") heritages.push({
					sourceName: className,
					targetName: cleanExtends,
					relation: "extends"
				});
			}
			if (implementsIfaces) {
				const ifaceList = implementsIfaces.replace(/<[^>]*>/g, "").split(",").map((item) => item.trim()).filter(Boolean);
				for (const iface of ifaceList) heritages.push({
					sourceName: className,
					targetName: iface,
					relation: "implements"
				});
			}
			continue;
		}
		const ifaceMatch = trimmed.match(/^(?:public|protected|private|abstract|static|\s)*\binterface\s+([a-zA-Z0-9_]+)(?:<[^>]*>)?(?:\s+extends\s+([a-zA-Z0-9_,\s<>]+))?/);
		if (ifaceMatch) {
			const ifaceName = ifaceMatch[1];
			const extendsList = ifaceMatch[2];
			currentClass = {
				name: ifaceName,
				startLine: lineNum
			};
			currentMethod = null;
			symbols.push({
				name: ifaceName,
				kind: "interface",
				line: lineNum,
				endLine: lineNum
			});
			if (extendsList) {
				const superIfaces = extendsList.replace(/<[^>]*>/g, "").split(",").map((item) => item.trim()).filter(Boolean);
				for (const sup of superIfaces) heritages.push({
					sourceName: ifaceName,
					targetName: sup,
					relation: "extends"
				});
			}
			continue;
		}
		const enumMatch = trimmed.match(/^(?:public|protected|private|static|\s)*\benum\s+([a-zA-Z0-9_]+)/);
		if (enumMatch) {
			const enumName = enumMatch[1];
			currentClass = {
				name: enumName,
				startLine: lineNum
			};
			symbols.push({
				name: enumName,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const methodMatch = trimmed.match(/^(?:@\w+(?:\([^)]*\))?\s+)*(?:public|protected|private|static|final|abstract|synchronized|native|\s)*\s*([a-zA-Z0-9_<>[\]]+)\s+([a-zA-Z0-9_]+)\s*\([^)]*\)(?:\s+throws\s+[a-zA-Z0-9_,\s]+)?(?:\s*\{|\s*;)/);
		if (methodMatch && currentClass) {
			const returnTypeOrModifier = methodMatch[1];
			const methodName = methodMatch[2];
			if (![
				"if",
				"for",
				"while",
				"switch",
				"catch",
				"synchronized",
				"return",
				"new",
				"class",
				"interface",
				"enum"
			].includes(methodName) && ![
				"class",
				"interface",
				"enum"
			].includes(returnTypeOrModifier)) {
				const fullName = `${currentClass.name}.${methodName}`;
				currentMethod = {
					name: fullName,
					startLine: lineNum
				};
				symbols.push({
					name: fullName,
					kind: "function",
					line: lineNum,
					endLine: lineNum,
					parentName: currentClass.name
				});
				continue;
			}
		}
		if (currentMethod) extractJavaCalls(trimmed, currentClass?.name, (calleeName, calleeObject) => {
			calls.push({
				callerName: currentMethod.name,
				calleeName,
				calleeObject
			});
		});
	}
	return {
		symbols,
		imports,
		heritages,
		calls
	};
}
function extractJavaCalls(line, currentClassName, onCall) {
	const callRegex = /\b([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\s*\(/g;
	let match;
	while ((match = callRegex.exec(line)) !== null) {
		const rawExpr = match[1];
		if ([
			"if",
			"for",
			"while",
			"switch",
			"catch",
			"synchronized",
			"return",
			"super",
			"this"
		].includes(rawExpr)) continue;
		if (rawExpr.includes(".")) {
			const parts = rawExpr.split(".");
			const calleeName = parts.pop();
			const obj = parts.join(".");
			if (obj === "this" && currentClassName) onCall(calleeName, currentClassName);
			else onCall(calleeName, obj);
		} else onCall(rawExpr);
	}
}
//#endregion
//#region src/parsers/python-parser.ts
/**
* Parses Python source code into symbols, imports, heritages, and calls.
*/
function parsePythonSource(content, _relPath) {
	const lines = content.split(/\r?\n/);
	const symbols = [];
	const imports = [];
	const heritages = [];
	const calls = [];
	let currentClass = null;
	let currentFunc = null;
	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i];
		const lineNum = i + 1;
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const indent = rawLine.search(/\S/);
		if (currentFunc && indent <= currentFunc.indent && !rawLine.startsWith(" ") && !rawLine.startsWith("	")) currentFunc = null;
		if (currentClass && indent <= currentClass.indent && !rawLine.startsWith(" ") && !rawLine.startsWith("	")) currentClass = null;
		const importMatch = trimmed.match(/^import\s+([a-zA-Z0-9_.,\s]+)/);
		if (importMatch) {
			const parts = importMatch[1].split(",");
			for (const part of parts) {
				const asMatch = part.trim().match(/^([a-zA-Z0-9_.]+)(?:\s+as\s+([a-zA-Z0-9_]+))?$/);
				if (asMatch) {
					const mod = asMatch[1];
					const local = asMatch[2] || mod.split(".").pop();
					imports.push({
						specifier: mod,
						importedName: "*",
						localName: local,
						isNamespace: true
					});
				}
			}
			continue;
		}
		const fromMatch = trimmed.match(/^from\s+([a-zA-Z0-9_.]+)\s+import\s+([a-zA-Z0-9_*,\s]+)/);
		if (fromMatch) {
			const mod = fromMatch[1];
			const items = fromMatch[2].split(",");
			for (const item of items) {
				const asMatch = item.trim().match(/^([a-zA-Z0-9_*]+)(?:\s+as\s+([a-zA-Z0-9_]+))?$/);
				if (asMatch) {
					const imported = asMatch[1];
					const local = asMatch[2] || imported;
					imports.push({
						specifier: mod,
						importedName: imported,
						localName: local,
						isNamespace: imported === "*"
					});
				}
			}
			continue;
		}
		const classMatch = trimmed.match(/^class\s+([a-zA-Z0-9_]+)(?:\(([^)]*)\))?:/);
		if (classMatch) {
			const className = classMatch[1];
			const basesRaw = classMatch[2];
			currentClass = {
				name: className,
				indent,
				startLine: lineNum
			};
			currentFunc = null;
			symbols.push({
				name: className,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			if (basesRaw) {
				const bases = basesRaw.split(",").map((b) => b.trim()).filter(Boolean);
				for (const base of bases) if (base !== "object") heritages.push({
					sourceName: className,
					targetName: base,
					relation: "extends"
				});
			}
			continue;
		}
		const funcMatch = trimmed.match(/^(?:async\s+)?def\s+([a-zA-Z0-9_]+)\s*\(/);
		if (funcMatch) {
			const funcShortName = funcMatch[1];
			let fullName = funcShortName;
			if (currentClass && indent > currentClass.indent) fullName = `${currentClass.name}.${funcShortName}`;
			currentFunc = {
				name: fullName,
				indent,
				startLine: lineNum
			};
			symbols.push({
				name: fullName,
				kind: "function",
				line: lineNum,
				endLine: lineNum,
				parentName: currentClass ? currentClass.name : void 0
			});
			continue;
		}
		if (currentFunc) extractPythonCalls(trimmed, currentFunc.name, currentClass?.name, (calleeName, calleeObject) => {
			calls.push({
				callerName: currentFunc.name,
				calleeName,
				calleeObject
			});
		});
	}
	return {
		symbols,
		imports,
		heritages,
		calls
	};
}
function extractPythonCalls(line, _callerName, currentClassName, onCall) {
	const callRegex = /\b([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\s*\(/g;
	let match;
	while ((match = callRegex.exec(line)) !== null) {
		const rawExpr = match[1];
		if ([
			"def",
			"class",
			"if",
			"elif",
			"while",
			"for",
			"with",
			"return",
			"except"
		].includes(rawExpr)) continue;
		if (rawExpr.includes(".")) {
			const parts = rawExpr.split(".");
			const calleeName = parts.pop();
			const obj = parts.join(".");
			if (obj === "self" && currentClassName) onCall(calleeName, currentClassName);
			else onCall(calleeName, obj);
		} else onCall(rawExpr);
	}
}
//#endregion
//#region src/parsers/rust-parser.ts
/**
* Parses Rust source code into symbols, imports, heritages, and calls.
*/
function parseRustSource(content, _relPath) {
	const lines = content.split(/\r?\n/);
	const symbols = [];
	const imports = [];
	const heritages = [];
	const calls = [];
	let currentImplTarget = null;
	let currentFunc = null;
	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i];
		const lineNum = i + 1;
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("//")) continue;
		const useMatch = trimmed.match(/^use\s+([a-zA-Z0-9_:]+)(?:\s+as\s+([a-zA-Z0-9_]+))?;/);
		if (useMatch) {
			const fullPath = useMatch[1];
			const local = useMatch[2] || fullPath.split("::").pop();
			imports.push({
				specifier: fullPath,
				importedName: fullPath.split("::").pop(),
				localName: local
			});
			continue;
		}
		const modMatch = trimmed.match(/^mod\s+([a-zA-Z0-9_]+);/);
		if (modMatch) {
			const modName = modMatch[1];
			imports.push({
				specifier: modName,
				importedName: "*",
				localName: modName,
				isNamespace: true
			});
			continue;
		}
		const structMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?struct\s+([a-zA-Z0-9_]+)/);
		if (structMatch) {
			const structName = structMatch[1];
			symbols.push({
				name: structName,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const enumMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?enum\s+([a-zA-Z0-9_]+)/);
		if (enumMatch) {
			const enumName = enumMatch[1];
			symbols.push({
				name: enumName,
				kind: "class",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const traitMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?trait\s+([a-zA-Z0-9_]+)/);
		if (traitMatch) {
			const traitName = traitMatch[1];
			symbols.push({
				name: traitName,
				kind: "interface",
				line: lineNum,
				endLine: lineNum
			});
			continue;
		}
		const implTraitMatch = trimmed.match(/^impl(?:<[^>]*>)?\s+([a-zA-Z0-9_]+)\s+for\s+([a-zA-Z0-9_]+)/);
		if (implTraitMatch) {
			const traitName = implTraitMatch[1];
			const targetType = implTraitMatch[2];
			currentImplTarget = targetType;
			heritages.push({
				sourceName: targetType,
				targetName: traitName,
				relation: "implements"
			});
			continue;
		}
		const implDirectMatch = trimmed.match(/^impl(?:<[^>]*>)?\s+([a-zA-Z0-9_]+)/);
		if (implDirectMatch) {
			currentImplTarget = implDirectMatch[1];
			continue;
		}
		if (currentImplTarget && rawLine.startsWith("}") && !currentFunc) currentImplTarget = null;
		const fnMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(/);
		if (fnMatch) {
			const fnName = fnMatch[1];
			let fullName = fnName;
			if (currentImplTarget) fullName = `${currentImplTarget}.${fnName}`;
			currentFunc = {
				name: fullName,
				startLine: lineNum
			};
			symbols.push({
				name: fullName,
				kind: "function",
				line: lineNum,
				endLine: lineNum,
				parentName: currentImplTarget || void 0
			});
			continue;
		}
		if (currentFunc && rawLine.startsWith("}")) currentFunc = null;
		if (currentFunc) extractRustCalls(trimmed, (calleeName, calleeObject) => {
			calls.push({
				callerName: currentFunc.name,
				calleeName,
				calleeObject
			});
		});
	}
	return {
		symbols,
		imports,
		heritages,
		calls
	};
}
function extractRustCalls(line, onCall) {
	const callRegex = /\b([a-zA-Z0-9_]+(?:::[a-zA-Z0-9_]+|\.[a-zA-Z0-9_]+)*)\s*\(/g;
	let match;
	while ((match = callRegex.exec(line)) !== null) {
		const rawExpr = match[1];
		if ([
			"fn",
			"if",
			"match",
			"while",
			"for",
			"loop",
			"return",
			"println",
			"format",
			"vec",
			"panic"
		].includes(rawExpr)) continue;
		if (rawExpr.includes("::")) {
			const parts = rawExpr.split("::");
			onCall(parts.pop(), parts.join("::"));
		} else if (rawExpr.includes(".")) {
			const parts = rawExpr.split(".");
			onCall(parts.pop(), parts.join("."));
		} else onCall(rawExpr);
	}
}
//#endregion
//#region src/parsers/sfc-parser.ts
/**
* Lightweight SFC (Single File Component) extractor for Vue 3 and Svelte.
* Extracts `<script setup>` / `<script>` blocks and template component references without heavy external compilers.
* @module @trench-xinxin/dsh-tool-lens/parsers/sfc-parser
*/
const NATIVE_HTML_TAGS = /* @__PURE__ */ new Set([
	"html",
	"head",
	"body",
	"title",
	"meta",
	"link",
	"style",
	"script",
	"noscript",
	"div",
	"span",
	"p",
	"a",
	"b",
	"i",
	"u",
	"s",
	"strong",
	"em",
	"small",
	"mark",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"header",
	"footer",
	"nav",
	"main",
	"section",
	"article",
	"aside",
	"ul",
	"ol",
	"li",
	"dl",
	"dt",
	"dd",
	"table",
	"thead",
	"tbody",
	"tfoot",
	"tr",
	"th",
	"td",
	"caption",
	"form",
	"input",
	"textarea",
	"button",
	"select",
	"optgroup",
	"option",
	"label",
	"fieldset",
	"legend",
	"img",
	"audio",
	"video",
	"canvas",
	"svg",
	"path",
	"g",
	"circle",
	"rect",
	"line",
	"polyline",
	"polygon",
	"iframe",
	"embed",
	"object",
	"param",
	"picture",
	"source",
	"track",
	"slot",
	"template",
	"component",
	"transition",
	"transition-group",
	"keep-alive",
	"teleport",
	"suspense"
]);
/**
* Converts a kebab-case tag name to PascalCase.
* e.g., "my-button" -> "MyButton"
*/
function kebabToPascal(str) {
	return str.split("-").filter(Boolean).map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1)).join("");
}
/**
* Parses a Vue SFC (.vue) or Svelte component (.svelte) content.
*/
function extractSFCBlocks(content, filePath) {
	const isVue = filePath.endsWith(".vue");
	const isSvelte = filePath.endsWith(".svelte");
	const scriptBlocks = [];
	let detectedLang = "ts";
	const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
	let scriptMatch;
	while ((scriptMatch = scriptRegex.exec(content)) !== null) {
		const attrs = scriptMatch[1] || "";
		const body = scriptMatch[2] || "";
		if (attrs.includes("lang=\"js\"") || attrs.includes("lang='js'")) detectedLang = "js";
		else detectedLang = "ts";
		scriptBlocks.push(body);
	}
	const templateComponents = /* @__PURE__ */ new Set();
	if (isVue) {
		const templateRegex = /<template\b[^>]*>([\s\S]*?)<\/template>/gi;
		let templateMatch;
		while ((templateMatch = templateRegex.exec(content)) !== null) extractTagsFromTemplate(templateMatch[1] || "", templateComponents);
	} else if (isSvelte) extractTagsFromTemplate(content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ""), templateComponents);
	const combinedScript = scriptBlocks.join("\n\n");
	const totalLines = content.split("\n").length;
	return {
		scriptContent: combinedScript,
		lang: detectedLang,
		templateComponents: Array.from(templateComponents),
		totalLines
	};
}
function extractTagsFromTemplate(markup, componentsSet) {
	const tagRegex = /<([a-zA-Z0-9_-]+)\b/g;
	let tagMatch;
	while ((tagMatch = tagRegex.exec(markup)) !== null) {
		const rawTag = tagMatch[1];
		const lowerTag = rawTag.toLowerCase();
		if (NATIVE_HTML_TAGS.has(lowerTag)) continue;
		if (/^[A-Z]/.test(rawTag)) componentsSet.add(rawTag);
		else if (rawTag.includes("-")) {
			componentsSet.add(rawTag);
			componentsSet.add(kebabToPascal(rawTag));
		}
	}
}
//#endregion
//#region src/parsers/ts-parser.ts
/**
* Unified multi-ecosystem AST extraction and symbol analysis engine.
* Supports TypeScript, JavaScript, Vue SFC, Svelte, Python, Go, and Rust.
* Handles Re-exports, OOP heritage, 4-Tier scope-aware calls, and incremental caching.
* @module @trench-xinxin/dsh-tool-lens/parsers/ts-parser
*/
const IGNORED_DIRECTORIES = /* @__PURE__ */ new Set([
	"node_modules",
	".git",
	"dist",
	"lib",
	"build",
	".dsh",
	"coverage",
	"__pycache__",
	".pytest_cache",
	".venv",
	"venv",
	"target",
	"vendor"
]);
/**
* Parses files in a workspace into an AST and populates a GraphStore
* across TypeScript, JavaScript, Vue SFC, Svelte, Python, Go, and Rust codebases.
*/
var TSParser = class {
	graph;
	configParser;
	cacheStore;
	driverRegistry = new DriverRegistry();
	fileSymbols = /* @__PURE__ */ new Map();
	fileImports = /* @__PURE__ */ new Map();
	fileBindings = /* @__PURE__ */ new Map();
	pendingCalls = [];
	pendingHeritages = [];
	constructor(graph, cacheStore) {
		this.graph = graph ?? new GraphStore();
		this.cacheStore = cacheStore ?? new IncrementalCacheStore();
	}
	/** Get the underlying GraphStore. */
	getGraph() {
		return this.graph;
	}
	/** Get the underlying IncrementalCacheStore. */
	getCacheStore() {
		return this.cacheStore;
	}
	/** Get the DriverRegistry. */
	getDriverRegistry() {
		return this.driverRegistry;
	}
	/**
	* Recursively scans and analyzes all source files under the root directory with incremental caching.
	* @param rootDir - Root directory to index.
	* @param signal - Optional abort signal to cancel long scans.
	*/
	async indexDirectory(rootDir, signal) {
		await this.indexDirectoryIncremental(rootDir, signal);
		return this.graph;
	}
	/**
	* High-performance incremental directory indexing.
	* Reuses AST results for unchanged files and only parses modified/added files.
	*/
	async indexDirectoryIncremental(rootDir, signal) {
		const startTime = Date.now();
		this.configParser = new ConfigParser(rootDir);
		const diskFiles = this.collectSourceFiles(rootDir, signal);
		const diskFileRelSet = /* @__PURE__ */ new Set();
		let cachedCount = 0;
		let indexedCount = 0;
		let deletedCount = 0;
		for (const filePath of diskFiles) {
			if (signal?.aborted) break;
			const relPath = normalize(relative(rootDir, filePath));
			diskFileRelSet.add(relPath);
			const statusInfo = this.cacheStore.checkFileStatus(relPath, rootDir);
			if (statusInfo.status === "unchanged") {
				const cached = this.cacheStore.get(relPath);
				if (cached) {
					this.restoreFromCache(cached);
					cachedCount++;
					continue;
				}
			}
			try {
				const content = statusInfo.content ?? readFileSync(filePath, "utf8");
				this.graph.removeFile(relPath);
				this.removeFileFromMemoryIndex(relPath);
				this.analyzeSourceCode(relPath, content, rootDir, false);
				indexedCount++;
			} catch {}
		}
		for (const cachedFile of this.cacheStore.getAllFiles()) if (!diskFileRelSet.has(cachedFile)) {
			this.graph.removeFile(cachedFile);
			this.removeFileFromMemoryIndex(cachedFile);
			this.cacheStore.delete(cachedFile);
			deletedCount++;
		}
		this.linkAllCalls();
		this.linkAllHeritages();
		return {
			totalFiles: diskFiles.length,
			cachedFiles: cachedCount,
			indexedFiles: indexedCount,
			deletedFiles: deletedCount,
			durationMs: Date.now() - startTime
		};
	}
	/**
	* Invalidates a single file and reloads it incrementally into the graph.
	*/
	invalidateAndReloadFile(relPath, rootDir) {
		if (!this.configParser) this.configParser = new ConfigParser(rootDir);
		const normRelPath = normalize(relPath);
		this.graph.removeFile(normRelPath);
		this.removeFileFromMemoryIndex(normRelPath);
		this.cacheStore.delete(normRelPath);
		const absPath = join(rootDir, normRelPath);
		if (existsSync(absPath)) try {
			const content = readFileSync(absPath, "utf8");
			this.analyzeSourceCode(normRelPath, content, rootDir, false);
		} catch {}
		this.linkAllCalls();
		this.linkAllHeritages();
	}
	/**
	* Analyzes single file content and registers symbols and relations into the graph.
	* Supports TypeScript, JavaScript, Vue SFC, Svelte, Python, Go, and Rust.
	*/
	analyzeSourceCode(relPath, content, rootDir, autoLink = true) {
		if (!this.configParser) this.configParser = new ConfigParser(rootDir);
		if (relPath.endsWith(".py")) {
			this.analyzeGenericParsedResult(relPath, content, rootDir, parsePythonSource(content, relPath), autoLink);
			return;
		}
		if (relPath.endsWith(".go")) {
			this.analyzeGenericParsedResult(relPath, content, rootDir, parseGoSource(content, relPath), autoLink);
			return;
		}
		if (relPath.endsWith(".rs")) {
			this.analyzeGenericParsedResult(relPath, content, rootDir, parseRustSource(content, relPath), autoLink);
			return;
		}
		if (relPath.endsWith(".java")) {
			this.analyzeGenericParsedResult(relPath, content, rootDir, parseJavaSource(content, relPath), autoLink);
			return;
		}
		this.analyzeTsAndSfcSourceCode(relPath, content, rootDir, autoLink);
	}
	/**
	* Common handler for non-TypeScript ecosystem languages (Python, Go, Rust).
	*/
	analyzeGenericParsedResult(relPath, content, rootDir, parsed, autoLink) {
		const fileNodeId = relPath;
		const fileNode = {
			id: fileNodeId,
			name: relPath,
			kind: "file",
			filePath: relPath
		};
		this.graph.addNode(fileNode);
		let symbolsInFile = this.fileSymbols.get(relPath);
		if (!symbolsInFile) {
			symbolsInFile = /* @__PURE__ */ new Map();
			this.fileSymbols.set(relPath, symbolsInFile);
		}
		let importsInFile = this.fileImports.get(relPath);
		if (!importsInFile) {
			importsInFile = /* @__PURE__ */ new Set();
			this.fileImports.set(relPath, importsInFile);
		}
		let bindingsInFile = this.fileBindings.get(relPath);
		if (!bindingsInFile) {
			bindingsInFile = /* @__PURE__ */ new Map();
			this.fileBindings.set(relPath, bindingsInFile);
		}
		const fileNodes = [fileNode];
		const fileEdges = [];
		const symbolNodesMap = /* @__PURE__ */ new Map();
		for (const sym of parsed.symbols) {
			const symNode = {
				id: `${relPath}#${sym.name}:${sym.line}`,
				name: sym.name,
				kind: sym.kind,
				filePath: relPath,
				line: sym.line,
				endLine: sym.endLine
			};
			this.graph.addNode(symNode);
			fileNodes.push(symNode);
			symbolsInFile.set(sym.name, symNode);
			symbolNodesMap.set(sym.name, symNode);
			const containsEdge = {
				from: fileNodeId,
				to: symNode.id,
				relation: "contains"
			};
			this.graph.addEdge(containsEdge);
			fileEdges.push(containsEdge);
			if (sym.parentName) {
				const parentNode = symbolNodesMap.get(sym.parentName) || symbolsInFile.get(sym.parentName);
				if (parentNode) {
					const parentContainsEdge = {
						from: parentNode.id,
						to: symNode.id,
						relation: "contains"
					};
					this.graph.addEdge(parentContainsEdge);
					fileEdges.push(parentContainsEdge);
				}
			}
		}
		for (const imp of parsed.imports) {
			const resolvedPath = resolveModulePath(relPath, imp.specifier, rootDir, this.configParser, this.fileSymbols.keys());
			if (resolvedPath) {
				importsInFile.add(resolvedPath);
				const targetNode = {
					id: resolvedPath,
					name: resolvedPath,
					kind: "file",
					filePath: resolvedPath
				};
				this.graph.addNode(targetNode);
				const importEdge = {
					from: fileNodeId,
					to: resolvedPath,
					relation: "imports"
				};
				this.graph.addEdge(importEdge);
				fileEdges.push(importEdge);
				bindingsInFile.set(imp.localName, {
					importedName: imp.importedName,
					localName: imp.localName,
					sourcePath: resolvedPath,
					isNamespace: imp.isNamespace
				});
			}
		}
		const pendingHeritagesForFile = [];
		for (const h of parsed.heritages) {
			const sourceNode = symbolNodesMap.get(h.sourceName) || symbolsInFile.get(h.sourceName);
			if (sourceNode) {
				this.pendingHeritages.push({
					sourceNode,
					targetName: h.targetName,
					relation: h.relation,
					sourceRelPath: relPath
				});
				pendingHeritagesForFile.push({
					sourceId: sourceNode.id,
					targetName: h.targetName,
					relation: h.relation
				});
			}
		}
		const filePendingCalls = [];
		for (const c of parsed.calls) {
			const callerNode = symbolNodesMap.get(c.callerName) || symbolsInFile.get(c.callerName);
			if (callerNode) {
				this.pendingCalls.push({
					callerNode,
					calleeName: c.calleeName,
					calleeObject: c.calleeObject,
					sourceRelPath: relPath
				});
				filePendingCalls.push({
					callerId: callerNode.id,
					calleeName: c.calleeName,
					calleeObject: c.calleeObject
				});
			}
		}
		const bindingsObj = {};
		for (const [k, v] of bindingsInFile.entries()) bindingsObj[k] = v;
		const fileCache = {
			filePath: relPath,
			mtimeMs: Date.now(),
			hash: this.cacheStore.computeHash(content),
			nodes: fileNodes,
			edges: fileEdges,
			imports: Array.from(importsInFile),
			bindings: bindingsObj,
			pendingCalls: filePendingCalls,
			pendingHeritages: pendingHeritagesForFile
		};
		this.cacheStore.set(relPath, fileCache);
		if (autoLink) {
			this.linkAllCalls();
			this.linkAllHeritages();
		}
	}
	/**
	* Dedicated TypeScript, JavaScript, Vue SFC, and Svelte AST analysis.
	*/
	analyzeTsAndSfcSourceCode(relPath, content, rootDir, autoLink = true) {
		const isSFC = relPath.endsWith(".vue") || relPath.endsWith(".svelte");
		const primaryKind = isSFC ? "component" : "file";
		const fileNodeId = relPath;
		const fileNode = {
			id: fileNodeId,
			name: relPath,
			kind: primaryKind,
			filePath: relPath
		};
		this.graph.addNode(fileNode);
		let codeToParse = content;
		let templateComponents = [];
		if (isSFC) {
			const sfcData = extractSFCBlocks(content, relPath);
			codeToParse = sfcData.scriptContent;
			templateComponents = sfcData.templateComponents;
		}
		const sourceFile = ts.createSourceFile(relPath, codeToParse, ts.ScriptTarget.Latest, true, relPath.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
		let symbolsInFile = this.fileSymbols.get(relPath);
		if (!symbolsInFile) {
			symbolsInFile = /* @__PURE__ */ new Map();
			this.fileSymbols.set(relPath, symbolsInFile);
		}
		let importsInFile = this.fileImports.get(relPath);
		if (!importsInFile) {
			importsInFile = /* @__PURE__ */ new Set();
			this.fileImports.set(relPath, importsInFile);
		}
		let bindingsInFile = this.fileBindings.get(relPath);
		if (!bindingsInFile) {
			bindingsInFile = /* @__PURE__ */ new Map();
			this.fileBindings.set(relPath, bindingsInFile);
		}
		const definedFunctionsInFile = [];
		const fileNodes = [fileNode];
		const fileEdges = [];
		const visitDefinitions = (node) => {
			if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
				const importTarget = node.moduleSpecifier.text;
				const resolvedPath = resolveModulePath(relPath, importTarget, rootDir, this.configParser, this.fileSymbols.keys());
				if (resolvedPath) {
					importsInFile.add(resolvedPath);
					const targetFileNode = {
						id: resolvedPath,
						name: resolvedPath,
						kind: resolvedPath.endsWith(".vue") || resolvedPath.endsWith(".svelte") ? "component" : "file",
						filePath: resolvedPath
					};
					this.graph.addNode(targetFileNode);
					const importEdge = {
						from: fileNodeId,
						to: resolvedPath,
						relation: "imports"
					};
					this.graph.addEdge(importEdge);
					fileEdges.push(importEdge);
					if (node.importClause) {
						if (node.importClause.name) {
							const localName = node.importClause.name.text;
							bindingsInFile.set(localName, {
								importedName: "default",
								localName,
								sourcePath: resolvedPath
							});
						}
						if (node.importClause.namedBindings) {
							if (ts.isNamedImports(node.importClause.namedBindings)) for (const elem of node.importClause.namedBindings.elements) {
								const importedName = elem.propertyName ? elem.propertyName.text : elem.name.text;
								const localName = elem.name.text;
								bindingsInFile.set(localName, {
									importedName,
									localName,
									sourcePath: resolvedPath
								});
							}
							else if (ts.isNamespaceImport(node.importClause.namedBindings)) {
								const namespaceName = node.importClause.namedBindings.name.text;
								bindingsInFile.set(namespaceName, {
									importedName: "*",
									localName: namespaceName,
									sourcePath: resolvedPath,
									isNamespace: true
								});
							}
						}
					}
				}
			}
			if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
				const exportTarget = node.moduleSpecifier.text;
				const resolvedPath = resolveModulePath(relPath, exportTarget, rootDir, this.configParser, this.fileSymbols.keys());
				if (resolvedPath) {
					importsInFile.add(resolvedPath);
					const targetFileNode = {
						id: resolvedPath,
						name: resolvedPath,
						kind: resolvedPath.endsWith(".vue") || resolvedPath.endsWith(".svelte") ? "component" : "file",
						filePath: resolvedPath
					};
					this.graph.addNode(targetFileNode);
					const reExportEdge = {
						from: fileNodeId,
						to: resolvedPath,
						relation: "imports"
					};
					this.graph.addEdge(reExportEdge);
					fileEdges.push(reExportEdge);
					if (node.exportClause && ts.isNamedExports(node.exportClause)) for (const elem of node.exportClause.elements) {
						const originalName = elem.propertyName ? elem.propertyName.text : elem.name.text;
						const exportedName = elem.name.text;
						bindingsInFile.set(exportedName, {
							importedName: originalName,
							localName: exportedName,
							sourcePath: resolvedPath
						});
					}
				}
			}
			if (ts.isFunctionDeclaration(node) && node.name) {
				const symbolNode = this.createSymbolNode(sourceFile, node, node.name.text, "function", relPath);
				this.graph.addNode(symbolNode);
				const containsEdge = {
					from: fileNodeId,
					to: symbolNode.id,
					relation: "contains"
				};
				this.graph.addEdge(containsEdge);
				fileNodes.push(symbolNode);
				fileEdges.push(containsEdge);
				symbolsInFile.set(symbolNode.name, symbolNode);
				definedFunctionsInFile.push(symbolNode);
			}
			if (ts.isClassDeclaration(node) && node.name) {
				const classNode = this.createSymbolNode(sourceFile, node, node.name.text, "class", relPath);
				this.graph.addNode(classNode);
				const containsEdge = {
					from: fileNodeId,
					to: classNode.id,
					relation: "contains"
				};
				this.graph.addEdge(containsEdge);
				fileNodes.push(classNode);
				fileEdges.push(containsEdge);
				symbolsInFile.set(classNode.name, classNode);
				if (node.heritageClauses) for (const clause of node.heritageClauses) {
					const relation = clause.token === ts.SyntaxKind.ExtendsKeyword ? "extends" : "implements";
					for (const type of clause.types) if (ts.isIdentifier(type.expression)) this.pendingHeritages.push({
						sourceNode: classNode,
						targetName: type.expression.text,
						relation,
						sourceRelPath: relPath
					});
				}
				for (const member of node.members) if (ts.isMethodDeclaration(member) && member.name && ts.isIdentifier(member.name)) {
					const memberShortName = member.name.text;
					const fullMethodName = `${classNode.name}.${memberShortName}`;
					const methodNode = this.createSymbolNode(sourceFile, member, fullMethodName, "function", relPath);
					this.graph.addNode(methodNode);
					const methodContainsEdge = {
						from: classNode.id,
						to: methodNode.id,
						relation: "contains"
					};
					this.graph.addEdge(methodContainsEdge);
					fileNodes.push(methodNode);
					fileEdges.push(methodContainsEdge);
					symbolsInFile.set(fullMethodName, methodNode);
					if (!symbolsInFile.has(memberShortName)) symbolsInFile.set(memberShortName, methodNode);
					definedFunctionsInFile.push(methodNode);
				}
			}
			if (ts.isInterfaceDeclaration(node)) {
				const ifaceNode = this.createSymbolNode(sourceFile, node, node.name.text, "interface", relPath);
				this.graph.addNode(ifaceNode);
				const containsEdge = {
					from: fileNodeId,
					to: ifaceNode.id,
					relation: "contains"
				};
				this.graph.addEdge(containsEdge);
				fileNodes.push(ifaceNode);
				fileEdges.push(containsEdge);
				symbolsInFile.set(ifaceNode.name, ifaceNode);
				if (node.heritageClauses) {
					for (const clause of node.heritageClauses) if (clause.token === ts.SyntaxKind.ExtendsKeyword) {
						for (const type of clause.types) if (ts.isIdentifier(type.expression)) this.pendingHeritages.push({
							sourceNode: ifaceNode,
							targetName: type.expression.text,
							relation: "extends",
							sourceRelPath: relPath
						});
					}
				}
			}
			if (ts.isVariableStatement(node)) {
				for (const decl of node.declarationList.declarations) if (ts.isIdentifier(decl.name)) {
					const isFunc = decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer));
					const kind = isFunc ? "function" : "variable";
					const varNode = this.createSymbolNode(sourceFile, decl, decl.name.text, kind, relPath);
					this.graph.addNode(varNode);
					const containsEdge = {
						from: fileNodeId,
						to: varNode.id,
						relation: "contains"
					};
					this.graph.addEdge(containsEdge);
					fileNodes.push(varNode);
					fileEdges.push(containsEdge);
					symbolsInFile.set(varNode.name, varNode);
					if (isFunc) definedFunctionsInFile.push(varNode);
				}
			}
			if (ts.isTypeAliasDeclaration(node)) {
				const typeNode = this.createSymbolNode(sourceFile, node, node.name.text, "type", relPath);
				this.graph.addNode(typeNode);
				const containsEdge = {
					from: fileNodeId,
					to: typeNode.id,
					relation: "contains"
				};
				this.graph.addEdge(containsEdge);
				fileNodes.push(typeNode);
				fileEdges.push(containsEdge);
				symbolsInFile.set(typeNode.name, typeNode);
			}
			ts.forEachChild(node, visitDefinitions);
		};
		visitDefinitions(sourceFile);
		const filePendingCalls = [];
		for (const funcNode of definedFunctionsInFile) this.extractCallsInSymbol(sourceFile, funcNode, (calleeName, calleeObject) => {
			this.pendingCalls.push({
				callerNode: funcNode,
				calleeName,
				calleeObject,
				sourceRelPath: relPath
			});
			filePendingCalls.push({
				callerId: funcNode.id,
				calleeName,
				calleeObject
			});
		});
		for (const compName of templateComponents) {
			const binding = bindingsInFile.get(compName);
			if (binding) {
				const targetComponentNode = this.graph.getNode(binding.sourcePath);
				if (targetComponentNode) {
					const usageEdge = {
						from: fileNodeId,
						to: targetComponentNode.id,
						relation: "calls"
					};
					this.graph.addEdge(usageEdge);
					fileEdges.push(usageEdge);
				}
			}
		}
		const bindingsObj = {};
		for (const [k, v] of bindingsInFile.entries()) bindingsObj[k] = v;
		const pendingHeritagesForFile = this.pendingHeritages.filter((h) => h.sourceRelPath === relPath).map((h) => ({
			sourceId: h.sourceNode.id,
			targetName: h.targetName,
			relation: h.relation
		}));
		const fileCache = {
			filePath: relPath,
			mtimeMs: Date.now(),
			hash: this.cacheStore.computeHash(content),
			nodes: fileNodes,
			edges: fileEdges,
			imports: Array.from(importsInFile),
			bindings: bindingsObj,
			pendingCalls: filePendingCalls,
			pendingHeritages: pendingHeritagesForFile
		};
		this.cacheStore.set(relPath, fileCache);
		if (autoLink) {
			this.linkAllCalls();
			this.linkAllHeritages();
		}
	}
	/** Restores memory state and GraphStore from a cached file entry. */
	restoreFromCache(cached) {
		const relPath = cached.filePath;
		this.graph.bulkAdd(cached.nodes, cached.edges);
		let symbols = this.fileSymbols.get(relPath);
		if (!symbols) {
			symbols = /* @__PURE__ */ new Map();
			this.fileSymbols.set(relPath, symbols);
		}
		for (const node of cached.nodes) if (node.kind !== "file" && node.kind !== "component") symbols.set(node.name, node);
		let imports = this.fileImports.get(relPath);
		if (!imports) {
			imports = /* @__PURE__ */ new Set();
			this.fileImports.set(relPath, imports);
		}
		for (const imp of cached.imports) imports.add(imp);
		let bindings = this.fileBindings.get(relPath);
		if (!bindings) {
			bindings = /* @__PURE__ */ new Map();
			this.fileBindings.set(relPath, bindings);
		}
		for (const [k, v] of Object.entries(cached.bindings)) bindings.set(k, v);
		for (const pc of cached.pendingCalls) {
			const callerNode = this.graph.getNode(pc.callerId);
			if (callerNode) this.pendingCalls.push({
				callerNode,
				calleeName: pc.calleeName,
				calleeObject: pc.calleeObject,
				sourceRelPath: relPath
			});
		}
		for (const ph of cached.pendingHeritages) {
			const sourceNode = this.graph.getNode(ph.sourceId);
			if (sourceNode) this.pendingHeritages.push({
				sourceNode,
				targetName: ph.targetName,
				relation: ph.relation,
				sourceRelPath: relPath
			});
		}
	}
	removeFileFromMemoryIndex(relPath) {
		this.fileSymbols.delete(relPath);
		this.fileImports.delete(relPath);
		this.fileBindings.delete(relPath);
	}
	/** Resolves all pending function and method calls across files using 4-tier scope awareness. */
	linkAllCalls() {
		for (const call of this.pendingCalls) {
			let targetNode;
			const sameFileSymbols = this.fileSymbols.get(call.sourceRelPath);
			const fileBindings = this.fileBindings.get(call.sourceRelPath);
			if (!call.calleeObject) targetNode = sameFileSymbols?.get(call.calleeName);
			else {
				const qualifiedName = `${call.calleeObject}.${call.calleeName}`;
				targetNode = sameFileSymbols?.get(qualifiedName) || sameFileSymbols?.get(call.calleeName);
			}
			if (!targetNode && fileBindings) {
				if (!call.calleeObject) {
					const binding = fileBindings.get(call.calleeName);
					if (binding && !binding.isNamespace) {
						const targetFileSymbols = this.fileSymbols.get(binding.sourcePath);
						targetNode = targetFileSymbols?.get(binding.importedName) || targetFileSymbols?.get(call.calleeName);
					}
				} else {
					const classOrNsBinding = fileBindings.get(call.calleeObject);
					if (classOrNsBinding) {
						const targetFileSymbols = this.fileSymbols.get(classOrNsBinding.sourcePath);
						targetNode = targetFileSymbols?.get(`${classOrNsBinding.importedName}.${call.calleeName}`) || targetFileSymbols?.get(`${call.calleeObject}.${call.calleeName}`) || targetFileSymbols?.get(call.calleeName);
					}
				}
			}
			if (!targetNode) {
				const matches = [];
				for (const [, symbols] of this.fileSymbols) if (symbols.has(call.calleeName)) matches.push(symbols.get(call.calleeName));
				if (matches.length === 1) targetNode = matches[0];
			}
			if (targetNode && targetNode.id !== call.callerNode.id) this.graph.addEdge({
				from: call.callerNode.id,
				to: targetNode.id,
				relation: "calls"
			});
		}
		this.pendingCalls.length = 0;
	}
	/** Resolves all pending extends and implements OOP relationships. */
	linkAllHeritages() {
		for (const item of this.pendingHeritages) {
			let targetNode;
			targetNode = this.fileSymbols.get(item.sourceRelPath)?.get(item.targetName);
			if (!targetNode) {
				const binding = this.fileBindings.get(item.sourceRelPath)?.get(item.targetName);
				if (binding) {
					const targetFileSymbols = this.fileSymbols.get(binding.sourcePath);
					targetNode = targetFileSymbols?.get(binding.importedName) || targetFileSymbols?.get(item.targetName);
				}
			}
			if (!targetNode) {
				for (const [, symbols] of this.fileSymbols) if (symbols.has(item.targetName)) {
					targetNode = symbols.get(item.targetName);
					break;
				}
			}
			if (targetNode) this.graph.addEdge({
				from: item.sourceNode.id,
				to: targetNode.id,
				relation: item.relation
			});
		}
		this.pendingHeritages.length = 0;
	}
	createSymbolNode(sourceFile, node, name, kind, filePath) {
		const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
		const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
		const line = start.line + 1;
		const endLine = end.line + 1;
		return {
			id: `${filePath}#${name}:${line}`,
			name,
			kind,
			filePath,
			line,
			endLine
		};
	}
	extractCallsInSymbol(sourceFile, symbolNode, onCall) {
		const visitCalls = (node) => {
			if (ts.isCallExpression(node)) {
				const expr = node.expression;
				if (ts.isIdentifier(expr)) onCall(expr.text);
				else if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.name)) {
					const methodName = expr.name.text;
					if (ts.isIdentifier(expr.expression)) {
						const objectName = expr.expression.text;
						onCall(methodName, objectName);
					} else onCall(methodName);
				}
			}
			ts.forEachChild(node, visitCalls);
		};
		const visitRange = (node) => {
			const currentLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
			if (symbolNode.line && symbolNode.endLine && currentLine >= symbolNode.line && currentLine <= symbolNode.endLine) visitCalls(node);
			else ts.forEachChild(node, visitRange);
		};
		visitRange(sourceFile);
	}
	collectSourceFiles(dir, signal) {
		const results = [];
		if (!existsSync(dir)) return results;
		const entries = readdirSync(dir, { withFileTypes: true });
		const supportedSet = new Set(SUPPORTED_EXTENSIONS);
		for (const entry of entries) {
			if (signal?.aborted) break;
			if (IGNORED_DIRECTORIES.has(entry.name) || entry.name.startsWith(".")) continue;
			const fullPath = join(dir, entry.name);
			if (entry.isDirectory()) results.push(...this.collectSourceFiles(fullPath, signal));
			else if (entry.isFile()) {
				const ext = extname(entry.name).toLowerCase();
				if (supportedSet.has(ext)) results.push(fullPath);
			}
		}
		return results;
	}
};
//#endregion
//#region src/parsers/watcher.ts
/**
* Workspace file change watcher with debounce and directory filter.
* Automatically synchronizes AST graph state during active development.
* @module @trench-xinxin/dsh-tool-lens/parsers/watcher
*/
const IGNORED_PATH_SEGMENTS = [
	"node_modules",
	".git",
	"dist",
	"lib",
	"build",
	".dsh",
	"coverage"
];
var LensWatcher = class {
	rootDir;
	watcher = null;
	pendingChanges = /* @__PURE__ */ new Set();
	debounceTimer = null;
	debounceMs;
	onFilesChanged;
	isClosed = false;
	constructor(rootDir, options) {
		this.rootDir = rootDir;
		this.debounceMs = options.debounceMs ?? 100;
		this.onFilesChanged = options.onFilesChanged;
	}
	/** Starts watching the root directory recursively. */
	start() {
		if (this.watcher || this.isClosed || !existsSync(this.rootDir)) return false;
		try {
			this.watcher = watch(this.rootDir, { recursive: true }, (_eventType, filename) => {
				if (!filename) return;
				const normalized = normalize(filename);
				for (const segment of IGNORED_PATH_SEGMENTS) if (normalized.includes(segment)) return;
				const ext = extname(normalized).toLowerCase();
				if (!SUPPORTED_EXTENSIONS.includes(ext) && !normalized.endsWith("tsconfig.json")) return;
				this.pendingChanges.add(normalized);
				this.scheduleFlush();
			});
			return true;
		} catch {
			return false;
		}
	}
	/** Closes the active watcher. */
	close() {
		this.isClosed = true;
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}
		this.pendingChanges.clear();
	}
	scheduleFlush() {
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
		this.debounceTimer = setTimeout(() => {
			if (this.pendingChanges.size === 0) return;
			const paths = Array.from(this.pendingChanges);
			this.pendingChanges.clear();
			this.onFilesChanged(paths);
		}, this.debounceMs);
	}
};
//#endregion
//#region src/analyzer.ts
/**
* Facade providing high-level directory indexing, single-file AST parsing,
* incremental caching, and workspace watching.
*/
var CodeAnalyzer = class {
	parser;
	watcher = null;
	constructor(graph, cacheStore) {
		this.parser = new TSParser(graph, cacheStore);
	}
	/** Get the underlying GraphStore. */
	getGraph() {
		return this.parser.getGraph();
	}
	/** Get the underlying IncrementalCacheStore. */
	getCacheStore() {
		return this.parser.getCacheStore();
	}
	/**
	* Recursively scans and analyzes all source files under the root directory.
	* Leverages incremental cache by default for sub-20ms warm queries.
	* @param rootDir - Root directory to index.
	* @param signal - Optional abort signal to cancel long scans.
	* @param options - Optional flags (e.g., forceReindex to bypass cache).
	*/
	async indexDirectory(rootDir, signal, options) {
		if (options?.forceReindex) {
			this.parser.getCacheStore().clear();
			this.parser.getGraph().clear();
		}
		return this.parser.indexDirectory(rootDir, signal);
	}
	/**
	* Runs incremental directory indexing and returns execution statistics.
	*/
	async indexDirectoryIncremental(rootDir, signal) {
		return this.parser.indexDirectoryIncremental(rootDir, signal);
	}
	/**
	* Analyzes single file content and registers symbols and relations into the graph.
	* @param relPath - Relative path of the file from workspace root.
	* @param content - File text content.
	* @param rootDir - Workspace root directory.
	* @param autoLink - Whether to resolve calls and heritages immediately.
	*/
	analyzeSourceCode(relPath, content, rootDir, autoLink = true) {
		this.parser.analyzeSourceCode(relPath, content, rootDir, autoLink);
	}
	/**
	* Hot-reloads a single file incrementally upon modification.
	*/
	invalidateAndReloadFile(relPath, rootDir) {
		this.parser.invalidateAndReloadFile(relPath, rootDir);
	}
	/**
	* Creates and starts a filesystem watcher to keep the AST graph synchronized in real-time.
	*/
	createWatcher(rootDir, debounceMs = 100) {
		if (this.watcher) this.watcher.close();
		this.watcher = new LensWatcher(rootDir, {
			debounceMs,
			onFilesChanged: (changedRelPaths) => {
				for (const relPath of changedRelPaths) this.parser.invalidateAndReloadFile(relPath, rootDir);
			}
		});
		this.watcher.start();
		return this.watcher;
	}
	/** Closes any active workspace watcher. */
	closeWatcher() {
		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}
	}
};
//#endregion
//#region src/analytics/api-contracts.ts
/**
* Full-stack cross-language API contract linker (connecting frontend HTTP calls to backend route handlers).
* @module @trench-xinxin/dsh-tool-lens/analytics/api-contracts
*/
/**
* Normalizes an API path for fuzzy matching (e.g. `/api/v1/users/{id}` vs `/api/v1/users/:id` -> `/api/v1/users/*`).
*/
function normalizeApiPath(path) {
	return path.trim().replace(/\{[^}]+\}/g, "*").replace(/:[a-zA-Z0-9_]+/g, "*").replace(/\/+/g, "/").replace(/\/$/, "");
}
/**
* Scans files in the indexed workspace to match frontend client calls to backend server handlers.
*/
function buildApiContractsResult(graph, workspaceRootOrFiles, explicitFileSources) {
	const clientCalls = [];
	const serverEndpoints = [];
	let workspaceRoot;
	let fileSources;
	if (workspaceRootOrFiles instanceof Map) fileSources = workspaceRootOrFiles;
	else if (typeof workspaceRootOrFiles === "string") {
		workspaceRoot = workspaceRootOrFiles;
		fileSources = explicitFileSources;
	}
	const sourcesToScan = /* @__PURE__ */ new Map();
	if (fileSources && fileSources.size > 0) for (const [p, content] of fileSources.entries()) sourcesToScan.set(p, content);
	else if (workspaceRoot) {
		for (const node of graph.getAllNodes()) if (node.kind === "file" || node.kind === "component") try {
			const absPath = isAbsolute(node.filePath) ? node.filePath : resolve(workspaceRoot, node.filePath);
			const content = readFileSync(absPath, "utf8");
			sourcesToScan.set(node.filePath, content);
		} catch {}
	}
	for (const [filePath, content] of sourcesToScan.entries()) {
		const lines = content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const lineNum = i + 1;
			const clientMatch = line.match(/\b(?:axios\.(get|post|put|delete|patch)|request\.(get|post|put|delete|patch)|http\.(get|post|put|delete|patch)|fetch)\s*\(\s*['"`]([^'"`]+)['"`]/i);
			if (clientMatch) {
				const method = (clientMatch[1] || clientMatch[2] || clientMatch[3] || "GET").toUpperCase();
				const url = clientMatch[4];
				if (url.startsWith("/") || url.startsWith("http") || url.includes("/api/")) clientCalls.push({
					filePath,
					url,
					method,
					line: lineNum
				});
			}
			const springMatch = line.match(/@(?:(Get|Post|Put|Delete|Patch)Mapping|RequestMapping)\s*\(\s*(?:(?:value|path)\s*=\s*)?["']([^"']+)["']/i);
			if (springMatch) {
				const method = (springMatch[1] || "ALL").toUpperCase();
				const url = springMatch[2];
				serverEndpoints.push({
					filePath,
					url,
					method,
					handlerSymbolName: `Handler:${lineNum}`,
					line: lineNum
				});
			}
			const pyMatch = line.match(/@(?:app|router|api)\.(get|post|put|delete|patch)\s*\(\s*["']([^"']+)["']/i);
			if (pyMatch) {
				const method = pyMatch[1].toUpperCase();
				const url = pyMatch[2];
				serverEndpoints.push({
					filePath,
					url,
					method,
					handlerSymbolName: `Handler:${lineNum}`,
					line: lineNum
				});
			}
			const goMatch = line.match(/\b(?:r|router|e|app|group|engine)\.(GET|POST|PUT|DELETE|PATCH)\s*\(\s*["']([^"']+)["']/i);
			if (goMatch) {
				const method = goMatch[1].toUpperCase();
				const url = goMatch[2];
				serverEndpoints.push({
					filePath,
					url,
					method,
					handlerSymbolName: `Handler:${lineNum}`,
					line: lineNum
				});
			}
		}
	}
	const matchedContracts = [];
	const matchedClientIndices = /* @__PURE__ */ new Set();
	const matchedServerIndices = /* @__PURE__ */ new Set();
	for (let cIdx = 0; cIdx < clientCalls.length; cIdx++) {
		const client = clientCalls[cIdx];
		const clientNorm = normalizeApiPath(client.url);
		for (let sIdx = 0; sIdx < serverEndpoints.length; sIdx++) {
			const server = serverEndpoints[sIdx];
			if (clientNorm === normalizeApiPath(server.url) && (server.method === "ALL" || client.method === server.method)) {
				matchedClientIndices.add(cIdx);
				matchedServerIndices.add(sIdx);
				const clientNode = {
					id: `${client.filePath}#api_call:${client.line}`,
					name: `${client.method} ${client.url}`,
					kind: "function",
					filePath: client.filePath,
					line: client.line
				};
				const serverNode = {
					id: `${server.filePath}#route_handler:${server.line}`,
					name: `[Handler] ${server.method} ${server.url}`,
					kind: "function",
					filePath: server.filePath,
					line: server.line
				};
				matchedContracts.push({
					urlPattern: client.url,
					httpMethod: client.method,
					clientCallNode: clientNode,
					serverHandlerNode: serverNode
				});
				graph.addNode(clientNode);
				graph.addNode(serverNode);
				graph.addEdge({
					from: clientNode.id,
					to: serverNode.id,
					relation: "calls"
				});
			}
		}
	}
	const unmatchedClientCalls = clientCalls.filter((_, idx) => !matchedClientIndices.has(idx)).map((c) => ({
		id: `${c.filePath}#api_call:${c.line}`,
		name: `${c.method} ${c.url}`,
		kind: "function",
		filePath: c.filePath,
		line: c.line
	}));
	const unmatchedServerEndpoints = serverEndpoints.filter((_, idx) => !matchedServerIndices.has(idx)).map((s) => ({
		id: `${s.filePath}#route_handler:${s.line}`,
		name: `[Handler] ${s.method} ${s.url}`,
		kind: "function",
		filePath: s.filePath,
		line: s.line
	}));
	const apiContractsResult = {
		matchedContracts,
		unmatchedClientCalls,
		unmatchedServerEndpoints,
		totalContracts: matchedContracts.length
	};
	const summary = `Full-stack API contracts audit: Discovered ${matchedContracts.length} connected end-to-end HTTP contract(s), with ${unmatchedClientCalls.length} unmatched client call(s) and ${unmatchedServerEndpoints.length} uninvoked server endpoint(s).`;
	return {
		target: "api_contracts",
		action: "api_contracts",
		rootNodes: matchedContracts.map((m) => m.clientCallNode),
		nodes: [...matchedContracts.map((m) => m.clientCallNode), ...matchedContracts.map((m) => m.serverHandlerNode)],
		edges: matchedContracts.map((m) => ({
			from: m.clientCallNode.id,
			to: m.serverHandlerNode.id,
			relation: "calls"
		})),
		summary,
		apiContracts: apiContractsResult
	};
}
//#endregion
//#region src/analytics/architecture.ts
function globToRegex(pattern) {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, ".*").replace(/\*/g, "[^/]*");
	return new RegExp(`^${escaped}|${escaped}`);
}
/**
* Checks all graph edges against architectural boundary and layer rules.
*/
function buildLintResult(graph, rawRules) {
	let rules = [];
	if (typeof rawRules === "string") try {
		rules = JSON.parse(rawRules);
	} catch {
		rules = [];
	}
	else if (Array.isArray(rawRules)) rules = rawRules;
	if (rules.length === 0) rules = [{
		from: "core",
		to: "views",
		description: "Core layer should not depend directly on Presentation/Views layer."
	}, {
		from: "common",
		to: "modules",
		description: "Shared common libraries must not inversely depend on business modules."
	}];
	const compiledRules = rules.map((r) => ({
		rule: r,
		fromPattern: globToRegex(r.from),
		toPattern: globToRegex(r.to)
	}));
	const violations = [];
	const allEdges = graph.getAllEdges();
	for (const edge of allEdges) {
		const fromNode = graph.getNode(edge.from);
		const toNode = graph.getNode(edge.to);
		if (!fromNode || !toNode || fromNode.filePath === toNode.filePath) continue;
		for (const item of compiledRules) {
			const fromMatches = item.fromPattern.test(fromNode.filePath);
			const toMatches = item.toPattern.test(toNode.filePath);
			if (fromMatches && toMatches) violations.push({
				fromNode,
				toNode,
				relation: edge.relation,
				violatedRule: item.rule,
				reason: item.rule.description ?? `Forbidden layer boundary: \`${item.rule.from}\` -> \`${item.rule.to}\``
			});
		}
	}
	let summary = "";
	if (violations.length === 0) summary = `✅ Architecture compliant: Evaluated ${rules.length} rule(s) across ${allEdges.length} edge(s) with 0 violations.`;
	else summary = `🚨 Found ${violations.length} architecture boundary violation(s) across ${rules.length} evaluated rule(s).`;
	return {
		target: "architecture",
		action: "lint",
		rootNodes: [],
		nodes: violations.map((v) => v.fromNode),
		edges: violations.map((v) => ({
			from: v.fromNode.id,
			to: v.toNode.id,
			relation: v.relation
		})),
		summary,
		architectureViolations: violations
	};
}
//#endregion
//#region src/analytics/circular.ts
/**
* Runs circular dependency analysis on the provided GraphStore.
* @param graph - Populated graph store
* @param scope - Optional scope directory filter
*/
function analyzeCircularDependencies(graph, scope) {
	const cycles = graph.findCircularDependencies({
		edgeRelation: "imports",
		scopePrefix: scope
	});
	const impactedFileSet = /* @__PURE__ */ new Set();
	for (const cycle of cycles) for (const item of cycle.cycle) impactedFileSet.add(item);
	return {
		cycles,
		totalCycles: cycles.length,
		impactedFiles: Array.from(impactedFileSet)
	};
}
/**
* Encapsulates circular analysis into a standard CodeGraphResult.
*/
function buildCircularResult(graph, target, scope) {
	const analysis = analyzeCircularDependencies(graph, scope);
	const rootNodes = target ? graph.findNodes(target) : [];
	const summary = analysis.totalCycles === 0 ? "✅ No circular dependencies detected in the workspace." : `⚠️ Detected ${analysis.totalCycles} circular dependency cycle(s) involving ${analysis.impactedFiles.length} file(s).`;
	return {
		target: target || "workspace",
		action: "circular",
		rootNodes,
		nodes: [],
		edges: [],
		summary,
		circularCycles: analysis.cycles
	};
}
//#endregion
//#region src/analytics/deadcode.ts
const ENTRY_POINT_PATTERNS = [
	/index\.[a-z]+$/i,
	/main\.[a-z]+$/i,
	/app\.[a-z]+$/i,
	/server\.[a-z]+$/i,
	/cli\.[a-z]+$/i,
	/\.dsh\/lens/i,
	/vite\.config/i,
	/webpack\.config/i
];
function isEntryPoint(filePath) {
	return ENTRY_POINT_PATTERNS.some((pattern) => pattern.test(filePath));
}
/**
* Audits the codebase for orphan files and unreachable exported symbols.
*/
function buildUnusedResult(graph, scope) {
	const allNodes = graph.getAllNodes();
	const orphanFiles = [];
	const unusedSymbols = [];
	for (const node of allNodes) {
		if (scope && !node.filePath.startsWith(scope)) continue;
		if (node.kind === "file" || node.kind === "component") {
			if (!isEntryPoint(node.filePath)) {
				if (graph.getInboundEdges(node.id).filter((e) => e.relation === "imports").length === 0) orphanFiles.push(node);
			}
			continue;
		}
		if (node.kind === "function" || node.kind === "class" || node.kind === "interface") {
			if (graph.getInboundEdges(node.id).filter((e) => e.relation === "calls" || e.relation === "implements" || e.relation === "extends").length === 0 && !isEntryPoint(node.filePath)) unusedSymbols.push(node);
		}
	}
	const deadCodeData = {
		orphanFiles,
		unusedSymbols,
		totalOrphans: orphanFiles.length,
		totalUnusedSymbols: unusedSymbols.length
	};
	let summary = "";
	if (orphanFiles.length === 0 && unusedSymbols.length === 0) summary = "✅ Clean architecture: No dead code or orphan files detected.";
	else summary = `⚠️ Detected ${orphanFiles.length} orphan file(s) and ${unusedSymbols.length} unreachable symbol(s).`;
	return {
		target: scope ?? "workspace",
		action: "unused",
		rootNodes: [],
		nodes: [...orphanFiles, ...unusedSymbols],
		edges: [],
		summary,
		deadCode: deadCodeData
	};
}
//#endregion
//#region src/analytics/git-diff.ts
/**
* Git diff incremental change impact analyzer and regression test recommender.
* @module @trench-xinxin/dsh-tool-lens/analytics/git-diff
*/
function isTestFile(filePath) {
	return filePath.includes(".spec.") || filePath.includes(".test.") || filePath.includes("__tests__") || filePath.endsWith("_test.go") || filePath.endsWith("Test.java") || filePath.endsWith("Tests.java");
}
/**
* Extracts changed files and symbols from git diff and calculates upstream impact.
*/
function analyzeGitDiffImpact(graph, workspaceRoot, commit, rawChangedFiles) {
	let changedFilePaths = [];
	if (rawChangedFiles && rawChangedFiles.length > 0) changedFilePaths = rawChangedFiles.map((f) => normalize(f));
	else try {
		if (commit) changedFilePaths = execSync(`git diff --name-only ${commit}`, {
			cwd: workspaceRoot,
			encoding: "utf8",
			stdio: [
				"pipe",
				"pipe",
				"ignore"
			]
		}).split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
		else changedFilePaths = execSync("git status --porcelain", {
			cwd: workspaceRoot,
			encoding: "utf8",
			stdio: [
				"pipe",
				"pipe",
				"ignore"
			]
		}).split(/\r?\n/).map((line) => line.trim().slice(3)).filter(Boolean);
	} catch {
		changedFilePaths = [];
	}
	const uniqueChangedFiles = Array.from(new Set(changedFilePaths.map((f) => normalize(f))));
	const changedSymbolNodes = [];
	const affectedUpstreamFilesSet = /* @__PURE__ */ new Set();
	const breakingCallers = [];
	const affectedTestFilesSet = /* @__PURE__ */ new Set();
	for (const filePath of uniqueChangedFiles) {
		const fileNode = graph.getNode(filePath);
		if (fileNode) changedSymbolNodes.push(fileNode);
		const childSymbols = graph.findNodes(filePath);
		for (const sym of childSymbols) if (sym.filePath === filePath && sym.kind !== "file" && sym.kind !== "component") changedSymbolNodes.push(sym);
	}
	const changedNodeIds = changedSymbolNodes.map((n) => n.id);
	if (changedNodeIds.length > 0) {
		const traversal = graph.traverse(changedNodeIds, "inbound", 3);
		for (const node of traversal.nodes) if (!uniqueChangedFiles.includes(node.filePath)) {
			affectedUpstreamFilesSet.add(node.filePath);
			if (isTestFile(node.filePath)) affectedTestFilesSet.add(node.filePath);
		}
		for (const edge of traversal.edges) if (edge.relation === "calls" && !uniqueChangedFiles.some((f) => edge.from.startsWith(f))) {
			const callerNode = graph.getNode(edge.from);
			if (callerNode && !breakingCallers.some((b) => b.id === callerNode.id)) breakingCallers.push(callerNode);
		}
	}
	const affectedUpstreamFiles = Array.from(affectedUpstreamFilesSet);
	const affectedTestFiles = Array.from(affectedTestFilesSet);
	const diffImpact = {
		changedFiles: uniqueChangedFiles,
		changedSymbols: changedSymbolNodes,
		affectedUpstreamFiles,
		affectedTestFiles,
		breakingCallers,
		totalChangedFiles: uniqueChangedFiles.length,
		totalAffectedFiles: affectedUpstreamFiles.length
	};
	let summary = "";
	if (uniqueChangedFiles.length === 0) summary = "Working tree clean: No changed files detected in git diff.";
	else summary = `Git diff contains ${uniqueChangedFiles.length} modified file(s), impacting ${affectedUpstreamFiles.length} upstream file(s) across ${breakingCallers.length} breaking caller(s). Recommended ${affectedTestFiles.length} regression test file(s).`;
	return {
		target: commit ?? "git-working-tree",
		action: "diff_impact",
		rootNodes: changedSymbolNodes.slice(0, 10),
		nodes: [...changedSymbolNodes, ...breakingCallers],
		edges: [],
		summary,
		diffImpact
	};
}
//#endregion
//#region src/analytics/impact.ts
/**
* Evaluates the blast radius of modifying a target symbol or file.
* @param graph - Populated graph store
* @param target - Target symbol or file query
* @param depth - Traversal depth (default: 3)
*/
function analyzeImpact(graph, target, depth = 3) {
	const matchedNodes = graph.findNodes(target);
	if (matchedNodes.length === 0) return {
		rootNodes: [],
		traversalNodes: [],
		summary: `No matching symbol or file found for impact target '${target}'.`
	};
	const rootNode = matchedNodes[0];
	const tiers = graph.analyzeImpactTiers(rootNode.id);
	const traversal = graph.traverse([rootNode.id], "inbound", depth);
	const summary = `Modifying '${target}' results in ${tiers?.directBreaking.length ?? 0} direct breaking caller(s), ${tiers?.internalCascading.length ?? 0} internal cascade(s), and ${tiers?.transitiveImporters.length ?? 0} transitive importer(s).`;
	return {
		rootNodes: matchedNodes,
		traversalNodes: traversal.nodes,
		impactTiers: tiers,
		summary
	};
}
//#endregion
//#region src/analytics/metrics.ts
/**
* Computes architectural metrics across all indexed modules and symbols.
* @param graph - Populated graph store
*/
function analyzeProjectMetrics(graph) {
	return graph.calculateMetrics();
}
/**
* Encapsulates architecture metrics into a standard CodeGraphResult.
*/
function buildMetricsResult(graph, target) {
	const metrics = analyzeProjectMetrics(graph);
	const rootNodes = target ? graph.findNodes(target) : [];
	const summary = `Evaluated ${metrics.totalFiles} file(s), ${metrics.totalSymbols} symbol(s), and ${metrics.totalEdges} relation(s). Average instability: ${metrics.averageInstability}.`;
	return {
		target: target || "workspace",
		action: "metrics",
		rootNodes,
		nodes: [],
		edges: [],
		summary,
		metrics
	};
}
//#endregion
//#region src/analytics/pathfinding.ts
/**
* Explores and computes the shortest invocation path from source node to target node.
*/
function buildPathfindingResult(graph, fromQuery, toQuery, maxHops = 10) {
	const fromNodes = graph.findNodes(fromQuery);
	const toNodes = graph.findNodes(toQuery);
	if (fromNodes.length === 0 || toNodes.length === 0) {
		const missing = fromNodes.length === 0 ? `'${fromQuery}'` : `'${toQuery}'`;
		return {
			target: `${fromQuery} -> ${toQuery}`,
			action: "path",
			rootNodes: fromNodes,
			nodes: [],
			edges: [],
			summary: `Pathfinding failed: Node ${missing} could not be found in the index.`
		};
	}
	const fromNode = fromNodes[0];
	const toNode = toNodes[0];
	if (fromNode.id === toNode.id) return {
		target: `${fromNode.name} -> ${toNode.name}`,
		action: "path",
		rootNodes: [fromNode],
		nodes: [fromNode],
		edges: [],
		summary: `Source and target are the same node: \`${fromNode.name}\`.`,
		pathfinding: {
			fromNode,
			toNode,
			path: [fromNode.id],
			edges: [],
			hops: [`0 hops: ${fromNode.name}`],
			isFound: true
		}
	};
	const queue = [{
		nodeId: fromNode.id,
		path: [fromNode.id],
		edges: []
	}];
	const visited = /* @__PURE__ */ new Set([fromNode.id]);
	let foundPath = null;
	while (queue.length > 0) {
		const current = queue.shift();
		if (current.path.length - 1 >= maxHops) continue;
		const outEdges = graph.getOutboundEdges(current.nodeId);
		for (const edge of outEdges) {
			if (edge.to === toNode.id) {
				foundPath = {
					path: [...current.path, edge.to],
					edges: [...current.edges, edge]
				};
				break;
			}
			if (!visited.has(edge.to)) {
				visited.add(edge.to);
				queue.push({
					nodeId: edge.to,
					path: [...current.path, edge.to],
					edges: [...current.edges, edge]
				});
			}
		}
		if (foundPath) break;
	}
	if (!foundPath) return {
		target: `${fromNode.name} -> ${toNode.name}`,
		action: "path",
		rootNodes: [fromNode],
		nodes: [fromNode, toNode],
		edges: [],
		summary: `No connecting path found from \`${fromNode.name}\` to \`${toNode.name}\` within ${maxHops} hops.`,
		pathfinding: {
			fromNode,
			toNode,
			path: [],
			edges: [],
			hops: [],
			isFound: false
		}
	};
	const pathNodes = [];
	const hops = [];
	for (let i = 0; i < foundPath.path.length; i++) {
		const nId = foundPath.path[i];
		const node = graph.getNode(nId);
		if (node) pathNodes.push(node);
	}
	for (let i = 0; i < foundPath.edges.length; i++) {
		const edge = foundPath.edges[i];
		const fromN = graph.getNode(edge.from)?.name || edge.from;
		const toN = graph.getNode(edge.to)?.name || edge.to;
		hops.push(`Step ${i + 1}: \`${fromN}\` --[${edge.relation}]--> \`${toN}\``);
	}
	const pathResult = {
		fromNode,
		toNode,
		path: foundPath.path,
		edges: foundPath.edges,
		hops,
		isFound: true
	};
	return {
		target: `${fromNode.name} -> ${toNode.name}`,
		action: "path",
		rootNodes: [fromNode],
		nodes: pathNodes,
		edges: foundPath.edges,
		summary: `Found shortest path between \`${fromNode.name}\` and \`${toNode.name}\` in ${foundPath.edges.length} hop(s).`,
		pathfinding: pathResult
	};
}
//#endregion
//#region src/analytics/slicing.ts
/**
* Finds domain seed nodes by exact match or fuzzy path/name inclusion.
*/
function findDomainSeedNodes(graph, domainQuery) {
	const exact = graph.findNodes(domainQuery);
	if (exact.length > 0) return exact;
	const q = domainQuery.trim().toLowerCase();
	if (!q) return [];
	const matches = [];
	for (const node of graph.getAllNodes()) {
		const p = node.filePath.toLowerCase();
		const n = node.name.toLowerCase();
		const id = node.id.toLowerCase();
		if (p.includes(`/${q}/`) || p.includes(`/${q}.`) || p.startsWith(`${q}/`) || p.includes(q) || n.includes(q) || id.includes(q)) matches.push(node);
	}
	return matches;
}
/**
* Extracts a high-cohesion architectural domain slice around seed query nodes.
*/
function buildSliceResult(graph, domainQuery, maxHops = 2) {
	const seedNodes = findDomainSeedNodes(graph, domainQuery);
	if (seedNodes.length === 0) return {
		target: domainQuery,
		action: "slice",
		rootNodes: [],
		nodes: [],
		edges: [],
		summary: `No matching domain seeds found for query '${domainQuery}'.`
	};
	const seedIds = seedNodes.map((n) => n.id);
	const traversal = graph.traverse(seedIds, "both", maxHops);
	const slicedNodeIds = new Set(traversal.nodes.map((n) => n.id));
	const slicedNodes = traversal.nodes;
	const internalEdges = [];
	const boundaryOutgoingEdges = [];
	for (const node of slicedNodes) {
		const outEdges = graph.getOutboundEdges(node.id);
		for (const edge of outEdges) if (slicedNodeIds.has(edge.to)) internalEdges.push(edge);
		else boundaryOutgoingEdges.push(edge);
	}
	const totalEdges = internalEdges.length + boundaryOutgoingEdges.length;
	const cohesionScore = totalEdges > 0 ? internalEdges.length / totalEdges : 1;
	const sliceResult = {
		domainSeed: domainQuery,
		cohesionScore: Number(cohesionScore.toFixed(2)),
		slicedNodes,
		internalEdges,
		boundaryOutgoingEdges
	};
	const summary = `Domain slice for '${domainQuery}' extracted ${slicedNodes.length} node(s) with ${(cohesionScore * 100).toFixed(1)}% internal cohesion score (${internalEdges.length} internal edges, ${boundaryOutgoingEdges.length} boundary dependencies).`;
	return {
		target: domainQuery,
		action: "slice",
		rootNodes: seedNodes.slice(0, 10),
		nodes: slicedNodes,
		edges: internalEdges,
		summary,
		sliceResult
	};
}
//#endregion
//#region src/render/mermaid.ts
/**
* Generates a Mermaid flowchart string from graph nodes and edges.
* @param nodes - Nodes to render in diagram
* @param edges - Edges connecting nodes
* @param maxNodes - Max nodes to render before skipping diagram (default: 25)
*/
function generateMermaidDiagram(nodes, edges, maxNodes = 25) {
	if (nodes.length === 0 || edges.length === 0 || nodes.length > maxNodes) return null;
	const lines = ["```mermaid", "graph TD"];
	const nodeIdMap = /* @__PURE__ */ new Map();
	let counter = 1;
	for (const node of nodes) {
		const alias = `N${counter++}`;
		nodeIdMap.set(node.id, alias);
		const label = sanitizeLabel(node.name || node.filePath);
		lines.push(`  ${alias}["${label}"]`);
	}
	const renderedEdges = /* @__PURE__ */ new Set();
	for (const edge of edges) {
		if (edge.relation === "contains") continue;
		const fromAlias = nodeIdMap.get(edge.from);
		const toAlias = nodeIdMap.get(edge.to);
		if (fromAlias && toAlias && fromAlias !== toAlias) {
			const edgeKey = `${fromAlias}->${toAlias}:${edge.relation}`;
			if (!renderedEdges.has(edgeKey)) {
				renderedEdges.add(edgeKey);
				const relLabel = sanitizeLabel(edge.relation);
				lines.push(`  ${fromAlias} -->|${relLabel}| ${toAlias}`);
			}
		}
	}
	if (renderedEdges.size === 0) return null;
	lines.push("```");
	return lines.join("\n");
}
function sanitizeLabel(text) {
	return text.replace(/"/g, "'").replace(/[<>]/g, "");
}
//#endregion
//#region src/render/markdown.ts
const MAX_RENDER_NODES = 50;
const TRUNCATE_TOP_K = 30;
/**
* Formats a CodeGraphResult into structured, compact markdown for the model response.
* @param result - The graph query result.
* @returns Human and model-readable markdown summary.
*/
function formatGraphMarkdown(result) {
	if (result.action === "circular") return formatCircularMarkdown(result);
	if (result.action === "metrics") return formatMetricsMarkdown(result);
	if (result.action === "impact" && result.impactTiers) return formatImpactMarkdown(result);
	if (result.action === "path") return formatPathMarkdown(result);
	if (result.action === "unused" && result.deadCode) return formatUnusedMarkdown(result);
	if (result.action === "lint") return formatLintMarkdown(result);
	if (result.action === "diff_impact" && result.diffImpact) return formatDiffImpactMarkdown(result);
	if (result.action === "slice" && result.sliceResult) return formatSliceMarkdown(result);
	if (result.action === "api_contracts" && result.apiContracts) return formatApiContractsMarkdown(result);
	const lines = [
		`### Lens: ${result.action} for \`${result.target}\``,
		`*Found ${result.nodes.length} connected node(s) and ${result.edges.length} relationship(s).*`,
		""
	];
	if (result.rootNodes.length > 0) {
		lines.push("**Root Node(s):**");
		for (const root of result.rootNodes) lines.push(`- **[${root.kind}]** \`${root.name}\` (${root.filePath}${root.line ? `:${root.line}` : ""})`);
		lines.push("");
	}
	if (result.nodes.length > 0) {
		lines.push("**Connected Symbols / Files:**");
		const displayNodes = result.nodes.length > MAX_RENDER_NODES ? result.nodes.slice(0, TRUNCATE_TOP_K) : result.nodes;
		const groupedByFile = /* @__PURE__ */ new Map();
		for (const node of displayNodes) {
			if (!groupedByFile.has(node.filePath)) groupedByFile.set(node.filePath, []);
			groupedByFile.get(node.filePath).push(node);
		}
		for (const [filePath, nodes] of groupedByFile.entries()) {
			lines.push(`- \`${filePath}\`:`);
			for (const node of nodes) if (node.kind !== "file") lines.push(`  - [${node.kind}] \`${node.name}\`${node.line ? ` (line ${node.line})` : ""}`);
		}
		if (result.nodes.length > MAX_RENDER_NODES) {
			const omitted = result.nodes.length - TRUNCATE_TOP_K;
			lines.push(`- *... and ${omitted} more nodes omitted for brevity.*`);
		}
		lines.push("");
	}
	if (result.edges.length > 0) {
		lines.push("**Relationships & Calls:**");
		const displayEdges = result.edges.length > MAX_RENDER_NODES ? result.edges.slice(0, TRUNCATE_TOP_K) : result.edges;
		for (const edge of displayEdges) lines.push(`- \`${edge.from}\` --[${edge.relation}]--> \`${edge.to}\``);
		if (result.edges.length > MAX_RENDER_NODES) {
			const omitted = result.edges.length - TRUNCATE_TOP_K;
			lines.push(`- *... and ${omitted} more relationships omitted for brevity.*`);
		}
		lines.push("");
	}
	if (result.summary) lines.push(`> **Summary**: ${result.summary}`);
	const mermaid = generateMermaidDiagram(result.nodes, result.edges, 25);
	if (mermaid) lines.push("", "#### Visual Topology", mermaid);
	return lines.join("\n");
}
function formatDiffImpactMarkdown(result) {
	const d = result.diffImpact;
	const lines = [
		`### Lens: Git Diff Change Impact & Regression Matrix (\`${result.target}\`)`,
		`> ${result.summary}`,
		""
	];
	if (d.changedFiles.length > 0) {
		lines.push(`**Modified Files (${d.changedFiles.length}):**`);
		for (const f of d.changedFiles) lines.push(`- 📝 \`${f}\``);
		lines.push("");
	}
	if (d.breakingCallers.length > 0) {
		lines.push(`**Direct Breaking Upstream Callers (${d.breakingCallers.length}):**`);
		for (const c of d.breakingCallers) lines.push(`- 🔴 **[${c.kind}]** \`${c.name}\` (\`${c.filePath}${c.line ? `:${c.line}` : ""}\`)`);
		lines.push("");
	}
	if (d.affectedTestFiles.length > 0) {
		lines.push(`**🎯 Recommended Regression Test Suite (${d.affectedTestFiles.length}):**`);
		for (const t of d.affectedTestFiles) lines.push(`- 🧪 \`${t}\``);
		lines.push("");
	}
	return lines.join("\n");
}
function formatSliceMarkdown(result) {
	const s = result.sliceResult;
	const lines = [
		`### Lens: Architecture Domain Slice for \`${s.domainSeed}\``,
		`> ${result.summary}`,
		"",
		`**Cohesion Score:** **${(s.cohesionScore * 100).toFixed(1)}%** | **Internal Edges:** ${s.internalEdges.length} | **External Dependencies:** ${s.boundaryOutgoingEdges.length}`,
		"",
		`**Sliced Domain Symbols / Files (${s.slicedNodes.length}):**`
	];
	for (const n of s.slicedNodes.slice(0, 25)) lines.push(`- [${n.kind}] \`${n.name}\` (\`${n.filePath}\`)`);
	if (s.slicedNodes.length > 25) lines.push(`- *... and ${s.slicedNodes.length - 25} more domain symbols*`);
	lines.push("");
	const mermaid = generateMermaidDiagram(s.slicedNodes, s.internalEdges, 25);
	if (mermaid) lines.push("#### Domain Slice Topology", mermaid);
	return lines.join("\n");
}
function formatApiContractsMarkdown(result) {
	const a = result.apiContracts;
	const lines = [
		"### Lens: Full-Stack End-to-End API Contracts",
		`> ${result.summary}`,
		""
	];
	if (a.matchedContracts.length > 0) {
		lines.push(`**Connected Full-Stack HTTP Contracts (${a.matchedContracts.length}):**`);
		lines.push("| Method | URL Route | Frontend Client Call | Backend Server Handler |");
		lines.push("| :--- | :--- | :--- | :--- |");
		for (const c of a.matchedContracts) lines.push(`| **${c.httpMethod}** | \`${c.urlPattern}\` | \`${c.clientCallNode.filePath}:${c.clientCallNode.line}\` | \`${c.serverHandlerNode.filePath}:${c.serverHandlerNode.line}\` |`);
		lines.push("");
	}
	if (a.unmatchedClientCalls.length > 0) {
		lines.push(`**Unmatched Frontend API Calls (${a.unmatchedClientCalls.length}):**`);
		for (const c of a.unmatchedClientCalls.slice(0, 10)) lines.push(`- ⚠️ \`${c.name}\` at \`${c.filePath}:${c.line}\``);
		lines.push("");
	}
	const mermaid = generateMermaidDiagram(result.nodes, result.edges, 25);
	if (mermaid) lines.push("#### Full-Stack Contract Topology", mermaid);
	return lines.join("\n");
}
function formatPathMarkdown(result) {
	const p = result.pathfinding;
	const lines = [
		`### Lens: Call Path Explorer (\`${result.target}\`)`,
		`> ${result.summary}`,
		""
	];
	if (p && p.isFound && p.hops.length > 0) {
		lines.push("**Execution Trace / Call Chain:**");
		for (const hop of p.hops) lines.push(`- ${hop}`);
		lines.push("");
	}
	const mermaid = generateMermaidDiagram(result.nodes, result.edges, 20);
	if (mermaid) lines.push("#### Path Topology", mermaid);
	return lines.join("\n");
}
function formatUnusedMarkdown(result) {
	const d = result.deadCode;
	const lines = [
		"### Lens: Dead Code & Unreachable Symbols Audit",
		`> ${result.summary}`,
		""
	];
	if (d.orphanFiles.length > 0) {
		lines.push(`**Orphan Files (${d.orphanFiles.length}):**`);
		for (const f of d.orphanFiles) lines.push(`- 📄 \`${f.filePath}\` (no external imports)`);
		lines.push("");
	}
	if (d.unusedSymbols.length > 0) {
		lines.push(`**Unreferenced Symbols (${d.unusedSymbols.length}):**`);
		lines.push("| Kind | Symbol Name | File Location | Line |");
		lines.push("| :--- | :--- | :--- | :--- |");
		for (const sym of d.unusedSymbols.slice(0, 30)) lines.push(`| ${sym.kind} | \`${sym.name}\` | \`${sym.filePath}\` | ${sym.line ?? "-"} |`);
		if (d.unusedSymbols.length > 30) lines.push(`| ... | *${d.unusedSymbols.length - 30} more unreferenced symbols* | | |`);
		lines.push("");
	}
	return lines.join("\n");
}
function formatLintMarkdown(result) {
	const violations = result.architectureViolations ?? [];
	const lines = [
		"### Lens: Architecture Layer & Dependency Lint",
		`> ${result.summary}`,
		""
	];
	if (violations.length > 0) {
		lines.push("**Boundary Violations Detected:**");
		for (let i = 0; i < violations.length; i++) {
			const v = violations[i];
			lines.push(`#### Violation #${i + 1}: \`${v.fromNode.name}\` -> \`${v.toNode.name}\``);
			lines.push(`- **From:** \`${v.fromNode.filePath}\` (${v.fromNode.kind})`);
			lines.push(`- **To:** \`${v.toNode.filePath}\` (${v.toNode.kind})`);
			lines.push(`- **Relation:** \`${v.relation}\``);
			lines.push(`- **Reason:** 🚨 ${v.reason}`);
			lines.push("");
		}
	}
	return lines.join("\n");
}
function formatCircularMarkdown(result) {
	const cycles = result.circularCycles ?? [];
	const lines = [
		"### Lens: Circular Dependency Audit",
		`> ${result.summary}`,
		""
	];
	if (cycles.length === 0) {
		lines.push("No circular dependency cycles detected in the targeted scope.");
		return lines.join("\n");
	}
	lines.push(`**Detected Cycles (${cycles.length}):**`);
	for (let i = 0; i < cycles.length; i++) {
		const item = cycles[i];
		lines.push(`#### Cycle #${i + 1} (Length: ${item.length})`);
		const chain = item.cycle.map((id) => `\`${id}\``).join(" ➔ ");
		lines.push(`- **Chain:** ${chain}`);
		lines.push("");
	}
	const mermaid = generateMermaidDiagram(result.nodes, result.edges, 20);
	if (mermaid) lines.push("#### Circular Topology", mermaid);
	return lines.join("\n");
}
function formatMetricsMarkdown(result) {
	const m = result.metrics;
	if (!m) return result.summary;
	const lines = [
		"### Lens: Architecture Health & Coupling Metrics",
		`> Indexed **${m.totalFiles} files**, **${m.totalSymbols} symbols**, and **${m.totalEdges} relationships**. Average module instability: **${(m.averageInstability * 100).toFixed(1)}%**.`,
		""
	];
	if (m.topHubs.length > 0) {
		lines.push("**Top Centrality Hubs (God Classes & Core Symbols):**");
		lines.push("| Rank | Kind | Symbol / File | Total Degree | Inbound (Ca) | Outbound (Ce) |");
		lines.push("| :--- | :--- | :--- | :--- | :--- | :--- |");
		m.topHubs.slice(0, 10).forEach((hub, idx) => {
			lines.push(`| #${idx + 1} | ${hub.kind} | \`${hub.name}\` | **${hub.degree}** | ${hub.inboundDegree} | ${hub.outboundDegree} |`);
		});
		lines.push("");
	}
	if (m.modules.length > 0) {
		lines.push("**Module Coupling & Fragility Matrix:**");
		lines.push("| Module File | Afferent (Ca) | Efferent (Ce) | Instability (I) | Assessment |");
		lines.push("| :--- | :--- | :--- | :--- | :--- |");
		m.modules.slice(0, 15).forEach((mod) => {
			const assess = mod.instability === 0 ? "🛡 Very Stable" : mod.instability >= .8 ? "⚠️ Fragile" : "⚖ Balanced";
			lines.push(`| \`${mod.filePath}\` | ${mod.afferentCoupling} | ${mod.efferentCoupling} | ${(mod.instability * 100).toFixed(0)}% | ${assess} |`);
		});
		lines.push("");
	}
	return lines.join("\n");
}
function formatImpactMarkdown(result) {
	const tiers = result.impactTiers;
	const lines = [
		`### Lens: Refactoring Impact & Blast Radius for \`${result.target}\``,
		`> ${result.summary}`,
		"",
		`**Target Node:** [${tiers.targetNode.kind}] \`${tiers.targetNode.name}\` (${tiers.targetNode.filePath}${tiers.targetNode.line ? `:${tiers.targetNode.line}` : ""})`,
		""
	];
	if (tiers.directBreaking.length > 0) {
		lines.push(`#### 🔴 Tier 0: Direct Breaking (${tiers.directBreaking.length})`);
		for (const n of tiers.directBreaking) lines.push(`- **[${n.kind}]** \`${n.name}\` (${n.filePath}${n.line ? `:${n.line}` : ""})`);
		lines.push("");
	}
	if (tiers.internalCascading.length > 0) {
		lines.push(`#### 🟡 Tier 1: Internal Cascading (${tiers.internalCascading.length})`);
		for (const n of tiers.internalCascading) lines.push(`- **[${n.kind}]** \`${n.name}\` (${n.filePath}${n.line ? `:${n.line}` : ""})`);
		lines.push("");
	}
	if (tiers.transitiveImporters.length > 0) {
		lines.push(`#### 🔵 Tier 2: Transitive Importers (${tiers.transitiveImporters.length})`);
		for (const n of tiers.transitiveImporters) lines.push(`- **[${n.kind}]** \`${n.name}\` (${n.filePath})`);
		lines.push("");
	}
	const mermaid = generateMermaidDiagram(result.nodes, result.edges, 25);
	if (mermaid) lines.push("#### Impact Topology Flowchart", mermaid);
	return lines.join("\n");
}
//#endregion
//#region src/render/presenter.ts
/**
* Pure presenter for the tool-call pending card.
* @param args - Tool invocation arguments.
*/
function presentLensCall(args) {
	const targetLabel = args.target ? ` on ${args.target}` : "";
	return {
		card: "generic",
		title: `Lens: ${args.action}${targetLabel}`,
		kind: "search",
		...args.target && args.target.includes("/") ? { locations: [{ path: args.target }] } : {}
	};
}
/**
* Pure presenter for the completed tool result card.
* @param args - Tool invocation arguments.
* @param executionResult - Result envelope containing content and error state.
*/
function presentLensResult(args, executionResult) {
	const targetLabel = args.target ? ` (${args.target})` : "";
	return {
		card: "generic",
		title: executionResult.isError ? `Lens query failed` : `Lens: ${args.action}${targetLabel}`
	};
}
//#endregion
//#region src/trace/payload.ts
/** Live trace. `?once=1` returns one JSON snapshot; otherwise the body is an SSE stream. */
const LENS_TRACE_PATH = "/api/lens/trace";
/** `POST` a correction for one trace record. */
const LENS_TRACE_CORRECTION_PATH = "/api/lens/trace/corrections";
function isRecord$2(value) {
	return typeof value === "object" && value !== null;
}
function isFact(value) {
	if (!isRecord$2(value)) return false;
	return (value.op === "add" || value.op === "remove") && (value.relation === "calls" || value.relation === "imports") && typeof value.from === "string" && typeof value.to === "string";
}
/**
* Last graph fact for each relation and endpoint pair wins.
* @param corrections - corrections in arrival order.
* @returns the facts the graph overlay should apply.
*/
function graphFacts(corrections) {
	const facts = /* @__PURE__ */ new Map();
	for (const correction of corrections) {
		if (!correction.graph) continue;
		const fact = correction.graph;
		facts.set(`${fact.relation}\0${fact.from}\0${fact.to}`, fact);
	}
	return [...facts.values()];
}
function cleanEndpoint(value) {
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > 500) return void 0;
	return trimmed;
}
/**
* Parse a correction posted by the page.
* @param value - request JSON.
* @returns the input, or an error message naming the field that failed.
*/
function parseCorrectionInput(value) {
	if (!isRecord$2(value)) return { error: "Correction body must be a JSON object." };
	if (typeof value.recordId !== "string" || value.recordId.trim().length === 0) return { error: "Correction \"recordId\" is required." };
	if (typeof value.text !== "string" || value.text.trim().length === 0) return { error: "Correction \"text\" is required." };
	if (value.text.trim().length > 8e3) return { error: "Correction \"text\" is longer than 8000 characters." };
	const input = {
		recordId: value.recordId,
		text: value.text.trim()
	};
	if (value.graph === void 0) return input;
	if (!isFact(value.graph)) return { error: "Correction \"graph\" must name an add or remove of a calls or imports edge." };
	const from = cleanEndpoint(value.graph.from);
	const to = cleanEndpoint(value.graph.to);
	if (from === void 0 || to === void 0) return { error: "Correction graph endpoints must be 1 to 500 characters." };
	if (from === to) return { error: "Correction graph endpoints must be different." };
	input.graph = {
		op: value.graph.op,
		relation: value.graph.relation,
		from,
		to
	};
	return input;
}
//#endregion
//#region src/trace/fold.ts
/**
* Fold host session events and live assistant frames into a trace.
* Durable facts come from `session/event`. Tokens that are still streaming
* come from `agent/assistant-stream` and are replaced when the matching
* assistant message is committed.
* @module @trench-xinxin/dsh-tool-lens/trace/fold
*/
const MAX_RECORDS = 400;
const MAX_TEXT = 8e3;
/**
* Empty trace.
* @returns a state with no records and no corrections.
*/
function emptyTrace() {
	return {
		records: [],
		attempts: {},
		corrections: [],
		aliases: {},
		revision: 0,
		nextCorrection: 1,
		seen: /* @__PURE__ */ new Set(),
		cursor: {}
	};
}
/**
* Install corrections loaded from disk.
* @param state - current trace.
* @param corrections - persisted corrections, oldest first.
* @returns the trace that will serve those corrections.
*/
function withCorrections(state, corrections) {
	let max = 0;
	for (const correction of corrections) {
		const match = /^c(\d+)$/.exec(correction.id);
		if (match?.[1]) max = Math.max(max, Number(match[1]));
	}
	return {
		...state,
		corrections: [...corrections],
		nextCorrection: max + 1
	};
}
/**
* Payload the page renders.
* @param state - folded trace.
* @returns records with correction text applied, and the graph facts those corrections assert.
*/
function toPayload(state) {
	const corrections = new Map(state.corrections.map((correction) => [correction.recordId, correction]));
	return {
		revision: state.revision,
		records: state.records.map((record) => {
			const correction = corrections.get(record.id);
			const wire = toWire(record);
			const supersedes = Object.entries(state.aliases).filter(([, to]) => to === record.id).map(([from]) => from);
			const withHistory = supersedes.length > 0 ? {
				...wire,
				supersedes
			} : wire;
			return correction ? {
				...withHistory,
				correctedText: correction.text
			} : withHistory;
		}),
		overlay: graphFacts(state.corrections)
	};
}
/**
* Fold one committed session event.
* Unknown event types leave the state unchanged. A repeated sequence number is ignored.
* @param state - current trace.
* @param sessionId - session that owns the event.
* @param event - one `session/event` payload (`type`, `seq`, `data`).
* @returns the next trace. The same reference means nothing new was recorded.
*/
function ingestSessionEvent(state, sessionId, event) {
	if (!isRecord$1(event) || typeof event.type !== "string") return state;
	const seq = typeof event.seq === "number" && Number.isFinite(event.seq) ? event.seq : void 0;
	if (seq !== void 0 && state.seen.has(seenKey(sessionId, seq))) return state;
	const data = event.data;
	switch (event.type) {
		case "turn/start": return note(state, sessionId, seq, { cursor: {
			...state.cursor,
			turn: numberField(data, "turn")
		} });
		case "step/start": return note(state, sessionId, seq, { cursor: {
			turn: numberField(data, "turn"),
			step: numberField(data, "step")
		} });
		case "user/message": return note(state, sessionId, seq, put(state, queryRecord(sessionId, seq, data, state.cursor)));
		case "assistant/message": return note(state, sessionId, seq, settleAssistant(state, sessionId, seq, data));
		case "tool/call": return note(state, sessionId, seq, settleToolCall(state, sessionId, seq, data));
		case "tool/result": return note(state, sessionId, seq, settleToolResult(state, sessionId, seq, data));
		default: return state;
	}
}
/**
* Fold one live `agent/assistant-stream` frame.
* @param state - current trace.
* @param sessionId - session whose agent is streaming.
* @param frame - a start, chunk, or end frame.
* @returns the next trace. The same reference means the frame carried no visible change.
*/
function ingestAssistantFrame(state, sessionId, frame) {
	if (!isRecord$1(frame) || typeof frame.attemptId !== "string" || frame.attemptId.length === 0) return state;
	const key = attemptKey(sessionId, frame.attemptId);
	if (frame.type === "start") {
		if (state.attempts[key]) return state;
		const attempt = {
			turn: numberField(frame, "turn") ?? state.cursor.turn ?? 0,
			step: numberField(frame, "step") ?? state.cursor.step ?? 0,
			reasoning: "",
			text: "",
			tools: []
		};
		return {
			...state,
			attempts: {
				...state.attempts,
				[key]: attempt
			}
		};
	}
	const current = state.attempts[key];
	if (!current) return state;
	if (frame.type === "end") return publishAttempt(state, sessionId, frame.attemptId, current, "settled");
	if (frame.type !== "chunk" || !isRecord$1(frame.chunk)) return state;
	const attempt = applyChunk(current, frame.chunk);
	if (attempt === current) return state;
	return publishAttempt({
		...state,
		attempts: {
			...state.attempts,
			[key]: attempt
		}
	}, sessionId, frame.attemptId, attempt, "live");
}
/**
* Record a correction against one row.
* @param state - current trace.
* @param input - posted JSON.
* @param now - unix milliseconds stored on the correction.
* @returns the next trace, or an error message when the body or the row is unusable.
*/
function ingestCorrection(state, input, now) {
	const parsed = parseCorrectionInput(input);
	if ("error" in parsed) return parsed;
	const recordId = resolveAlias(state.aliases, parsed.recordId);
	if (!state.records.some((record) => record.id === recordId)) return { error: "That trace record is no longer on the page." };
	const priors = state.corrections.filter((item) => resolveAlias(state.aliases, item.recordId) === recordId);
	if (!parsed.graph) {
		if (priors.length === 0) return commit(state, {
			corrections: state.corrections.concat({
				id: `c${state.nextCorrection}`,
				recordId,
				text: parsed.text,
				at: now
			}),
			nextCorrection: state.nextCorrection + 1
		});
		const last = priors[priors.length - 1];
		return commit(state, { corrections: state.corrections.map((item) => {
			if (!priors.includes(item)) return item;
			const moved = item.recordId === recordId ? item : {
				...item,
				recordId
			};
			return item === last ? {
				...moved,
				text: parsed.text,
				at: now
			} : moved;
		}) });
	}
	const correction = {
		id: `c${state.nextCorrection}`,
		recordId,
		text: parsed.text,
		graph: parsed.graph,
		at: now
	};
	const factKey = `${parsed.graph.relation}\0${parsed.graph.from}\0${parsed.graph.to}`;
	return commit(state, {
		corrections: state.corrections.flatMap((item) => {
			if (!priors.includes(item)) return [item];
			if (!item.graph) return [];
			const fact = item.graph;
			if (`${fact.relation}\0${fact.from}\0${fact.to}` === factKey) return [];
			return [item.recordId === recordId ? item : {
				...item,
				recordId
			}];
		}).concat(correction),
		nextCorrection: state.nextCorrection + 1
	});
}
function settleAssistant(state, sessionId, seq, data) {
	const turn = numberField(data, "turn");
	const step = numberField(data, "step");
	const message = isRecord$1(data) ? data.message : void 0;
	const reasoning = clip(textOf(message, "reasoning"));
	const reply = clip(textOf(message, "text"));
	const live = state.records.filter((record) => record.attemptId !== void 0 && record.sessionId === sessionId && record.turn === turn && record.step === step && (record.kind === "thought" || record.kind === "reply"));
	if (live.length === 0 && reasoning.length === 0 && reply.length === 0) return {};
	const created = [];
	let corrections = state.corrections;
	let aliases = state.aliases;
	const attempts = { ...state.attempts };
	for (const [key, attempt] of Object.entries(attempts)) if (key.startsWith(`${sessionId}\0`) && attempt.turn === turn && attempt.step === step) delete attempts[key];
	if (reasoning.length > 0 && seq !== void 0) {
		const id = `${sessionId}:${seq}:thought`;
		const carried = carryRows(aliases, corrections, live.filter((record) => record.kind === "thought"), id);
		aliases = carried.aliases;
		corrections = carried.corrections;
		created.push({
			id,
			kind: "thought",
			status: "settled",
			title: "Thought",
			text: reasoning,
			sessionId,
			turn,
			step
		});
	}
	if (reply.length > 0 && seq !== void 0) {
		const id = `${sessionId}:${seq}:reply`;
		const carried = carryRows(aliases, corrections, live.filter((record) => record.kind === "reply"), id);
		aliases = carried.aliases;
		corrections = carried.corrections;
		created.push({
			id,
			kind: "reply",
			status: "settled",
			title: "Reply",
			text: reply,
			sessionId,
			turn,
			step
		});
	}
	return {
		records: cap(insertCreated(state.records, live, created)),
		corrections,
		aliases,
		attempts
	};
}
function settleToolCall(state, sessionId, seq, data) {
	if (seq === void 0) return {};
	const callId = stringField(data, "callId");
	const name = stringField(data, "name") || "tool";
	const args = clip(stringField(data, "arguments"));
	const id = `${sessionId}:${seq}:tool`;
	const live = state.records.filter((record) => record.kind === "tool" && record.attemptId !== void 0 && record.sessionId === sessionId && record.callId === callId);
	const records = upsertRecord(state.records.filter((record) => !live.includes(record)), {
		id,
		kind: "tool",
		status: "settled",
		title: name,
		text: args.length > 0 ? args : "(no arguments)",
		sessionId,
		turn: numberField(data, "turn"),
		step: numberField(data, "step"),
		toolName: name,
		...callId ? { callId } : {}
	});
	const carried = carryRows(state.aliases, state.corrections, live, id);
	return {
		records: cap(records),
		corrections: carried.corrections,
		aliases: carried.aliases,
		attempts: stripAttemptTool(state, sessionId, callId)
	};
}
function stripAttemptTool(state, sessionId, callId) {
	if (callId.length === 0) return state.attempts;
	let changed = false;
	const attempts = { ...state.attempts };
	for (const [key, attempt] of Object.entries(attempts)) {
		if (!key.startsWith(`${sessionId}\0`) || !attempt.tools.some((tool) => tool.id === callId)) continue;
		attempts[key] = {
			...attempt,
			tools: attempt.tools.filter((tool) => tool.id !== callId)
		};
		changed = true;
	}
	return changed ? attempts : state.attempts;
}
function settleToolResult(state, sessionId, seq, data) {
	const message = isRecord$1(data) ? data.message : void 0;
	const callId = isRecord$1(message) && typeof message.toolCallId === "string" ? message.toolCallId : "";
	const isError = isRecord$1(message) && message.isError === true;
	const body = clip(textOf(message, "text") || (isRecord$1(data) && isRecord$1(data.error) && typeof data.error.reason === "string" ? data.error.reason : ""));
	const line = `${isError ? "Error" : "Result"}: ${body.length > 0 ? body : "(empty)"}`;
	const match = callId ? state.records.find((record) => record.kind === "tool" && record.sessionId === sessionId && record.callId === callId) : void 0;
	if (match) {
		if (match.text.includes(line)) return {};
		return { records: state.records.map((record) => record === match ? {
			...record,
			text: clip(`${record.text}\n\n${line}`)
		} : record) };
	}
	if (seq === void 0) return {};
	return { records: cap(upsertRecord(state.records, {
		id: `${sessionId}:${seq}:tool`,
		kind: "tool",
		status: "settled",
		title: "tool",
		text: line,
		sessionId,
		turn: numberField(data, "turn"),
		step: numberField(data, "step"),
		...callId ? { callId } : {}
	})) };
}
function queryRecord(sessionId, seq, data, cursor) {
	if (seq === void 0) return void 0;
	const text = clip(textOf(data, "text"));
	const shown = text.length > 0 ? text : "(no text)";
	const firstLine = shown.split("\n")[0] ?? "Query";
	return {
		id: `${sessionId}:${seq}:query`,
		kind: "query",
		status: "settled",
		title: clip(firstLine, 80),
		text: shown,
		sessionId,
		...cursor.turn !== void 0 ? { turn: cursor.turn } : {},
		...cursor.step !== void 0 ? { step: cursor.step } : {}
	};
}
function publishAttempt(state, sessionId, attemptId, attempt, status) {
	const desired = [];
	if (attempt.reasoning.length > 0) desired.push({
		id: `${sessionId}:attempt:${attemptId}:thought`,
		kind: "thought",
		status,
		title: "Thought",
		text: clip(attempt.reasoning),
		sessionId,
		turn: attempt.turn,
		step: attempt.step,
		attemptId
	});
	if (attempt.text.length > 0) desired.push({
		id: `${sessionId}:attempt:${attemptId}:reply`,
		kind: "reply",
		status,
		title: "Reply",
		text: clip(attempt.text),
		sessionId,
		turn: attempt.turn,
		step: attempt.step,
		attemptId
	});
	for (const tool of attempt.tools) desired.push({
		id: `${sessionId}:attempt:${attemptId}:tool:${tool.id}`,
		kind: "tool",
		status,
		title: tool.name || "tool",
		text: tool.arguments.length > 0 ? clip(tool.arguments) : "(no arguments)",
		sessionId,
		turn: attempt.turn,
		step: attempt.step,
		toolName: tool.name || "tool",
		callId: tool.id,
		attemptId
	});
	if (sameRecords(state.records.filter((record) => record.attemptId === attemptId), desired)) return state;
	return commit(state, { records: cap(replaceAttemptRecords(state.records, attemptId, desired)) });
}
function applyChunk(attempt, chunk) {
	if (chunk.type === "reasoning-delta" && typeof chunk.text === "string") return {
		...attempt,
		reasoning: attempt.reasoning + chunk.text
	};
	if (chunk.type === "text-delta" && typeof chunk.text === "string") return {
		...attempt,
		text: attempt.text + chunk.text
	};
	if (chunk.type === "tool-call-delta" && typeof chunk.id === "string") return {
		...attempt,
		tools: mergeTool(attempt.tools, chunk.id, stringField(chunk, "name"), stringField(chunk, "argumentsDelta"), true)
	};
	if (chunk.type === "block-end" && isRecord$1(chunk.block)) {
		const block = chunk.block;
		if (block.type === "reasoning" && typeof block.text === "string" && block.text.length >= attempt.reasoning.length) return {
			...attempt,
			reasoning: block.text
		};
		if (block.type === "text" && typeof block.text === "string" && block.text.length >= attempt.text.length) return {
			...attempt,
			text: block.text
		};
		if (block.type === "tool-call" && typeof block.id === "string") return {
			...attempt,
			tools: mergeTool(attempt.tools, block.id, stringField(block, "name"), stringField(block, "arguments"), false)
		};
	}
	return attempt;
}
function mergeTool(tools, id, name, delta, append) {
	if (!tools.find((tool) => tool.id === id)) return tools.concat({
		id,
		name: name || "tool",
		arguments: delta
	});
	return tools.map((tool) => tool.id === id ? {
		id,
		name: name || tool.name,
		arguments: append ? tool.arguments + delta : delta || tool.arguments
	} : tool);
}
function put(state, record) {
	if (!record) return {};
	return { records: cap(upsertRecord(state.records, record)) };
}
function note(state, sessionId, seq, patch) {
	const seen = seq === void 0 ? state.seen : new Set(state.seen).add(seenKey(sessionId, seq));
	const records = patch.records ?? state.records;
	const corrections = patch.corrections ?? state.corrections;
	const changed = records !== state.records || corrections !== state.corrections;
	return {
		...state,
		...patch,
		seen,
		revision: changed ? state.revision + 1 : state.revision
	};
}
function commit(state, patch) {
	return {
		...state,
		...patch,
		revision: state.revision + 1
	};
}
function carryRows(aliases, corrections, rows, toId) {
	let nextAliases = aliases;
	let nextCorrections = corrections;
	for (const row of rows) {
		nextAliases = rememberAlias(nextAliases, row.id, toId);
		nextCorrections = nextCorrections.map((correction) => correction.recordId === row.id ? {
			...correction,
			recordId: toId
		} : correction);
	}
	return {
		aliases: nextAliases,
		corrections: nextCorrections
	};
}
function rememberAlias(aliases, fromId, toId) {
	if (fromId === toId) return aliases;
	const next = {
		...aliases,
		[fromId]: toId
	};
	for (const key of Object.keys(next)) if (key !== toId && next[key] === fromId) next[key] = toId;
	return next;
}
function resolveAlias(aliases, id) {
	const seen = /* @__PURE__ */ new Set();
	let current = id;
	while (aliases[current] && !seen.has(current)) {
		seen.add(current);
		current = aliases[current] ?? current;
	}
	return current;
}
function upsertRecord(records, record) {
	const index = records.findIndex((item) => item.id === record.id);
	if (index === -1) return records.concat(record);
	const next = records.slice();
	next[index] = record;
	return next;
}
function insertCreated(records, live, created) {
	const rest = records.filter((record) => !live.includes(record));
	const index = records.findIndex((record) => live.includes(record));
	if (index === -1) return rest.concat(created);
	let before = 0;
	for (let cursor = 0; cursor < index; cursor += 1) if (!live.includes(records[cursor])) before += 1;
	return rest.slice(0, before).concat(created, rest.slice(before));
}
function replaceAttemptRecords(records, attemptId, desired) {
	const index = records.findIndex((record) => record.attemptId === attemptId);
	const rest = records.filter((record) => record.attemptId !== attemptId);
	if (index === -1) return rest.concat(desired);
	let before = 0;
	for (let cursor = 0; cursor < index; cursor += 1) if (records[cursor]?.attemptId !== attemptId) before += 1;
	return rest.slice(0, before).concat(desired, rest.slice(before));
}
function sameRecords(left, right) {
	if (left.length !== right.length) return false;
	return left.every((record, index) => {
		const other = right[index];
		return other !== void 0 && record.id === other.id && record.kind === other.kind && record.status === other.status && record.title === other.title && record.text === other.text && record.callId === other.callId;
	});
}
function cap(records) {
	return records.length <= MAX_RECORDS ? records : records.slice(records.length - MAX_RECORDS);
}
function toWire(record) {
	return {
		id: record.id,
		kind: record.kind,
		status: record.status,
		title: record.title,
		text: record.text,
		sessionId: record.sessionId,
		...record.turn !== void 0 ? { turn: record.turn } : {},
		...record.step !== void 0 ? { step: record.step } : {},
		...record.toolName !== void 0 ? { toolName: record.toolName } : {},
		...record.callId !== void 0 ? { callId: record.callId } : {},
		...record.correctedText !== void 0 ? { correctedText: record.correctedText } : {}
	};
}
function textOf(message, type) {
	if (!isRecord$1(message) || !Array.isArray(message.content)) return "";
	return message.content.filter((block) => isRecord$1(block) && block.type === type && typeof block.text === "string").map((block) => block.text).join("");
}
function attemptKey(sessionId, attemptId) {
	return `${sessionId}\0${attemptId}`;
}
function seenKey(sessionId, seq) {
	return `${sessionId}:${seq}`;
}
function clip(text, max = MAX_TEXT) {
	return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
function numberField(value, key) {
	if (!isRecord$1(value)) return void 0;
	const field = value[key];
	return typeof field === "number" && Number.isFinite(field) ? field : void 0;
}
function stringField(value, key) {
	if (!isRecord$1(value)) return "";
	const field = value[key];
	return typeof field === "string" ? field : "";
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null;
}
//#endregion
//#region src/trace/hub.ts
/**
* In-memory trace plus the correction file the graph overlay reads back.
* @module @trench-xinxin/dsh-tool-lens/trace/hub
*/
/**
* Persist corrections under `<workspace>/.dsh/lens-corrections.json`.
* A missing or unreadable file starts empty. The AST index never reads this file;
* the graph route applies it as an overlay.
* @param workspaceRoot - directory whose `.dsh` folder holds the file.
* @returns a store bound to that directory.
*/
function fileCorrectionStore(workspaceRoot) {
	let cached;
	const pathFor = () => join(workspaceRoot(), ".dsh", "lens-corrections.json");
	return {
		load() {
			cached ??= readCorrections(pathFor());
			return cached.map((correction) => ({ ...correction }));
		},
		save(next) {
			cached = next.map((correction) => ({ ...correction }));
			writeCorrections(pathFor(), cached);
		}
	};
}
/**
* Session trace the Web UI reads, fed by host events.
*/
var LensTraceHub = class {
	corrections;
	state;
	listeners = /* @__PURE__ */ new Set();
	silent = false;
	/**
	* @param corrections - where a saved correction is kept.
	*/
	constructor(corrections) {
		this.corrections = corrections;
		this.state = withCorrections(emptyTrace(), corrections.load());
	}
	/** Current page payload. */
	snapshot() {
		return toPayload(this.state);
	}
	/** Graph facts currently asserted by corrections. */
	overlay() {
		return graphFacts(this.state.corrections);
	}
	/**
	* Hear every later snapshot.
	* @param listener - called with the full payload after each visible change.
	* @returns a disposer that stops delivery.
	*/
	subscribe(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}
	/**
	* Fold one committed session event and publish when the page would change.
	* @param sessionId - session that owns the event.
	* @param event - `session/event` payload.
	*/
	ingestSessionEvent(sessionId, event) {
		this.apply(ingestSessionEvent(this.state, sessionId, event));
	}
	/**
	* Fold one live assistant frame.
	* @param sessionId - session whose agent is streaming.
	* @param frame - `agent/assistant-stream` frame.
	*/
	ingestAssistantFrame(sessionId, frame) {
		this.apply(ingestAssistantFrame(this.state, sessionId, frame));
	}
	/**
	* Fold a session log without publishing until the last event.
	* @param sessionId - session that owns the log.
	* @param events - events already committed, oldest first.
	*/
	replay(sessionId, events) {
		this.silent = true;
		try {
			for (const event of events) this.ingestSessionEvent(sessionId, event);
		} finally {
			this.silent = false;
			this.emit();
		}
	}
	/**
	* Record a correction and publish the new snapshot.
	* @param input - posted JSON.
	* @param now - unix milliseconds stored on the correction.
	* @returns the snapshot, or an error message when the correction was refused.
	*/
	correct(input, now = Date.now()) {
		const next = ingestCorrection(this.state, input, now);
		if ("error" in next) return next;
		this.apply(next);
		return { payload: this.snapshot() };
	}
	apply(next) {
		if (next === this.state) return;
		if (next.corrections !== this.state.corrections) this.corrections.save(next.corrections);
		const visible = next.revision !== this.state.revision;
		this.state = next;
		if (visible && !this.silent) this.emit();
	}
	emit() {
		const payload = this.snapshot();
		for (const listener of [...this.listeners]) try {
			listener(payload);
		} catch {
			this.listeners.delete(listener);
		}
	}
};
function readCorrections(path) {
	let raw;
	try {
		raw = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	try {
		const parsed = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || !Array.isArray(parsed.corrections)) return [];
		return parsed.corrections.flatMap((item) => {
			const correction = correctionOf(item);
			return correction ? [correction] : [];
		});
	} catch {
		return [];
	}
}
function writeCorrections(path, corrections) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify({ corrections }, null, 2)}\n`, "utf8");
}
function correctionOf(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const record = value;
	if (typeof record.id !== "string" || typeof record.recordId !== "string" || typeof record.text !== "string") return void 0;
	if (typeof record.at !== "number" || !Number.isFinite(record.at)) return void 0;
	const correction = {
		id: record.id,
		recordId: record.recordId,
		text: record.text,
		at: record.at
	};
	if (record.graph === void 0) return correction;
	if (typeof record.graph !== "object" || record.graph === null) return void 0;
	const graph = record.graph;
	if (graph.op !== "add" && graph.op !== "remove" || graph.relation !== "calls" && graph.relation !== "imports") return void 0;
	if (typeof graph.from !== "string" || typeof graph.to !== "string") return void 0;
	correction.graph = {
		op: graph.op,
		relation: graph.relation,
		from: graph.from,
		to: graph.to
	};
	return correction;
}
//#endregion
//#region src/trace/route.ts
const JSON_HEADERS$1 = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store"
};
const SSE_HEADERS = {
	"content-type": "text/event-stream; charset=utf-8",
	"cache-control": "no-store",
	connection: "keep-alive"
};
const BODY_LIMIT = 32768;
/**
* Follow the host session log and the live assistant stream.
* Existing sessions are replayed once. Later commits arrive on `session/event`.
* @param ctx - plugin context. No-op when this host has neither sessions nor `on`.
* @param hub - trace that receives the events.
*/
function attachLensTrace(ctx, hub) {
	const host = ctx;
	const replay = (session) => {
		if (!session) return;
		hub.replay(sessionId(session), session.snapshotEvents?.() ?? []);
	};
	for (const session of host.sessions?.list?.() ?? []) replay(session);
	if (typeof host.on !== "function") return;
	host.on("session/created", (session) => {
		replay(session);
	});
	host.on("session/event", (session, event) => {
		hub.ingestSessionEvent(sessionId(session), event);
	});
	host.on("agent/assistant-stream", (payload) => {
		const agent = isRecord(payload) ? payload.agent : void 0;
		const session = isRecord(agent) ? agent.session : void 0;
		hub.ingestAssistantFrame(sessionId(session ?? agent), isRecord(payload) ? payload.frame : void 0);
	});
}
/**
* Answer `GET /api/lens/trace`.
* @param hub - trace to read.
* @param request - `once=1` selects one JSON snapshot; otherwise the body stays open as SSE.
* @returns the snapshot or the event stream.
*/
function serveLensTrace(hub, request) {
	if (new URL(request.url).searchParams.get("once") === "1") return Response.json(hub.snapshot(), { headers: JSON_HEADERS$1 });
	return openTraceStream(hub, request.signal);
}
/**
* Open the SSE body. The first event is the current snapshot; later events
* replace it whenever the trace changes.
* @param hub - trace to follow.
* @param signal - aborted when the client disconnects.
* @returns a `text/event-stream` response.
*/
function openTraceStream(hub, signal) {
	const encoder = new TextEncoder();
	let unsubscribe = () => {};
	const stream = new ReadableStream({
		start(controller) {
			const send = (payload) => {
				controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(payload)}\n\n`));
			};
			unsubscribe = hub.subscribe(send);
			send(hub.snapshot());
			const close = () => {
				unsubscribe();
				try {
					controller.close();
				} catch {}
			};
			if (signal.aborted) close();
			else signal.addEventListener("abort", close, { once: true });
		},
		cancel() {
			unsubscribe();
		}
	});
	return new Response(stream, { headers: SSE_HEADERS });
}
/**
* Answer `POST /api/lens/trace/corrections`.
* @param hub - trace that records the correction.
* @param request - node request whose body is the correction JSON.
* @param response - node response. The body is the new trace snapshot, or `{ error }`.
*/
async function handleLensCorrection(hub, request, response) {
	if (request.method !== "POST") {
		response.writeHead(405, {
			...JSON_HEADERS$1,
			allow: "POST"
		});
		response.end(JSON.stringify({ error: "Method must be POST." }));
		return;
	}
	let raw = "";
	try {
		raw = await readBody(request);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		response.writeHead(400, JSON_HEADERS$1);
		response.end(JSON.stringify({ error: message }));
		return;
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		response.writeHead(400, JSON_HEADERS$1);
		response.end(JSON.stringify({ error: "Correction body must be JSON." }));
		return;
	}
	try {
		const result = hub.correct(parsed);
		if ("error" in result) {
			response.writeHead(400, JSON_HEADERS$1);
			response.end(JSON.stringify({ error: result.error }));
			return;
		}
		response.writeHead(200, JSON_HEADERS$1);
		response.end(JSON.stringify(result.payload));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		response.writeHead(500, JSON_HEADERS$1);
		response.end(JSON.stringify({ error: message }));
	}
}
/**
* Register the trace stream and the correction route once the Web UI server is up.
* @param ctx - host context. No-op when this runtime has no `inject`.
* @param hub - trace the routes serve.
*/
function registerLensTraceRoute(ctx, hub) {
	const host = ctx;
	if (typeof host.inject !== "function") return;
	host.inject(["webServer"], (scoped) => {
		const server = scoped;
		server.effect?.(() => {
			const disposeStream = server.webServer?.register({
				kind: "exact",
				path: LENS_TRACE_PATH,
				resource: (request) => serveLensTrace(hub, request)
			});
			const disposeCorrection = server.webServer?.register({
				kind: "exact",
				path: LENS_TRACE_CORRECTION_PATH,
				handler: (request, response) => handleLensCorrection(hub, request, response)
			});
			return () => {
				disposeStream?.();
				disposeCorrection?.();
			};
		});
	});
}
/**
* Session id carried by a host session or agent.
* @param value - a session, an agent, or a raw id.
* @returns the id, or `session` when the host value has none.
*/
function sessionId(value) {
	if (typeof value === "string" && value.length > 0) return value;
	if (isRecord(value)) {
		if (typeof value.id === "string" && value.id.length > 0) return value.id;
		if (typeof value.id === "number" && Number.isFinite(value.id)) return String(value.id);
	}
	return "session";
}
async function readBody(request) {
	const chunks = [];
	let size = 0;
	for await (const chunk of request) {
		const buffer = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
		size += buffer.length;
		if (size > BODY_LIMIT) throw new Error("Correction body exceeds 32KB.");
		chunks.push(buffer);
	}
	return Buffer.concat(chunks).toString("utf8");
}
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
//#endregion
//#region src/trace/overlay.ts
/**
* Overlay correction facts onto one graph payload.
* @param store - indexed graph. A label attaches to a node only when the match is unique: an id wins, then a single name, then a single file path. An ambiguous label is drawn as its own overlay node.
* @param payload - graph the page would draw without corrections.
* @param facts - correction facts, last one winning for each endpoint pair.
* @returns the same payload when no fact changes this view, otherwise a copy that includes the overlay.
*/
function applyGraphOverlay(store, payload, facts) {
	const relation = payload.view === "calls" ? "calls" : "imports";
	const relevant = facts.filter((fact) => fact.relation === relation);
	if (relevant.length === 0) return payload;
	let nodes = payload.nodes.slice();
	let edges = payload.edges.slice();
	let added = 0;
	let removed = 0;
	for (const fact of relevant) {
		const from = endpoint(store, fact.from, relation);
		const to = endpoint(store, fact.to, relation);
		if (fact.op === "remove") {
			const before = edges.length;
			edges = edges.filter((edge) => !matches(edge, relation, from.ids, to.ids));
			removed += before - edges.length;
			continue;
		}
		if (!nodes.some((node) => node.id === from.node.id)) nodes = nodes.concat(from.node);
		if (!nodes.some((node) => node.id === to.node.id)) nodes = nodes.concat(to.node);
		if (edges.some((edge) => edge.from === from.node.id && edge.to === to.node.id && edge.relation === relation)) continue;
		edges = edges.concat({
			from: from.node.id,
			to: to.node.id,
			relation
		});
		added += 1;
	}
	if (added === 0 && removed === 0) return payload;
	const note = [added > 0 ? `${added} corrected ${relation} edge${added === 1 ? "" : "s"} added` : "", removed > 0 ? `${removed} removed` : ""].filter((part) => part.length > 0).join(", ");
	return {
		...payload,
		nodes,
		edges,
		summary: `${payload.summary} ${note}.`
	};
}
function endpoint(store, label, relation) {
	const match = exactNode(store, label, relation);
	const node = match ? toViewNode$1(match) : {
		id: label,
		name: label,
		kind: relation === "imports" ? "file" : "function",
		filePath: relation === "imports" ? label : "(correction)"
	};
	return {
		node,
		ids: /* @__PURE__ */ new Set([label, node.id])
	};
}
function exactNode(store, label, relation) {
	const matches = store.findNodes(label).filter((node) => node.id === label || node.name === label || node.filePath === label);
	const byId = matches.filter((node) => node.id === label);
	if (byId.length === 1) return byId[0];
	if (byId.length > 1) return void 0;
	const preferred = relation === "imports" ? matches.filter((node) => node.kind === "file" || node.kind === "component") : matches.filter((node) => node.kind !== "file" && node.kind !== "component");
	const byName = preferred.filter((node) => node.name === label);
	if (byName.length === 1) return byName[0];
	if (byName.length > 1) return void 0;
	const byPath = preferred.filter((node) => node.filePath === label);
	if (byPath.length === 1) return byPath[0];
}
function matches(edge, relation, from, to) {
	return edge.relation === relation && from.has(edge.from) && to.has(edge.to);
}
function toViewNode$1(node) {
	return {
		id: node.id,
		name: node.name,
		kind: node.kind,
		filePath: node.filePath,
		...node.line !== void 0 ? { line: node.line } : {}
	};
}
//#endregion
//#region src/view/payload.ts
/** Exact Web UI route that serves one graph snapshot. */
const LENS_GRAPH_PATH = "/api/lens/graph";
/**
* Parse a graph query string.
* @param search - URL search params.
* @returns the query, or an error message when a field is invalid.
*/
function parseLensGraphQuery(search) {
	const rawView = search.get("view");
	const view = rawView === null || rawView === "" || rawView === "dependencies" ? "dependencies" : rawView === "calls" ? "calls" : void 0;
	if (view === void 0) return { error: "Query \"view\" must be \"dependencies\" or \"calls\"." };
	const rawDepth = search.get("depth");
	let depth = 3;
	if (rawDepth !== null && rawDepth !== "") {
		const parsed = Number(rawDepth);
		if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) return { error: "Query \"depth\" must be an integer from 1 to 5." };
		depth = parsed;
	}
	const rawScope = search.get("scope");
	let scope = "overview";
	if (rawScope !== null && rawScope !== "") {
		if (rawScope !== "overview" && rawScope !== "all") return { error: "Query \"scope\" must be \"overview\" or \"all\"." };
		scope = rawScope;
	}
	return {
		view,
		target: (search.get("target") ?? "").trim(),
		depth,
		scope
	};
}
//#endregion
//#region src/view/model.ts
const FILE_KINDS = /* @__PURE__ */ new Set(["file", "component"]);
/**
* Project the indexed workspace into one view.
* @param store - indexed code graph.
* @param query - view, optional focus target, and traversal depth.
* @returns a bounded payload. `truncated` is true when nodes or call links were left out of the drawing.
*/
function projectLensGraph(store, query) {
	return query.view === "calls" ? projectCalls(store, query) : projectDependencies(store, query);
}
function projectDependencies(store, query) {
	if (!query.target) {
		const nodes = store.getAllNodes().filter((node) => FILE_KINDS.has(node.kind));
		const ids = new Set(nodes.map((node) => node.id));
		const capped = capGraph(nodes, dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === "imports" && ids.has(edge.from) && ids.has(edge.to))), 100, /* @__PURE__ */ new Set());
		return payload("dependencies", "", capped, rootsOf(capped.nodes), capped.truncated ? `Showing ${capped.nodes.length} of the workspace's modules with the most import links.` : `Workspace import graph across ${capped.nodes.length} module(s).`);
	}
	const seeds = dependencySeeds(store, query.target);
	if (seeds.length === 0) return empty("dependencies", query.target, `No file or symbol matches "${query.target}".`);
	const traversal = store.traverse(seeds.map((node) => node.id), "both", query.depth);
	const nodes = traversal.nodes.filter((node) => FILE_KINDS.has(node.kind));
	const ids = new Set(nodes.map((node) => node.id));
	const capped = capGraph(nodes, dedupeEdges(traversal.edges.filter((edge) => edge.relation === "imports" && ids.has(edge.from) && ids.has(edge.to))), 100, new Set(seeds.map((node) => node.id)));
	const summary = capped.truncated ? `Import neighborhood of "${query.target}" (showing ${capped.nodes.length} modules).` : `Import neighborhood of "${query.target}" across ${capped.nodes.length} module(s).`;
	return payload("dependencies", query.target, capped, seeds.map((node) => node.id).filter((id) => capped.nodes.some((node) => node.id === id)), summary);
}
function projectCalls(store, query) {
	if (!query.target) return query.scope === "all" ? projectEveryCall(store) : projectCallOverview(store);
	const seeds = callSeeds(store, query.target);
	if (seeds.length === 0) return empty("calls", query.target, `No symbol matches "${query.target}".`);
	const traversal = store.traverse(seeds.map((node) => node.id), "both", query.depth);
	const edges = dedupeEdges(traversal.edges.filter((edge) => edge.relation === "calls" && edge.from !== edge.to));
	const linked = new Set(seeds.map((node) => node.id));
	for (const edge of edges) {
		linked.add(edge.from);
		linked.add(edge.to);
	}
	const neighborhood = callNeighborhood(traversal.nodes.filter((node) => linked.has(node.id) && node.kind !== "file"), edges, new Set(seeds.map((node) => node.id)));
	const capped = capGraph(neighborhood.nodes, neighborhood.edges, 100, new Set(seeds.map((node) => node.id)));
	const truncated = capped.truncated || neighborhood.truncated;
	const summary = truncated ? `Call neighborhood of "${query.target}" (showing ${capped.nodes.length} symbols).` : `Call neighborhood of "${query.target}" across ${capped.nodes.length} symbol(s).`;
	return payload("calls", query.target, {
		...capped,
		truncated
	}, seeds.map((node) => node.id).filter((id) => capped.nodes.some((node) => node.id === id)), summary);
}
/** Entry points drawn on the left of the calls overview. */
const CALL_OVERVIEW_SEED_COUNT = 5;
/** Principal callees kept for each symbol in the calls overview. */
const CALL_OVERVIEW_BRANCH = 2;
/** Hops drawn past an entry point. Deeper links stay available on focus. */
const CALL_OVERVIEW_DEPTH = 1;
/** Focused calls keep the nearest symbols once the direct neighborhood is on screen. */
const FOCUS_CONTEXT_LIMIT = 24;
/** Connectors at or above this degree are drawn, but not walked through, unless focused. */
const FOCUS_BRIDGE_DEGREE = 18;
/** A signal graph denser than this is thinned to principal calls. */
const CALL_OVERVIEW_EDGE_FACTOR = 2;
/** Small signal graphs are drawn whole. Larger ones use the principal-chain budget. */
const CALL_OVERVIEW_FULL_LIMIT = 12;
/**
* Leaf names that become star-shaped sinks when many symbols call them.
* `Store.has` and `Object.keys` are the usual ones. A same-named function that
* itself calls other symbols is not a sink and stays eligible.
*/
const GENERIC_SINK_NAMES = /* @__PURE__ */ new Set([
	"has",
	"get",
	"set",
	"add",
	"delete",
	"remove",
	"clear",
	"size",
	"keys",
	"values",
	"entries",
	"forEach",
	"map",
	"filter",
	"reduce",
	"find",
	"some",
	"every",
	"flat",
	"flatMap",
	"push",
	"pop",
	"shift",
	"unshift",
	"splice",
	"slice",
	"concat",
	"includes",
	"indexOf",
	"join",
	"split",
	"trim",
	"replace",
	"match",
	"test",
	"exec",
	"search",
	"apply",
	"call",
	"bind",
	"toString",
	"valueOf",
	"toJSON",
	"then",
	"catch",
	"finally",
	"parse",
	"stringify",
	"log",
	"warn",
	"error",
	"debug",
	"info",
	"trace",
	"from",
	"of",
	"is",
	"length"
]);
/**
* Wider workspace call graph, capped by degree.
* This is the previous overview and the explicit All calls view.
* @param store - indexed code graph.
* @param limit - maximum symbols to draw.
* @returns the degree-capped call graph.
*/
function projectEveryCall(store, limit = 100) {
	const edges = dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === "calls"));
	const ids = /* @__PURE__ */ new Set();
	for (const edge of edges) {
		ids.add(edge.from);
		ids.add(edge.to);
	}
	const capped = capGraph(store.getAllNodes().filter((node) => ids.has(node.id)), edges, limit, /* @__PURE__ */ new Set());
	return payload("calls", "", capped, rootsOf(capped.nodes), capped.nodes.length === 0 ? "No symbol calls were found in this workspace." : capped.truncated ? `Showing ${capped.nodes.length} symbols with the most call links.` : `Workspace call graph across ${capped.nodes.length} symbol(s).`);
}
/**
* Default Calls workspace overview.
* Ranking by degree keeps utility sinks and draws a hairball, so the overview
* follows a handful of high-signal entry points through their principal callees
* and leaves pure utility hubs out. Focus a symbol, or `scope=all`, for the rest.
* @param store - indexed code graph.
* @returns the principal-call payload.
*/
function projectCallOverview(store) {
	const edges = dedupeEdges(store.getAllEdges().filter((edge) => edge.relation === "calls" && edge.from !== edge.to));
	const endpoints = /* @__PURE__ */ new Set();
	for (const edge of edges) {
		endpoints.add(edge.from);
		endpoints.add(edge.to);
	}
	const nodes = store.getAllNodes().filter((node) => endpoints.has(node.id));
	if (nodes.length === 0) return payload("calls", "", {
		nodes: [],
		edges: [],
		truncated: false
	}, [], "No symbol calls were found in this workspace.");
	const inbound = /* @__PURE__ */ new Map();
	const outbound = /* @__PURE__ */ new Map();
	const outgoing = /* @__PURE__ */ new Map();
	for (const node of nodes) {
		inbound.set(node.id, 0);
		outbound.set(node.id, 0);
		outgoing.set(node.id, []);
	}
	for (const edge of edges) {
		outbound.set(edge.from, (outbound.get(edge.from) ?? 0) + 1);
		inbound.set(edge.to, (inbound.get(edge.to) ?? 0) + 1);
		outgoing.get(edge.from)?.push(edge.to);
	}
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const hubIds = /* @__PURE__ */ new Set();
	for (const node of nodes) if (isUtilityHub(node.name, inbound.get(node.id) ?? 0, outbound.get(node.id) ?? 0)) hubIds.add(node.id);
	const scoreOf = /* @__PURE__ */ new Map();
	for (const node of nodes) scoreOf.set(node.id, hubIds.has(node.id) ? 0 : callSignalScore(node.name, inbound.get(node.id) ?? 0, outbound.get(node.id) ?? 0));
	const calleeCache = /* @__PURE__ */ new Map();
	const rankedCallees = (id) => {
		const cached = calleeCache.get(id);
		if (cached) return cached;
		const seen = /* @__PURE__ */ new Set();
		const callees = [];
		for (const to of outgoing.get(id) ?? []) {
			if (to === id || hubIds.has(to) || seen.has(to) || !byId.has(to)) continue;
			seen.add(to);
			callees.push(to);
		}
		callees.sort((left, right) => compareScore(scoreOf, left, right));
		calleeCache.set(id, callees);
		return callees;
	};
	const signalEdges = edges.filter((edge) => !hubIds.has(edge.from) && !hubIds.has(edge.to));
	const incident = /* @__PURE__ */ new Set();
	for (const edge of signalEdges) {
		incident.add(edge.from);
		incident.add(edge.to);
	}
	if (incident.size === 0) return utilityOverview(store);
	const signalNodes = nodes.filter((node) => incident.has(node.id));
	const dense = signalEdges.length > signalNodes.length * CALL_OVERVIEW_EDGE_FACTOR;
	if (signalNodes.length <= CALL_OVERVIEW_FULL_LIMIT && !dense) {
		const ranked = [...signalNodes].sort((left, right) => compareScore(scoreOf, left.id, right.id));
		const hidden = nodes.length !== signalNodes.length || signalEdges.length !== edges.length;
		return payload("calls", "", {
			nodes: ranked,
			edges: signalEdges,
			truncated: hidden
		}, ranked.slice(0, 1).map((node) => node.id), hidden ? principalSummary(signalNodes.length, nodes.length) : `Workspace call graph across ${signalNodes.length} symbol(s).`);
	}
	const orchestrators = signalNodes.filter((node) => rankedCallees(node.id).length > 0).sort((left, right) => compareScore(scoreOf, left.id, right.id));
	if (orchestrators.length === 0) return utilityOverview(store);
	const chosen = [];
	for (const candidate of orchestrators) {
		if (chosen.length >= CALL_OVERVIEW_SEED_COUNT) break;
		if (chosen.some((seed) => rankedCallees(seed.id).slice(0, CALL_OVERVIEW_BRANCH).includes(candidate.id))) continue;
		chosen.push(candidate);
	}
	const kept = [];
	const used = /* @__PURE__ */ new Set();
	const keptEdges = [];
	const seenEdges = /* @__PURE__ */ new Set();
	const queue = [];
	const expanded = /* @__PURE__ */ new Set();
	const depthOf = /* @__PURE__ */ new Map();
	const take = (node, depth) => {
		if (used.has(node.id) || kept.length >= 16) return;
		used.add(node.id);
		kept.push(node);
		depthOf.set(node.id, depth);
		queue.push(node.id);
	};
	const drain = () => {
		while (queue.length > 0) {
			const id = queue.shift();
			if (id === void 0 || expanded.has(id)) continue;
			expanded.add(id);
			const depth = depthOf.get(id) ?? 0;
			if (depth >= CALL_OVERVIEW_DEPTH) continue;
			let linked = 0;
			for (const callee of rankedCallees(id)) {
				if (linked >= CALL_OVERVIEW_BRANCH) break;
				const isNew = !used.has(callee);
				if (isNew && kept.length >= 16) {
					linked++;
					continue;
				}
				if (isNew) {
					const node = byId.get(callee);
					if (!node) continue;
					used.add(callee);
					kept.push(node);
					depthOf.set(callee, depth + 1);
					queue.push(callee);
				}
				const key = `${id}\0${callee}`;
				if (!seenEdges.has(key)) {
					seenEdges.add(key);
					keptEdges.push({
						from: id,
						to: callee,
						relation: "calls"
					});
				}
				linked++;
			}
		}
	};
	for (const seed of chosen) take(seed, 0);
	drain();
	for (const seed of orchestrators) {
		if (kept.length >= 16) break;
		if ([...depthOf.values()].filter((depth) => depth === 0).length >= CALL_OVERVIEW_SEED_COUNT) break;
		take(seed, 0);
		drain();
	}
	const complete = kept.length === nodes.length && keptEdges.length === edges.length;
	return payload("calls", "", {
		nodes: kept,
		edges: keptEdges,
		truncated: !complete
	}, kept.slice(0, 1).map((node) => node.id), complete ? `Workspace call graph across ${kept.length} symbol(s).` : principalSummary(kept.length, nodes.length));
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
function callNeighborhood(nodes, edges, seedIds) {
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const inbound = /* @__PURE__ */ new Map();
	const outbound = /* @__PURE__ */ new Map();
	const incident = /* @__PURE__ */ new Map();
	for (const node of nodes) {
		inbound.set(node.id, 0);
		outbound.set(node.id, 0);
		incident.set(node.id, []);
	}
	for (const edge of edges) {
		if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
		outbound.set(edge.from, (outbound.get(edge.from) ?? 0) + 1);
		inbound.set(edge.to, (inbound.get(edge.to) ?? 0) + 1);
		incident.get(edge.from)?.push(edge);
		incident.get(edge.to)?.push(edge);
	}
	const bridges = /* @__PURE__ */ new Set();
	for (const node of nodes) {
		if (seedIds.has(node.id)) continue;
		const inn = inbound.get(node.id) ?? 0;
		const out = outbound.get(node.id) ?? 0;
		if (isUtilityHub(node.name, inn, out) || inn + out >= FOCUS_BRIDGE_DEGREE) bridges.add(node.id);
	}
	const distance = /* @__PURE__ */ new Map();
	const queue = [];
	for (const id of seedIds) {
		if (!byId.has(id) || distance.has(id)) continue;
		distance.set(id, 0);
		queue.push(id);
	}
	while (queue.length > 0) {
		const id = queue.shift();
		if (id === void 0 || bridges.has(id)) continue;
		const next = (distance.get(id) ?? 0) + 1;
		for (const edge of incident.get(id) ?? []) {
			const other = edge.from === id ? edge.to : edge.from;
			if (distance.has(other)) continue;
			distance.set(other, next);
			queue.push(other);
		}
	}
	const ranked = [...distance.entries()].filter(([id]) => byId.has(id)).sort((left, right) => {
		if (left[1] !== right[1]) return left[1] - right[1];
		return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
	});
	const directCount = ranked.filter(([, hop]) => hop <= 1).length;
	const budget = Math.max(FOCUS_CONTEXT_LIMIT, directCount);
	const keptIds = new Set(ranked.slice(0, Math.min(budget, 100)).map(([id]) => id));
	return {
		nodes: [...keptIds].flatMap((id) => {
			const node = byId.get(id);
			return node ? [node] : [];
		}),
		edges: edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to)),
		truncated: keptIds.size < ranked.length
	};
}
function utilityOverview(store) {
	const result = projectEveryCall(store, 16);
	if (!result.truncated) return result;
	return {
		...result,
		summary: `${result.summary} Choose All calls for a wider graph.`
	};
}
function principalSummary(shown, total) {
	return `Showing ${shown} principal call symbols of ${total}. Focus a symbol, or choose All calls, for every link.`;
}
function callLeafName(name) {
	const dot = name.lastIndexOf(".");
	return dot >= 0 ? name.slice(dot + 1) : name;
}
/** A pure sink with a generic or tiny name. These stars tangle the overview. */
function isUtilityHub(name, inbound, outbound) {
	if (outbound !== 0 || inbound < 4) return false;
	const leaf = callLeafName(name);
	return GENERIC_SINK_NAMES.has(leaf) || leaf.length <= 2;
}
function callSignalScore(name, inbound, outbound) {
	const leaf = callLeafName(name);
	let weight = 1;
	if (GENERIC_SINK_NAMES.has(leaf)) weight *= .8;
	else if (leaf.length <= 2) weight *= .55;
	if (inbound === 0 && outbound >= 3) weight *= 1.25;
	const structure = 1 + outbound * 4 + Math.min(inbound, outbound) * 2 + Math.sqrt(Math.min(inbound, 6));
	return weight * structure;
}
function compareScore(scoreOf, left, right) {
	const byScore = (scoreOf.get(right) ?? 0) - (scoreOf.get(left) ?? 0);
	if (byScore !== 0) return byScore;
	return left < right ? -1 : left > right ? 1 : 0;
}
function dependencySeeds(store, target) {
	const matched = store.findNodes(target);
	const files = matched.filter((node) => FILE_KINDS.has(node.kind));
	if (files.length > 0) return files;
	return [...new Set(matched.map((node) => node.filePath))].flatMap((filePath) => {
		const node = fileNode(store, filePath);
		return node ? [node] : [];
	});
}
function callSeeds(store, target) {
	const matched = store.findNodes(target);
	const symbols = matched.filter((node) => node.kind !== "file");
	if (symbols.length > 0) return symbols;
	const fileIds = new Set(matched.map((node) => node.id));
	return store.getAllEdges().filter((edge) => edge.relation === "contains" && fileIds.has(edge.from)).flatMap((edge) => {
		const node = store.getNode(edge.to);
		return node && node.kind !== "file" ? [node] : [];
	});
}
function fileNode(store, filePath) {
	const direct = store.getNode(filePath);
	if (direct && FILE_KINDS.has(direct.kind)) return direct;
	return store.getAllNodes().find((node) => FILE_KINDS.has(node.kind) && node.filePath === filePath);
}
function dedupeEdges(edges) {
	const seen = /* @__PURE__ */ new Set();
	const unique = [];
	for (const edge of edges) {
		const key = `${edge.from}\0${edge.to}\0${edge.relation}`;
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(edge);
	}
	return unique;
}
function capGraph(nodes, edges, limit, seedIds) {
	const unique = /* @__PURE__ */ new Map();
	for (const node of nodes) unique.set(node.id, node);
	const list = [...unique.values()];
	if (list.length <= limit) {
		const ids = new Set(list.map((node) => node.id));
		return {
			nodes: list,
			edges: edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
			truncated: false
		};
	}
	const degree = /* @__PURE__ */ new Map();
	for (const node of list) degree.set(node.id, 0);
	for (const edge of edges) {
		if (degree.has(edge.from)) degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
		if (degree.has(edge.to)) degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
	}
	const seeds = list.filter((node) => seedIds.has(node.id));
	const rest = list.filter((node) => !seedIds.has(node.id)).sort((left, right) => {
		const byDegree = (degree.get(right.id) ?? 0) - (degree.get(left.id) ?? 0);
		if (byDegree !== 0) return byDegree;
		return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
	});
	const kept = [...seeds, ...rest].slice(0, limit);
	const ids = new Set(kept.map((node) => node.id));
	return {
		nodes: kept,
		edges: edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
		truncated: true
	};
}
function rootsOf(nodes) {
	return nodes.slice(0, 1).map((node) => node.id);
}
function payload(view, target, graph, roots, summary) {
	return {
		view,
		target,
		summary,
		truncated: graph.truncated,
		roots,
		nodes: graph.nodes.map(toViewNode),
		edges: graph.edges.map(toViewEdge)
	};
}
function empty(view, target, summary) {
	return {
		view,
		target,
		summary,
		truncated: false,
		roots: [],
		nodes: [],
		edges: []
	};
}
function toViewNode(node) {
	return {
		id: node.id,
		name: node.name,
		kind: node.kind,
		filePath: node.filePath,
		...node.line !== void 0 ? { line: node.line } : {}
	};
}
function toViewEdge(edge) {
	return {
		from: edge.from,
		to: edge.to,
		relation: edge.relation
	};
}
//#endregion
//#region src/web/route.ts
const JSON_HEADERS = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store"
};
/**
* Answer `GET /api/lens/graph`.
* @param analyzer - shared indexer.
* @param workspaceRoot - directory to scan.
* @param request - Fetch request. Its URL carries `view`, `target`, `depth`, and optional `scope`.
* @param options - cache policy and optional correction overlay.
* @returns JSON graph payload, or a JSON error.
*/
async function serveLensGraph(analyzer, workspaceRoot, request, options) {
	const query = parseLensGraphQuery(new URL(request.url).searchParams);
	if ("error" in query) return Response.json({ error: query.error }, {
		status: 400,
		headers: JSON_HEADERS
	});
	try {
		const store = await analyzer.indexDirectory(workspaceRoot, request.signal, { forceReindex: !options.cache });
		const projected = projectLensGraph(store, query);
		const facts = options.overlay?.() ?? [];
		return Response.json(applyGraphOverlay(store, projected, facts), { headers: JSON_HEADERS });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return Response.json({ error: message }, {
			status: 500,
			headers: JSON_HEADERS
		});
	}
}
/**
* Register the graph route once the Web UI server is up.
* @param ctx - host context. No-op when this runtime has no `inject` (unit tests, non-cordis hosts).
* @param analyzer - shared indexer.
* @param options - cache policy and workspace lookup.
*/
function registerLensGraphRoute(ctx, analyzer, options) {
	if (typeof ctx.inject !== "function") return;
	ctx.inject(["webServer"], (scoped) => {
		scoped.effect(() => {
			const dispose = scoped.webServer?.register({
				kind: "exact",
				path: LENS_GRAPH_PATH,
				resource: (request) => serveLensGraph(analyzer, options.workspaceRoot(), request, options)
			});
			return () => {
				dispose?.();
			};
		});
	});
}
//#endregion
//#region src/index.ts
/**
* Model-facing `lens` tool for symbol call hierarchies, file dependencies,
* circular dependency audit, architecture metrics, refactoring impact analysis,
* pathfinding, dead code detection, architecture boundary linting,
* git diff impact analysis, architecture slicing, and full-stack API contract tracing.
*
* Namespace plugin (named exports, no default export).
* @module @trench-xinxin/dsh-tool-lens
*/
/** Cordis plugin name for diagnostics and composition. */
const name = "tool-lens";
/** Services required by this plugin. */
const inject = ["tools", "systemPrompt"];
/** System prompt guidance describing the purpose and usage of the tool. */
const LENS_PROMPT_TEXT = `
## DeepSeek Lens Code Intelligence (PRIMARY TOOL FOR CODEBASE ANALYSIS)

Whenever the user asks about codebase architecture, symbol calls, dependencies, refactoring risks, API routes, or git impact, you MUST use the \`lens\` tool.

### 🎯 Intent-to-Action Mapping:
1. **Refactoring Impact / Blast Radius / "If I change/delete X, who breaks?"**:
   -> \`await tools.lens({ action: 'impact', target: 'SymbolOrFileName' })\`
2. **Call Hierarchy / "Who calls X?" / "What does X call?"**:
   -> \`await tools.lens({ action: 'call_graph', target: 'SymbolName', direction: 'inbound' | 'outbound' | 'both' })\`
3. **Module Dependencies / Imports / Architecture Flow**:
   -> \`await tools.lens({ action: 'dependencies', target: 'FileName' })\` (or omit target for global overview)
4. **Git Uncommitted Changes / Pull Request Blast Radius & Regression Test Suggestions**:
   -> \`await tools.lens({ action: 'diff_impact' })\`
5. **Full-Stack End-to-End API Contracts (Connecting Vue/TS calls to Java/Python/Go route handlers)**:
   -> \`await tools.lens({ action: 'api_contracts' })\`
6. **Domain Architecture Subgraph Slice / Cohesion Analysis**:
   -> \`await tools.lens({ action: 'slice', target: 'domain_name' })\`
7. **Shortest Execution Path between Two Distant Symbols**:
   -> \`await tools.lens({ action: 'path', target: 'StartSymbol', to: 'EndSymbol' })\`
8. **Circular Dependency Loops / Dead Code / Complexity Metrics**:
   -> \`await tools.lens({ action: 'circular' | 'unused' | 'metrics' })\`

### ⚠️ STRICT RULES FOR CODE MODE (\`run_code\`):
- **ENVIRONMENT IS JAVASCRIPT / TYPESCRIPT, NOT PYTHON!**
- **NEVER** write Python code (like \`import os\`, \`print(os.getcwd())\`, \`import sys\`).
- **NEVER** write Node.js \`import\` or \`export\` or \`require('fs')\` statements inside \`run_code\`.
- **ALWAYS** return the tool execution result directly in JavaScript:
  \`return await tools.lens({ action: 'impact', target: 'YourSymbol' });\`
`.trim();
const Config = Schema.object({
	maxDepth: Schema.number().default(3).description("Default maximum graph search depth"),
	cache: Schema.boolean().default(true).description("Enable incremental mtime caching"),
	watch: Schema.boolean().default(false).description("Watch workspace source files for live graph updates")
});
/** Output JSON schema for defineTool runtime validation. */
const LENS_OUTPUT_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		target: {
			type: "string",
			required: true
		},
		action: {
			type: "string",
			required: true
		},
		rootNodes: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					id: {
						type: "string",
						required: true
					},
					name: {
						type: "string",
						required: true
					},
					kind: {
						type: "string",
						required: true
					},
					filePath: {
						type: "string",
						required: true
					},
					line: { type: "integer" },
					endLine: { type: "integer" }
				}
			}
		},
		nodes: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					id: {
						type: "string",
						required: true
					},
					name: {
						type: "string",
						required: true
					},
					kind: {
						type: "string",
						required: true
					},
					filePath: {
						type: "string",
						required: true
					},
					line: { type: "integer" },
					endLine: { type: "integer" }
				}
			}
		},
		edges: {
			type: "array",
			required: true,
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					from: {
						type: "string",
						required: true
					},
					to: {
						type: "string",
						required: true
					},
					relation: {
						type: "string",
						required: true
					}
				}
			}
		},
		summary: {
			type: "string",
			required: true
		},
		circularCycles: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				properties: {
					cycle: {
						type: "array",
						items: { type: "string" }
					},
					length: { type: "integer" }
				}
			}
		},
		metrics: {
			type: "object",
			additionalProperties: true
		},
		impactTiers: {
			type: "object",
			additionalProperties: true
		},
		pathfinding: {
			type: "object",
			additionalProperties: true
		},
		deadCode: {
			type: "object",
			additionalProperties: true
		},
		architectureViolations: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: true
			}
		},
		diffImpact: {
			type: "object",
			additionalProperties: true
		},
		sliceResult: {
			type: "object",
			additionalProperties: true
		},
		apiContracts: {
			type: "object",
			additionalProperties: true
		}
	}
};
function resolveWorkspaceRoot(ctx, exec) {
	if (exec?.cwd && typeof exec.cwd === "string" && exec.cwd.trim().length > 0) return exec.cwd.trim();
	const fsService = ctx.get?.("fs");
	if (fsService?.root?.displayPath && typeof fsService.root.displayPath === "string") return fsService.root.displayPath;
	const sessionService = ctx.get?.("session");
	if (sessionService?.cwd && typeof sessionService.cwd === "string") return sessionService.cwd;
	return process.cwd();
}
/**
* Register the `lens` tool and its system-prompt guidance.
* @param ctx - Cordis Context with injected services.
* @param config - Plugin configuration.
*/
function apply(ctx, config = {}) {
	const resolved = config;
	const defaultDepth = resolved.maxDepth ?? 3;
	const useCache = resolved.cache ?? true;
	const enableWatch = resolved.watch ?? false;
	const analyzer = new CodeAnalyzer();
	if (enableWatch) {
		const workspaceRoot = resolveWorkspaceRoot(ctx);
		analyzer.createWatcher(workspaceRoot);
	}
	const trace = new LensTraceHub(fileCorrectionStore(() => resolveWorkspaceRoot(ctx)));
	attachLensTrace(ctx, trace);
	registerLensGraphRoute(ctx, analyzer, {
		cache: useCache,
		workspaceRoot: () => resolveWorkspaceRoot(ctx),
		overlay: () => trace.overlay()
	});
	registerLensTraceRoute(ctx, trace);
	ctx.systemPrompt?.section({
		name: "tool:lens",
		order: 10,
		text: LENS_PROMPT_TEXT
	});
	ctx.tools.register(defineTool({
		name: "lens",
		description: "PRIMARY tool for codebase intelligence: Inspect symbol call hierarchies, file dependencies, circular dependencies, architecture metrics, shortest call paths, dead code, git diff changes, domain slices, full-stack API contracts, and refactoring blast-radius graphs across TypeScript, Vue, Svelte, Python, Go, Rust, and Java codebases.",
		parameters: {
			action: {
				type: "string",
				required: true,
				enum: [
					"dependencies",
					"call_graph",
					"impact",
					"circular",
					"metrics",
					"path",
					"unused",
					"lint",
					"diff_impact",
					"slice",
					"api_contracts"
				],
				description: "The type of graph query: dependencies (file imports), call_graph (function calls), impact (blast radius), circular (cycle audit), metrics (coupling health), path (shortest invocation trace), unused (dead code audit), lint (layer boundary rules), diff_impact (git changes impact), slice (domain subgraph), or api_contracts (full-stack HTTP routing contracts)."
			},
			target: {
				type: "string",
				description: "Target symbol name, function name, relative file path, or domain seed to analyze."
			},
			to: {
				type: "string",
				description: "Destination target symbol or file for pathfinding (action: path)."
			},
			rules: {
				type: "string",
				description: "JSON array string of architectural boundary rules (action: lint)."
			},
			commit: {
				type: "string",
				description: "Git commit hash or range to compare against (action: diff_impact)."
			},
			depth: {
				type: "number",
				description: `Graph traversal depth (default: ${defaultDepth}, max: 5).`
			},
			direction: {
				type: "string",
				enum: [
					"inbound",
					"outbound",
					"both"
				],
				description: "Traversal direction: 'inbound' (callers/importers), 'outbound' (callees/imports), or 'both'."
			},
			scope: {
				type: "string",
				description: "Subdirectory path to restrict the scan scope (defaults to workspace root)."
			}
		},
		output: {
			schema: LENS_OUTPUT_SCHEMA,
			render: (_args, result) => [{
				type: "text",
				text: formatGraphMarkdown(result)
			}]
		},
		presentCall: (args) => presentLensCall(args),
		presentResult: (args, res) => presentLensResult(args, res),
		async execute(args, exec) {
			const lensArgs = args;
			const workspaceRoot = resolveWorkspaceRoot(ctx, exec);
			const scanDir = lensArgs.scope ? resolve(workspaceRoot, lensArgs.scope) : workspaceRoot;
			const store = await analyzer.indexDirectory(scanDir, exec?.signal, { forceReindex: !useCache });
			const targetQuery = lensArgs.target?.trim() ?? "";
			if (lensArgs.action === "circular") return buildCircularResult(store, targetQuery, lensArgs.scope);
			if (lensArgs.action === "metrics") return buildMetricsResult(store, targetQuery);
			if (lensArgs.action === "unused") return buildUnusedResult(store, lensArgs.scope);
			if (lensArgs.action === "lint") return buildLintResult(store, lensArgs.rules);
			if (lensArgs.action === "diff_impact") return analyzeGitDiffImpact(store, workspaceRoot, lensArgs.commit);
			if (lensArgs.action === "slice") {
				if (!targetQuery) return {
					target: "",
					action: "slice",
					rootNodes: [],
					nodes: [],
					edges: [],
					summary: "Error: 'target' domain seed is required for action 'slice'."
				};
				return buildSliceResult(store, targetQuery, Math.min(lensArgs.depth ?? 2, 4));
			}
			if (lensArgs.action === "api_contracts") return buildApiContractsResult(store, workspaceRoot);
			if (lensArgs.action === "path") {
				if (!targetQuery || !lensArgs.to) return {
					target: targetQuery,
					action: "path",
					rootNodes: [],
					nodes: [],
					edges: [],
					summary: "Error: Both 'target' (from) and 'to' parameters are required for action 'path'."
				};
				return buildPathfindingResult(store, targetQuery, lensArgs.to);
			}
			if (!targetQuery) {
				if (lensArgs.action === "dependencies") {
					const allFiles = store.getAllNodes().filter((n) => n.kind === "file" || n.kind === "component");
					const displayFiles = allFiles.slice(0, 20);
					const fileIds = new Set(displayFiles.map((n) => n.id));
					const fileEdges = store.getAllEdges().filter((e) => fileIds.has(e.from) && fileIds.has(e.to));
					return {
						target: "workspace-overview",
						action: "dependencies",
						rootNodes: displayFiles.slice(0, 5),
						nodes: displayFiles,
						edges: fileEdges,
						summary: `Overview of workspace dependencies across ${allFiles.length} file(s). (Tip: Provide 'target' file/symbol to drill into specific dependencies).`
					};
				}
				return {
					target: "",
					action: lensArgs.action,
					rootNodes: [],
					nodes: [],
					edges: [],
					summary: `Error: 'target' parameter is required for action '${lensArgs.action}'.`
				};
			}
			const matchedNodes = store.findNodes(targetQuery);
			if (matchedNodes.length === 0) return {
				target: targetQuery,
				action: lensArgs.action,
				rootNodes: [],
				nodes: [],
				edges: [],
				summary: `No matching symbol or file found for target '${targetQuery}' in scope '${lensArgs.scope ?? "."}'.`
			};
			const depth = Math.min(lensArgs.depth ?? defaultDepth, 5);
			if (lensArgs.action === "impact") {
				const impactAnalysis = analyzeImpact(store, targetQuery, depth);
				const rootIds = matchedNodes.map((n) => n.id);
				const traversal = store.traverse(rootIds, "inbound", depth);
				return {
					target: targetQuery,
					action: "impact",
					rootNodes: matchedNodes,
					nodes: traversal.nodes,
					edges: traversal.edges,
					summary: impactAnalysis.summary,
					impactTiers: impactAnalysis.impactTiers
				};
			}
			let direction = lensArgs.direction ?? "both";
			if (lensArgs.action === "dependencies") direction = lensArgs.direction ?? "outbound";
			const rootIds = matchedNodes.map((n) => n.id);
			const traversal = store.traverse(rootIds, direction, depth);
			let summary = "";
			if (lensArgs.action === "dependencies") summary = `Explored ${traversal.nodes.length} node(s) across depth ${depth}.`;
			else summary = `Discovered ${traversal.nodes.length} connected symbol(s) in call graph.`;
			return {
				target: targetQuery,
				action: lensArgs.action,
				rootNodes: matchedNodes,
				nodes: traversal.nodes,
				edges: traversal.edges,
				summary
			};
		}
	}));
}
//#endregion
export { CodeAnalyzer, Config, ConfigParser, DriverRegistry, GoLanguageDriver, GraphStore, IncrementalCacheStore, JavaLanguageDriver, LENS_PROMPT_TEXT, LensWatcher, PythonLanguageDriver, RustLanguageDriver, SFCLanguageDriver, SUPPORTED_EXTENSIONS, TSLanguageDriver, TSParser, analyzeCircularDependencies, analyzeGitDiffImpact, analyzeImpact, analyzeProjectMetrics, apply, buildApiContractsResult, buildCircularResult, buildLintResult, buildMetricsResult, buildPathfindingResult, buildSliceResult, buildUnusedResult, extractSFCBlocks, findDomainSeedNodes, formatGraphMarkdown, generateMermaidDiagram, inject, kebabToPascal, name, normalizeApiPath, parseGoSource, parseJavaSource, parsePythonSource, parseRustSource, presentLensCall, presentLensResult, resolveModulePath };
