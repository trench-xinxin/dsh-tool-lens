# 更新日志 (CHANGELOG)

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/) 规范。

---

## [Unreleased]

### 🗺 Web UI 交互式依赖与调用图 (Features)
- 在 DSH Web UI 左侧栏增加 **Lens** 面板，用可平移、缩放、点选的图展示模块依赖与符号调用；
- 宿主在 `GET /api/lens/graph` 提供现有 AST 图数据，客户端通过 `dsh.client` 挂到 `sidebar.panellist` 与 `main` 槽位。

### 👁 实时思维链与图修正 (Features)
- 左侧栏增加 **Trace** 面板，跟随宿主 `session/event` 与 `agent/assistant-stream`，实时显示提问、推理和工具调用；
- 在一行上保存修正后写入 `.dsh/lens-corrections.json`，并把调用边或导入边叠加到 Lens 图上。

### 🩹 修正不会丢掉已保存的图边，也不会回退实时记录 (Fixes)
- 再次保存一行并选择「不改图」时，保留这一行已经记下的调用边或导入边；再添加或去掉一条边时，同一行上其他端点的边也还在；
- 页面在同一条连接里只接受不比当前更新更旧的追踪快照。重新连上之后的第一帧会整页换上新的快照，避免宿主重启后版本号从头计时而页面停在旧会话；
- 保存成功后关闭这一行的修正表单。取消或保存只丢掉这一行的草稿，包括它落成后复制到新 id 上的那份；其他行上还没提交的草稿还在。再次打开是这一行当前的文本，图选项回到「不改图」；
- 流式行落成正式记录后，未提交的修正草稿仍留在表单里，并记到落成后的那一行。正在保存的那一行不会在落成时换掉表单，所以保存按钮在请求结束前保持不可用。同一轮里多条推理或回复的图修正都会带过去；
- 图修正的端点必须唯一匹配：优先用节点 id，同名或同一文件里有多个符号时另画一个覆盖节点，不再随便接到其中一个上。

### 🎨 Trace 面板与 Lens 图对齐 (UX Improvements)
- Trace 改用与 Lens 图相同的宿主字体、圆角、中性色、卡片和检查器，实时状态、推理行和修正表单不再使用演示样式。

### 🎨 Lens 图表面板视觉打磨 (UX Improvements)
- 工具栏、画布、节点、连线与右侧检查器改用宿主的字体、圆角、中性色与主按钮，不再像一套演示控件；
- 节点改为浅色卡片，用色条区分文件与符号，标签改为文件名或符号名；选中节点时加亮相邻连线；
- 缩放按钮改为成组浮层并显示比例，仍以视口中心为锚点，且不会触发拖拽。

### 🧭 Calls 工作区概览改为高信号调用链 (UX Improvements)
- 默认 **Calls** 工作区只展示主要调用链，不再一次铺开约 100 个最高连接度符号（`IncrementalCacheStore.has` 这类短方法枢纽会把图画成一团）；
- 工具栏增加 **Overview / All calls**。**All calls** 恢复更宽的调用图；**Show** 和 **Focus this node** 画出该符号的直接调用，并补上最近的几跳。经过 `has` 这类短方法枢纽时不再把其它调用者一并铺开。AST 调用解析本身不变。

### 🩹 图缩放按钮不再把图画走 (Fixes)
- 右下角 +/− 的按下不再被画布拖拽手势抢走，点击会真正改变缩放；
- 缩放以当前视口中心为锚点，平移之后再点按钮仍留在正在看的位置。

---

## [2.0.6] - 2026-12-01

