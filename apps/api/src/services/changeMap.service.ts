import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import parseDiff from "parse-diff";
import ignore from "ignore";
import { Parser, Language, type Node } from "web-tree-sitter";
import type { MrDiffFile } from "./gitlab.service.js";

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ChangedSymbol {
  kind: string;
  name: string;
  changeKind: "added" | "removed" | "modified";
  signature?: string;
  lineRange: [number, number];
}

export interface ChangedHunk {
  header: string;
  addedLineRanges: [number, number][];
  removedLineRanges: [number, number][];
}

export interface ChangedFile {
  path: string;
  changeType: "added" | "deleted" | "renamed" | "modified";
  oldPath?: string;
  language: string;
  symbols: ChangedSymbol[];
  hunks: ChangedHunk[];
}

export interface ChangeMap {
  mr: { title: string; description: string };
  files: ChangedFile[];
  stats: { totalFiles: number; productFiles: number; droppedFiles: number };
  truncated: boolean;
}

export interface BuildChangeMapInput {
  meta: { title: string; description: string; headSha: string };
  files: MrDiffFile[];
  maxDiffChars: number;
  /**
   * Resolves the FULL source of a file at a ref (needed for AST symbol
   * mapping). Injected so this module stays pure and testable — in tests a
   * stub, in the pipeline a wrapper around gitlab.fetchFileAtRef + headSha.
   * Returns `null` when the file cannot be read.
   */
  getFileSource: (path: string, ref: string) => Promise<string | null>;
}

// ---------------------------------------------------------------------------
// Product / system-path filtering
// ---------------------------------------------------------------------------

/** Deny-list of system / generated / binary paths that carry no product logic. */
const DENY_PATTERNS = [
  "**/*.lock",
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "node_modules/**",
  "dist/**",
  "build/**",
  "**/*.min.js",
  "**/*.map",
  "**/*.snap",
  "**/__snapshots__/**",
  "**/migrations/**",
  ".gitlab-ci.yml",
  "**/*.png",
  "**/*.jpg",
  "**/*.jpeg",
  "**/*.gif",
  "**/*.svg",
  "**/*.ico",
  "**/*.woff",
  "**/*.woff2",
  "**/*.ttf",
];

const denyFilter = ignore().add(DENY_PATTERNS);

/**
 * A product file is one that carries reviewable logic: not generated, not too
 * large for GitLab to diff, and not matching the system-path deny-list.
 */
export function isProductFile(f: MrDiffFile): boolean {
  if (f.generatedFile || f.tooLarge) return false;
  const path = (f.newPath || f.oldPath || "").replace(/^\/+/, "");
  if (!path) return false;
  // `ignore` throws on absolute paths; we already stripped the leading slash.
  return !denyFilter.ignores(path);
}

// ---------------------------------------------------------------------------
// Diff hunk parsing
// ---------------------------------------------------------------------------

/** Merge a sorted list of 1-based line numbers into contiguous [start,end] ranges. */
function mergeLines(lines: number[]): [number, number][] {
  if (lines.length === 0) return [];
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const ranges: [number, number][] = [];
  let start = sorted[0]!;
  let prev = sorted[0]!;
  for (let i = 1; i < sorted.length; i++) {
    const n = sorted[i]!;
    if (n === prev + 1) {
      prev = n;
    } else {
      ranges.push([start, prev]);
      start = n;
      prev = n;
    }
  }
  ranges.push([start, prev]);
  return ranges;
}

function parseHunks(diff: string): ChangedHunk[] {
  if (!diff.trim()) return [];
  const parsed = parseDiff(diff);
  const hunks: ChangedHunk[] = [];
  for (const file of parsed) {
    for (const chunk of file.chunks) {
      const added: number[] = [];
      const removed: number[] = [];
      for (const change of chunk.changes) {
        if (change.type === "add" && typeof change.ln === "number") {
          added.push(change.ln);
        } else if (change.type === "del" && typeof change.ln === "number") {
          removed.push(change.ln);
        }
      }
      hunks.push({
        header: chunk.content,
        addedLineRanges: mergeLines(added),
        removedLineRanges: mergeLines(removed),
      });
    }
  }
  return hunks;
}

function changeTypeOf(f: MrDiffFile): ChangedFile["changeType"] {
  if (f.newFile) return "added";
  if (f.deletedFile) return "deleted";
  if (f.renamedFile) return "renamed";
  return "modified";
}

// ---------------------------------------------------------------------------
// Language detection
// ---------------------------------------------------------------------------

type GrammarKey = "typescript" | "tsx" | "javascript";

interface LangInfo {
  label: string;
  grammar: GrammarKey | null;
}

