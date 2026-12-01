import { pathToFileURL } from 'node:url'

/**
 * Cordis plugin `name` for an on-disk entry file.
 *
 * Node's ESM loader only accepts `file:`, `data:`, and `node:` URLs. A Windows
 * path such as `C:/.../lib/index.mjs` is parsed as a URL with scheme `c:` and
 * rejected (`ERR_UNSUPPORTED_ESM_URL_SCHEME`). `@deepseek-ai/cordis-plugin-loader`
 * passes this string to `import()` / `import.meta.resolve()`. Published 1.1.0
 * does not rewrite drive-letter paths; current master only rewrites strings
 * that still match `C:/` or `C:\`. A `file://` URL is left unchanged and loads
 * on Windows, macOS, and Linux.
 *
 * @param {string} entryPath Absolute filesystem path of the plugin entry.
 * @returns {string} `file://` URL for that path.
 */
export function pluginEntryName(entryPath) {
  return pathToFileURL(entryPath).href
}

/**
 * Temporary cordis patch that inserts Lens.
 * `name` is a JSON string so a quote or backslash in the path stays one scalar.
 *
 * @param {string} entryPath Absolute filesystem path of `lib/index.mjs`.
 * @returns {string}
 */
export function renderLensPatch(entryPath) {
  const name = pluginEntryName(entryPath)
  return `- insert:
    - id: tool-lens
      name: ${JSON.stringify(name)}
      config:
        maxDepth: 3
`
}