### 🩹 宿主包不再打进 dependencies，避免重复实例 (Fixes)
- 将 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools` 与 `@deepseek-ai/schemastery` 从 `dependencies` 移出，只保留为 `peerDependencies`（本地编译仍放在 `devDependencies`）；
- 真正的运行时依赖 `typescript` 继续留在 `dependencies`；
- `dsh plugin add` 因此不会在 profile 里再装一份 cordis / dsh-tools / schemastery，工具注册与宿主 agent 循环使用同一份实例。

---

## [2.0.5] - 2026-08-18

### 🛒 DSH Market & Awesome DSH Plugin 市场规范全面适配 (Manifest)
- 根目录新增 `cordis.patch.yml` 补丁清单；
- `package.json` 规范化声明 `dsh.bundle` 与 `peerDependencies`，全面支持在 `dsh-market` 插件市场中一键安装与 `dsh plugin add @trench-xinxin/dsh-tool-lens`。

---

## [2.0.4] - 2026-08-18

### 🩹 强力拦截大模型误用 Python 语法导致语法错误 (Fixes)
- 在系统提示词中显式注入 **“Code Mode 沙箱仅支持 JavaScript/TypeScript 环境，严禁使用 Python 语法（`import os`, `print` 等）”**，强力约束大模型直接调用 `return await tools.lens(...)`。

---

## [2.0.3] - 2026-08-18

### 🌟 顶级系统意图自动映射与零指令智能唤醒 (UX Improvements)
- **Top 10 最高优先级系统提示词**：将 Lens 代码智能指导提升为 Session 第一优先级（Order 10），显式注入 8 大用户自然语言意图映射（重构影响、调用链、前后端接口、依赖关系、Git 变更等）；
- **Code Mode 零摩擦执行约束**：强制告知模型直接调用 `return await tools.lens(...)`，彻底消除大模型盲目编写 `fs/glob/require/import` 脚本导致的沙箱权限拒绝与反复无效重试。

---

## [2.0.2] - 2026-08-18

### 🩹 系统提示词 Code Mode 调用指引增强 (Fixes)
- 强化 `LENS_PROMPT_TEXT` 系统提示词，向大模型明确注入 Code Mode (`run_code`) 下通过 `await tools.lens(...)` 直接调用的说明，防止大模型误写 `require('fs')` 或 `import` 导致沙箱环境权限拒绝。

---

## [2.0.1] - 2026-08-18

### 🩹 工作区会话上下文探测与 Monorepo 路径容错增强 (Fixes & Enhancements)
- **多工作区 Session CWD 自动识别**：优先从会话执行上下文（`exec.cwd`、`ctx.fs`、`ctx.session`）解析真实工作目录，避免 DSH Web 切换项目时回退到插件启动目录；
- **全栈 API 契约自动磁盘扫描**：`action: api_contracts` 自动遍历扫描工作区源文件，提取前后端 HTTP 路由与请求并建立跨语言契约图谱；
- **Monorepo 路径后缀匹配优化**：`findNodes` 清洗前导 `/`、`./` 符号，并在全字后缀不匹配时提供模糊包含兜底；
- **`dependencies` 动作免 target 概览**：当未指定 `target` 时自动返回全工作区顶层模块依赖概览，避免直接报错。

---

## [2.0.0] - 2026-08-18

### 🌟 Phase 7 架构切片、Git Diff 增量影响审计与跨前后端 API 契约追踪 (Major Milestone Release)
- **`action: diff_impact` (Git 变更增量影响审计)**：
  - 自动提取当前工作区（`git diff`）或指定 commit 范围的修改文件与符号；
  - 沿反向入度依赖链计算精准受波及文件与上游破坏性调用方；
  - 自动识别并**推荐优先回归测试用例清单（Recommended Test Suite）**。
- **`action: slice` (业务领域架构智能切片)**：
  - 基于程序切片与自我网络（Ego-Network）图聚类算法，以指定业务领域种子节点为核心，提取高信噪比紧凑子图；
  - 自动计算并输出切片内部内聚度评分（Cohesion Score）与跨边界外部依赖边。
- **`action: api_contracts` (跨前后端全栈 API 契约连通)**：
  - 前端自动解析 `fetch`、`axios.get/post`、`request.get/post` 等 HTTP 客户端调用；
  - 后端自动识别 Java Spring (`@GetMapping/@PostMapping`)、Python FastAPI/Flask (`@app.get/@router.post`)、Go Gin/Echo (`r.GET/router.POST`) 路由控制器；
  - 自动建立跨语言虚拟调用边（`Frontend Call --[calls]--> Backend Route Handler`），打通从前端 UI 直达后端服务实现的方法级端到端全链路图谱！

---

## [1.4.0] - 2026-08-18

### 🚀 CLI 启动器参数对齐与端口自适应稳定版 (Release)
- 适配 DSH CLI `--profile web --patch <tempPatch> --port <freePort>` 参数规范，彻底解决 `error: unknown option '--patch'` 与端口冲突问题；
- 3080 端口被占用时自动切换至下一个可用端口（如 3081、3082...）并打印提示，零配置一键无缝拉起 Web 界面。

---

## [1.3.9] - 2026-08-18

### 🩹 原生 CLI 参数路由端口 (Fixes)
- 通过原生 `--port <freePort>` 命令行参数传递自动计算的空闲端口，完全绕开 patch 覆盖机制，确保端口占用时 100% 自动切换并在新端口启动。

---

## [1.3.8] - 2026-08-18

### 🩹 DSH Patch 重写语法优化 (Fixes)
- 修复 `duplicate loader entry id: webserver` 错误：将自定义端口配置从 `- insert:` 改为 `- update:` 覆盖语法，符合 Cordis Plugin Loader 插件配置重写规范。

---

## [1.3.7] - 2026-08-18

### 🩹 CLI 语法与类型注解修复 (Fixes)
- 修复 `bin/dsh-tool-lens.js` 与 `bin/dsh-lens.js` 中包含的 TS 类型注解导致的 Node.js 原生 `SyntaxError: Unexpected token ':'`，确保在纯 JS 环境下 100% 顺畅执行。

---

## [1.3.6] - 2026-08-18

### 🩹 仓库地址与文档链接迁移 (Chores)
- 将 `package.json` 中的 `repository.url`、`homepage`、`bugs.url` 以及 `README.md` / `README.zh.md` 中的所有仓库链接统一迁移更新为 `https://github.com/trench-xinxin/dsh-tool-lens`。

