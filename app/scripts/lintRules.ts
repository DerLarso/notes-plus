/*
 * Project rules that svelte-check, clippy and the tests cannot see. Each
 * rule guards a bug class that has slipped through before (see
 * `VERDICT.md`); `lint.ts` runs them over the app. Pure, so they are tested
 * in `lintRules.test.ts`.
 */
import ts from "typescript";

export interface Problem {
  file: string;
  line: number;
  message: string;
}

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/**
 * Index of the `>` that ends the tag whose attributes start at `from`,
 * skipping quoted values and `{...}` expressions (`onclick={() => x}`
 * has a `>` of its own). -1 when the tag never ends.
 */
export function tagEnd(text: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (depth === 0 && (c === '"' || c === "'")) quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return i;
  }
  return -1;
}

/**
 * STYLE.md: "`title` and `aria-label` on every icon-only button". A button
 * whose only content is one icon component needs both: `aria-label` for
 * screen readers, `title` for the tooltip mouse users rely on.
 */
export function iconButtonsWithoutTitle(file: string, text: string): Problem[] {
  const out: Problem[] = [];
  for (const m of text.matchAll(/<button\b/g)) {
    const start = m.index + m[0].length;
    const end = tagEnd(text, start);
    if (end === -1) continue;
    const close = text.indexOf("</button>", end);
    if (close === -1) continue;
    const attrs = text.slice(start, end);
    const inner = text.slice(end + 1, close).trim();
    // One self-closing component (`<IconX size={18} />`, `<item.icon />`).
    const iconOnly = /^<[A-Za-z][\w.]*\b[^<]*\/>$/.test(inner);
    if (!iconOnly) continue;
    const has = (name: string) => new RegExp(`(^|\\s)${name}\\s*=`).test(attrs);
    if (has("aria-label") && !has("title"))
      out.push({ file, line: lineAt(text, m.index), message: "icon-only button has aria-label but no title (STYLE.md)" });
    else if (!has("aria-label"))
      out.push({ file, line: lineAt(text, m.index), message: "icon-only button has no aria-label (STYLE.md)" });
  }
  return out;
}

/**
 * `state.current_layer` is per note: on another page it can be out of
 * range or name the Background/PDF layer. Indexing layers with it outside
 * `contentManager` skips the clamping `contentManager.activeLayer` does
 * (the plugin `addBlocks` bug). Setting it is fine; indexing is not.
 */
export function rawLayerIndex(file: string, text: string): Problem[] {
  const out: Problem[] = [];
  for (const m of text.matchAll(/\[[^\]\n]*\bcurrent_layer\s*\]/g))
    out.push({
      file,
      line: lineAt(text, m.index),
      message: "indexes layers with state.current_layer; use contentManager.activeLayer",
    });
  return out;
}

/**
 * The code a file runs, with where each part starts in the whole file. A
 * `.svelte` file runs only inside its `<script>` tags; markup is not code.
 */
function scriptParts(file: string, text: string): Array<{ code: string; offset: number }> {
  if (!file.endsWith(".svelte")) return [{ code: text, offset: 0 }];
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => ({
    code: m[1],
    offset: m.index + m[0].indexOf(">") + 1,
  }));
}

/** Whether an import clause brings in at least one value (not only types). */
function importsValues(clause: ts.ImportClause): boolean {
  if (clause.name) return true;
  const bindings = clause.namedBindings;
  if (!bindings) return false;
  return ts.isNamespaceImport(bindings) || bindings.elements.some((e) => !e.isTypeOnly);
}

/**
 * Runtime Tauri APIs (`@tauri-apps/*`, runtime bindings from `bindings.ts`, and
 * direct imports of `platform/tauri.ts`) belong behind `#lib/platform/index.ts`
 * so `TARGET=web` builds swap the backend at build time without bundling Tauri
 * glue. Pure `import type` from `bindings.ts` is allowed anywhere.
 *
 * Parsed with the TypeScript compiler rather than matched as text, so comments,
 * strings and same-line or side-effect imports are all handled correctly.
 */
export function directTauriImports(file: string, text: string): Problem[] {
  const out: Problem[] = [];
  const isImpl = file.endsWith("platform/impl.ts");
  const isTauriPackage = (spec: string) => spec.startsWith("@tauri-apps/");
  const isBindings = (spec: string) => /tauri\/bindings(\.ts)?$/.test(spec);
  const isPlatformTauri = (spec: string) =>
    !isImpl && (/platform\/tauri(\.ts)?$/.test(spec) || /^\.\.?\/tauri(\.ts)?$/.test(spec));

  for (const { code, offset } of scriptParts(file, text)) {
    const kind = /\.m?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
    const push = (node: ts.Node, message: string) =>
      out.push({ file, line: lineAt(text, offset + node.getStart(sf)), message });

    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text;
        const typeOnly = node.importClause?.isTypeOnly ?? false;
        if (isTauriPackage(spec))
          push(node, "imports @tauri-apps/* directly; route through #lib/platform/index.ts");
        else if (isBindings(spec) && !typeOnly && (!node.importClause || importsValues(node.importClause)))
          push(node, "imports runtime bindings from bindings.ts; use #lib/platform/index.ts");
        else if (isPlatformTauri(spec) && !typeOnly)
          push(node, "imports platform/tauri directly; use #lib/platform/index.ts");
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const spec = node.moduleSpecifier.text;
        const clause = node.exportClause;
        const runtime =
          !clause || !ts.isNamedExports(clause) || clause.elements.some((e) => !e.isTypeOnly);
        if (isTauriPackage(spec))
          push(node, "imports @tauri-apps/* directly; route through #lib/platform/index.ts");
        else if (isBindings(spec) && !node.isTypeOnly && runtime)
          push(node, "imports runtime bindings from bindings.ts; use #lib/platform/index.ts");
        else if (isPlatformTauri(spec) && !node.isTypeOnly)
          push(node, "imports platform/tauri directly; use #lib/platform/index.ts");
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        if (isTauriPackage(spec))
          push(node, "dynamically imports @tauri-apps/*; route through #lib/platform/index.ts");
        else if (isBindings(spec))
          push(node, "dynamically imports bindings.ts; use #lib/platform/index.ts");
        else if (isPlatformTauri(spec))
          push(node, "imports platform/tauri directly; use #lib/platform/index.ts");
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

/**
 * Packages that are tools rather than imports: they are never named in
 * source, so the usage search cannot find them.
 */
export const TOOL_PACKAGES: Record<string, string> = {
  "@tauri-apps/cli": "the `tauri` command",
  "@types/bun": "types for scripts/",
  typescript: "used by svelte-check",
  "svelte-check": "`bun run check`",
  vitest: "the test runner",
};

/** Dependencies of `pkg` that no source text mentions (removed imports leave these behind). */
export function unusedDependencies(
  pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> },
  sources: string[],
): string[] {
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  return names.filter((name) => !(name in TOOL_PACKAGES) && !sources.some((s) => s.includes(name)));
}