const EXT_LANG: Record<string, LangInfo> = {
  ts: { label: "typescript", grammar: "typescript" },
  mts: { label: "typescript", grammar: "typescript" },
  cts: { label: "typescript", grammar: "typescript" },
  tsx: { label: "tsx", grammar: "tsx" },
  js: { label: "javascript", grammar: "javascript" },
  mjs: { label: "javascript", grammar: "javascript" },
  cjs: { label: "javascript", grammar: "javascript" },
  jsx: { label: "javascript", grammar: "javascript" },
  md: { label: "markdown", grammar: null },
  json: { label: "json", grammar: null },
  yml: { label: "yaml", grammar: null },
  yaml: { label: "yaml", grammar: null },
  css: { label: "css", grammar: null },
  scss: { label: "scss", grammar: null },
  less: { label: "less", grammar: null },
  html: { label: "html", grammar: null },
  vue: { label: "vue", grammar: null },
  svelte: { label: "svelte", grammar: null },
  py: { label: "python", grammar: null },
  go: { label: "go", grammar: null },
  java: { label: "java", grammar: null },
  rb: { label: "ruby", grammar: null },
  rs: { label: "rust", grammar: null },
  sql: { label: "sql", grammar: null },
  sh: { label: "shell", grammar: null },
  txt: { label: "text", grammar: null },
};

function detectLanguage(path: string): LangInfo {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return { label: "unknown", grammar: null };
  const ext = path.slice(dot + 1).toLowerCase();
  return EXT_LANG[ext] ?? { label: ext || "unknown", grammar: null };
}

// ---------------------------------------------------------------------------
// tree-sitter singleton + grammar loading
// ---------------------------------------------------------------------------

let parserInitPromise: Promise<void> | null = null;

async function ensureParserInit(): Promise<void> {
  if (!parserInitPromise) {
    parserInitPromise = (async () => {
      try {
        await Parser.init();
      } catch {
        // In some Node runtimes the emscripten module cannot locate its own
        // runtime wasm; point it at the bundled file explicitly.
        await Parser.init({
          locateFile: (p: string) => require.resolve("web-tree-sitter/" + p),
        });
      }
    })();
  }
  return parserInitPromise;
}

/**
 * Grammar wasm path per language. `@vscode/tree-sitter-wasm` ships grammars
 * built with the `dylink.0` ABI that web-tree-sitter 0.26 requires. (The
 * `tree-sitter-wasms` package ships the legacy `dylink` section and fails to
 * load under 0.26, so it is not used.)
 */
const GRAMMAR_CANDIDATES: Record<GrammarKey, string[]> = {
  typescript: ["@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm"],
  tsx: ["@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm"],
  javascript: ["@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm"],
};

// `undefined` = not yet attempted; `null` = attempted and unavailable.
const languageCache = new Map<GrammarKey, Language | null>();

async function loadGrammar(key: GrammarKey): Promise<Language | null> {
  const cached = languageCache.get(key);
  if (cached !== undefined) return cached;
  await ensureParserInit();
  let lang: Language | null = null;
  for (const spec of GRAMMAR_CANDIDATES[key]) {
    let resolved: string;
    try {
      resolved = require.resolve(spec);
    } catch {
      continue;
    }
    try {
      const buf = readFileSync(resolved);
      lang = await Language.load(new Uint8Array(buf));
      break;
    } catch {
      lang = null;
    }
  }
  languageCache.set(key, lang);
  return lang;
}

// ---------------------------------------------------------------------------
// Symbol mapping
// ---------------------------------------------------------------------------

const DECL_TYPES = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
  "class_declaration",
  "interface_declaration",
  "type_alias_declaration",
  "enum_declaration",
  "public_field_definition",
  "field_definition",
  "lexical_declaration",
  "variable_declaration",
  "export_statement",
]);

function kindForType(type: string): string {
  switch (type) {
    case "function_declaration":
    case "function_expression":
    case "arrow_function":
      return "function";
    case "method_definition":
      return "method";
    case "class_declaration":
      return "class";
    case "interface_declaration":
      return "interface";
    case "type_alias_declaration":
      return "type";
    case "enum_declaration":
      return "enum";
    case "public_field_definition":
    case "field_definition":
      return "field";
    case "lexical_declaration":
    case "variable_declaration":
      return "const";
    case "export_statement":
      return "export";
    default:
      return type;
  }
}

/** `export function/class/const ...` → unwrap to the inner declaration. */
function unwrapExport(node: Node): Node {
  if (node.type !== "export_statement") return node;
  const decl = node.childForFieldName("declaration") ?? node.childForFieldName("value");
  if (decl && DECL_TYPES.has(decl.type)) return decl;
  const inner = node.namedChildren.find((c) => DECL_TYPES.has(c.type));
  return inner ?? node;
}