---

## [1.3.5] - 2026-08-18

### 🩹 JSON Schema 规范兼容与端口自动避让 (Fixes)
- 修复 `JsonSchemaError: additionalProperties must be explicitly true or false` 错误：在 `LENS_OUTPUT_SCHEMA` 的所有 `type: 'object'` 声明中显式补充 `additionalProperties`；
- 增加 CLI **智能端口自适应检测**：若 3080 端口已被占用，自动探测并重路由至下一个空闲端口（如 3081、3082...），彻底告别 `EADDRINUSE` 端口冲突错误。

---

## [1.3.4] - 2026-08-18

### 🩹 补齐运行时 dependencies 声明 (Fixes)
- 在 `package.json` 的 `dependencies` 中显式引入 `@deepseek-ai/schemastery`、`@deepseek-ai/dsh-tools` 与 `@deepseek-ai/cordis`，确保 `npx` 独立下载在临时隔离环境时能够正常加载依赖。

---

## [1.3.3] - 2026-08-18

### 🩹 CLI 启动别名与脚本对齐 (Fixes)
- 增加与 unscoped 包名一致的 `bin/dsh-tool-lens.js` 可执行文件；
- 统一 `package.json` 中的 `bin` 映射声明（`dsh-tool-lens`, `dsh-lens`, `lens`），彻底解决 `npx` 缓存与执行路径问题。

---

## [1.3.2] - 2026-08-18

### 🩹 CLI Loader 绝对路径导入修复 (Fixes)
- 修复 Node.js ESM 环境下执行 `npx @trench-xinxin/dsh-tool-lens` 报 `ERR_UNSUPPORTED_DIR_IMPORT` 的问题：在临时 patch 配置中将插件路径精确指向构建产物 `lib/index.mjs`，完全符合 Node.js 原生 ESM loader 规范。

---

## [1.3.1] - 2026-08-18

### 🩹 CLI 启动器修复 (Fixes)
- 修复 `npx @trench-xinxin/dsh-tool-lens` 执行时报 `command not found` 的问题：在 `package.json` 的 `bin` 字段中补齐了与包名对应的 `"dsh-tool-lens"` 可执行别名映射。
- 增强 `bin/dsh-lens.js` 跨平台 Shell 调度与异常捕获。

---

## [1.3.0] - 2026-08-18

### 🧭 高阶图论与架构治理升级：路径寻路、死代码审计与分层校验 (Phase 6)

#### ✨ 新增特性 (Features)
- **两点间最短调用链路寻路 (`action: path`)**:
  - 基于双向广度优先搜索（Bidirectional BFS），毫秒级计算源节点（`target`）到目标节点（`to`）的最短执行轨迹与跨文件调用链；
  - 输出格式化单步跳转列表与可视化 Mermaid 路径高亮图。
- **孤岛死代码与无引用符号深度审计 (`action: unused`)**:
  - 智能过滤系统公开入口，审计全图拓扑中入度为 0 的孤岛文件（Orphan Files）与未被任何代码调用的导出符号（Unreachable Exported Symbols）；
  - 输出死代码清单、所在行号及重构清理建议。
