import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The edge rule's 300 (README "How the 300 was derived") assumes one view is
 * one Worker request: Next's default prefetching turns each distinct link on
 * screen into extra requests (28 for `/` when it was measured). So every
 * `next/link` element under app/ and components/ must say `prefetch={false}`.
 */
const ROOTS = ["app", "components"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Each `next/link` element in a file, by line, and whether it sets `prefetch={false}`. */
function linksIn(path: string): { line: number; ok: boolean }[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === "next/link") {
      const name = statement.importClause?.name?.text;
      if (name) names.add(name);
    }
  }
  const found: { line: number; ok: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && names.has(node.tagName.getText(source))) {
      const prefetch = node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(source) === "prefetch");
      const value = prefetch && ts.isJsxAttribute(prefetch) ? prefetch.initializer : undefined;
      const ok = !!value && ts.isJsxExpression(value) && value.expression?.kind === ts.SyntaxKind.FalseKeyword;
      found.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, ok });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("links", () => {
  const links = ROOTS.flatMap(sourceFiles).flatMap((path) => linksIn(path).map((link) => ({ ...link, at: `${path}:${link.line}` })));

  it("finds the app's links", () => {
    expect(links.length).toBeGreaterThan(20);
  });

  it("every next/link under app/ and components/ sets prefetch={false}", () => {
    expect(links.filter((link) => !link.ok).map((link) => link.at)).toEqual([]);
  });
});