function symbolName(node: Node): string | undefined {
  const direct = node.childForFieldName("name")?.text;
  if (direct) return direct;
  if (node.type === "lexical_declaration" || node.type === "variable_declaration") {
    const declarator = node.namedChildren.find((c) => c.type === "variable_declarator");
    return declarator?.childForFieldName("name")?.text ?? undefined;
  }
  return undefined;
}

function firstLine(text: string): string {
  const nl = text.indexOf("\n");
  return (nl < 0 ? text : text.slice(0, nl)).trim();
}

/**
 * Map added line ranges onto the enclosing named declarations of the parsed
 * source. Best-effort: unknown ranges are skipped rather than invented.
 */
async function mapSymbols(
  source: string,
  grammar: GrammarKey,
  addedRanges: [number, number][],
  changeKind: ChangedSymbol["changeKind"],
): Promise<ChangedSymbol[]> {
  if (addedRanges.length === 0) return [];
  const lang = await loadGrammar(grammar);
  if (!lang) return [];

  const parser = new Parser();
  parser.setLanguage(lang);
  const tree = parser.parse(source);
  if (!tree) {
    parser.delete();
    return [];
  }

  const lines = source.split("\n");
  const root = tree.rootNode;
  const seenNodeIds = new Set<number>();
  const symbolKeys = new Set<string>();
  const symbols: ChangedSymbol[] = [];

  for (const [rangeStart, rangeEnd] of addedRanges) {
    for (let line = rangeStart; line <= rangeEnd; line++) {
      const idx = line - 1;
      if (idx < 0 || idx >= lines.length) continue;
      const text = lines[idx]!;
      const col = text.search(/\S/);
      if (col < 0) continue; // blank line

      const leaf = root.descendantForPosition({ row: idx, column: col });
      if (!leaf) continue;

      let cur: Node | null = leaf;
      while (cur && !DECL_TYPES.has(cur.type)) cur = cur.parent;
      if (!cur) continue;
      if (seenNodeIds.has(cur.id)) continue;
      seenNodeIds.add(cur.id);

      const inner = unwrapExport(cur);
      const name = symbolName(inner);
      if (!name) continue;

      const startLine = cur.startPosition.row + 1;
      const endLine = cur.endPosition.row + 1;
      const key = `${name}:${startLine}:${endLine}`;
      if (symbolKeys.has(key)) continue;
      symbolKeys.add(key);

      symbols.push({
        kind: kindForType(inner.type),
        name,
        changeKind,
        signature: firstLine(cur.text).slice(0, 160),
        lineRange: [startLine, endLine],
      });
    }
  }

  parser.delete();
  return symbols;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function buildChangeMap(input: BuildChangeMapInput): Promise<ChangeMap> {
  const { meta, files, maxDiffChars, getFileSource } = input;

  const totalFiles = files.length;
  const productFilesList = files.filter(isProductFile);
  const productFiles = productFilesList.length;
  const droppedFiles = totalFiles - productFiles;

  const changed: ChangedFile[] = [];
  let consumedChars = 0;
  let truncated = false;

  for (const f of productFilesList) {
    // Budget guard: stop once the accumulated product diff exceeds the cap,
    // but always emit at least the first product file.
    if (consumedChars >= maxDiffChars && changed.length > 0) {
      truncated = true;
      break;
    }
    consumedChars += f.diff.length;

    const changeType = changeTypeOf(f);
    const path = f.newPath || f.oldPath;
    const { label, grammar } = detectLanguage(path);
    const hunks = parseHunks(f.diff);

    let symbols: ChangedSymbol[] = [];
    if (grammar && changeType !== "deleted") {
      const addedRanges = hunks.flatMap((h) => h.addedLineRanges);
      if (addedRanges.length > 0) {
        const source = await getFileSource(path, meta.headSha);
        if (source != null) {
          const changeKind = changeType === "added" ? "added" : "modified";
          try {
            symbols = await mapSymbols(source, grammar, addedRanges, changeKind);
          } catch {
            symbols = [];
          }
        }
      }
    }

    const entry: ChangedFile = {
      path,
      changeType,
      language: label,
      symbols,
      hunks,
    };
    if (changeType === "renamed" && f.oldPath && f.oldPath !== path) {
      entry.oldPath = f.oldPath;
    }
    changed.push(entry);
  }

  return {
    mr: { title: meta.title, description: meta.description },
    files: changed,
    stats: { totalFiles, productFiles, droppedFiles },
    truncated,
  };
}