- **架构分层边界与依赖规则校验 (`action: lint`)**:
  - 支持自定义架构防腐边界规则（如 `views/**` 禁止直接调用 `infra/**`，公共底层库禁止反向依赖业务层）；
  - 一键扫描并报告所有的跨层越权架构违规边（Architecture Violations）。

---

## [1.2.0] - 2026-08-18

### ☕ 企业级 Java 语言 AST 驱动接入 (Phase 5.5)

#### ✨ 新增特性 (Features)
- **Java 语言 AST 驱动 (`.java`)**:
  - 支持 `package com.example.service;` 包声明与 Maven / Gradle（`src/main/java/`）标准目录结构解析；
  - 支持类单一/通配导入（`import com.example.model.User;` / `import static ...`）；
  - 支持类（`class`）、接口（`interface`）、枚举（`enum`）定义提取；
  - 支持 `extends BaseService` 继承（`relation: 'extends'`）与 `implements IUserService, Serializable` 接口实现（`relation: 'implements'`）；
  - 支持类内方法提取为 `ClassName.methodName`，建立 `contains` 边，并精准提取 `this.init()` 与 `PasswordEncoder.encode()` 跨类方法调用；
  - 兼容 Spring 常用注解（`@Service`, `@Autowired`, `@Override` 等）。
- **跨文件类静态/实例方法调用消歧增强**:
  - 增强 `TSParser.linkAllCalls`，通过具名导入绑定的类名（如 `PasswordEncoder.encode()`）精确定位目标文件中的成员方法。

---

## [1.1.0] - 2026-08-18

### 🌍 多语言生态驱动发布：Python / Go / Rust AST 接入 (Phase 5)

#### ✨ 新增特性 (Features)
- **Python 语言 AST 驱动 (`.py`)**:
  - 支持 `import mod`、`from mod import item` 与相对点分导入（`.utils`、`..core`）；
  - 支持 `def`、`async def` 全局函数提取；
  - 支持 `class Cls(Base):` 类定义、多重继承（`relation: 'extends'`）及类方法/实例方法 `Cls.method` 提取；
  - 自动解析 `self.method()`、`pkg.func()` 调用链。
- **Go 语言 AST 驱动 (`.go`)**:
  - 支持 `package` 包作用域与 `go.mod` 模块路径映射（`import "my-app/pkg/db"`）；
  - 支持 `type Struct struct`（`class`）与 `type Interface interface`（`interface`）；
  - 支持 Struct Embedding 组合继承与 Receiver 成员方法 `func (r *T) Method()`（挂载至所属结构体）；
  - 支持跨包与包内函数调用消歧。
- **Rust 语言 AST 驱动 (`.rs`)**:
  - 支持 `Cargo.toml` 工作区与 `use crate::path::item;` / `mod foo;` 模块树解析；
  - 支持 `struct`、`enum`、`trait` 提取；
  - 支持 `impl Trait for Struct` 特质实现（`relation: 'implements'`）与 `impl Struct` 关联方法提取；
  - 支持 `Type::assoc_fn()`、`self.method()` 关联调用。
- **全栈混合多语言 Monorepo 支持**:
  - 支持同一个工作区内前端（TS / Vue / Svelte）与后端（Python / Go / Rust）统一建图；
  - 高级 Action（`circular` 循环依赖审计、`metrics` 架构健康度、`impact` 爆炸半径）全语言天然通用。

---

## [1.0.0] - 2026-08-18

### 🎉 全栈里程碑发布：前端 SFC 组件与多语言驱动层 (Phase 4)

#### ✨ 新增特性 (Features)
- **Vue 3 SFC 单文件组件深度支持 (`.vue`)**:
  - 精准提取 `<script setup lang="ts">` 与普通 `<script>` 中的响应式变量、普通函数、类及导入；
  - 自动扫描 `<template>` 中使用的子组件标签（支持 PascalCase `<UserHeader>` 与 kebab-case `<user-header>`），建立组件间拓扑引用边与组件节点。
- **Svelte 单文件组件支持 (`.svelte`)**:
  - 提取 `<script>` 逻辑与模板中的组件依赖，建立组件节点与调用链路。
- **多语言驱动层抽象 (`LanguageDriver` & `DriverRegistry`)**:
  - 抽象统一的 `LanguageDriver` 接口与 `DriverRegistry` 注册表，解耦具体语言语法提取与图存储，内置 `TSLanguageDriver` 与 `SFCLanguageDriver`。
- **扩展名探测升级**:
  - 扩展支持 `.vue` 与 `.svelte` 扩展名的自动扫描与缺省后缀省略探测（如 `import App from './App'` 自动匹配 `App.vue`）。

---

## [0.3.1] - 2026-08-18

### 🩹 修复与优化 (Fixes)
- 修复 npm 页面上点击“简体中文”/“English”语言切换时由于相对路径解析导致的 404 问题，替换为绝对 GitHub 文档路径。
- 在 `package.json` 中补齐 `repository`、`homepage` 和 `bugs` 链接元数据。

---

## [0.3.0] - 2026-08-18

### ⚡ 核心演进：增量引擎、架构诊断与精准解析 (Phase 1 ~ Phase 3)

#### ✨ 新增特性 (Features)
- **增量缓存与毫秒级查询 (Phase 3)**:
  - 新增 `IncrementalCacheStore` 增量缓存管理器，基于 `mtime` 和 `SHA-256` 内容哈希，二次及后续查询未修改文件 100% 命中缓存（实测响应耗时 < 50ms）。
  - 支持 `.dsh/lens-cache.json` 磁盘快照持久化与热恢复。
  - 新增 `LensWatcher` 文件变更监听器，支持 100ms 防抖与目录过滤，实时保持图谱拓扑最新。
- **循环依赖审计 (`action: circular`) (Phase 2)**:
  - 基于 Tarjan 强连通分量 (SCC) 与 DFS 染色法算法，一键检测代码库中所有的闭合环路（如 `A -> B -> C -> A`），输出完整闭环链路与受波及文件清单。
- **架构健康度与耦合度度量 (`action: metrics`) (Phase 2)**:
  - 统计每个模块的扇入（Afferent Coupling, $Ca$）、扇出（Efferent Coupling, $Ce$）与不稳定度（$I = Ce / (Ca + Ce)$）。
  - 输出 Top Hubs 核心枢纽符号榜，精准定位 God Class 与高频核心调用节点。
- **重构爆炸半径三级智能分级 (`action: impact`) (Phase 2)**:
  - 细化为 🔴 **Tier 0 Direct Breaking**（直接依赖该签名的外部 Callers/Importers）、🟡 **Tier 1 Internal Cascading**（同文件内部级联受影响的函数）与 🔵 **Tier 2 Transitive Importers**（上游间接引用模块）。
- **Re-export 完整支持 (Phase 1)**:
  - 解析 `export * from './mod'` 与具名别名重导出 `export { a, b as c } from './mod'`，建立符号导出传递链路。
- **tsconfig Paths 别名解析 (Phase 1)**:
  - 自动识别 `tsconfig.json` / `jsconfig.json` 的 `compilerOptions.baseUrl` 与 `paths` 别名映射（如 `@/*`）。
- **OOP 继承与实现拓扑提取 (Phase 1)**:
  - 解析类与接口的 `heritageClauses`，建立 `extends` 继承和 `implements` 实现边。
- **4-Tier 作用域调用链精准消歧 (Phase 1)**:
  - 优先级阶梯：同文件/同类 -> 显式 import 绑定 -> 命名空间导入 -> 唯一全局匹配，彻底消除跨文件同名函数误报。
- **Mermaid 拓扑图与防 Token 溢出 (Phase 1)**:
  - 节点数 $\le 25$ 时自动生成交互式 Mermaid 流程图。
  - 节点数 $> 50$ 时智能折叠截断并输出 Top 30 核心节点，防止大模型 Context 溢出。

#### 🏗 架构与重构 (Architecture & Refactoring)
- 按 Clean Architecture 分层规范重构为 `src/core/`、`src/parsers/`、`src/analytics/` 与 `src/render/`。
- 对外 100% 保持现有 API 及根目录导出的向后兼容性。
- 配置独立的 TypeScript 编译与 Vitest 单测环境，全套 20 个单元测试 100% 绿灯通过，TypeScript 严格类型检查 0 错误。

---

## [0.1.2] - 2026-08-17

### 🚀 初始版本发布
- 实现基础 TypeScript AST 静态解析与内存有向图存储。
- 提供 `dependencies`、`call_graph` 与基础 `impact` 三类核心 Action。
- 提供零配置 CLI 启动器 `bin/dsh-lens.js`。
