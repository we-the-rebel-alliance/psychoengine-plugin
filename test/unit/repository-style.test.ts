import { existsSync, readdirSync, readFileSync } from "node:fs"
import { posix } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string) => readFileSync(`${root}${path}`, "utf8")
const exists = (path: string) => existsSync(`${root}${path}`)

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Capabilities", "Errors", "Development", "Release", "Licence"]
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"]

function treeFiles(directory: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(`${root}${directory}`, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) found.push(...treeFiles(path))
    else found.push(path)
  }
  return found
}

function importedName(element: ts.ImportSpecifier | ts.BindingElement): string {
  const property = element.propertyName
  if (property !== undefined && ts.isIdentifier(property)) return property.text
  return ts.isIdentifier(element.name) ? element.name.text : ""
}

function parseSource(text: string) {
  const file = ts.createSourceFile("source.ts", text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX)
  const exports: string[] = []
  const imports: { name: string; from: string }[] = []
  const declare = (node: ts.Node) => {
    const name = (node as ts.Node & { name?: ts.Identifier }).name
    if (name !== undefined && ts.isIdentifier(name)) exports.push(name.text)
  }
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined
      const clause = statement.importClause
      if (from === undefined || clause === undefined) continue
      if (clause.name !== undefined) imports.push({ name: clause.name.text, from })
      const bindings = clause.namedBindings
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) imports.push({ name: importedName(element), from })
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        imports.push({ name: "*", from })
      }
      continue
    }
    if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined
      const clause = statement.exportClause
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          exports.push(element.name.text)
          if (from !== undefined) imports.push({ name: element.propertyName?.text ?? element.name.text, from })
        }
      }
      continue
    }
    const exported =
      "modifiers" in statement && (statement as ts.HasModifiers).modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
    if (exported) {
      if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) declare(declaration)
      else declare(statement)
    }
  }
  return { exports, imports }
}

function resolveModule(importer: string, from: string): string | undefined {
  if (!from.startsWith("./") && !from.startsWith("../")) return undefined
  const base = posix.normalize(posix.join(posix.dirname(importer), from))
  if (base.startsWith("..")) return undefined
  return base.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx")
}

describe("repository style", () => {
  test("README has standard sections and contract lines", () => {
    const readme = read("README.md")
    const heads = [...readme.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!.trim().toLowerCase())
    const indices = SECTIONS.map((s) => heads.findIndex((h) => h.startsWith(s.toLowerCase())))
    expect(indices.filter((i) => i < 0)).toEqual([])
    expect([...indices].sort((a, b) => a - b)).toEqual(indices)
    const contract = /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/m.exec(readme)?.[1] ?? ""
    for (const label of CONTRACT) {
      expect(contract).toMatch(new RegExp(`^\\s*[-*]\\s+\\*\\*${label}:\\*\\*\\s+\\S`, "m"))
    }
  })

  test("package publishes nothing to npm and carries no upstream payloads", () => {
    const pkg = JSON.parse(read("package.json"))
    expect(pkg.private).toBe(true)
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()
    expect(pkg.publishConfig).toBeUndefined()
    expect(exists(".npmrc")).toBe(false)
    const tracked = [...treeFiles("src"), ...treeFiles("scripts"), ...treeFiles("bin"), ...treeFiles("manifest"), ...treeFiles("assets"), ...treeFiles("test")]
    expect(tracked.filter((path) => /\.(?:wasm|tar\.gz|tgz|zip|xz|zst)$/i.test(path))).toEqual([])
    expect(tracked.filter((path) => /(?:^|\/)(?:pe|pe\.exe|player_bg\.wasm|node|chrome|chromium)(?:\.exe)?$/.test(path))).toEqual([])
  })

  test("every export in src is imported by another file", () => {
    const sources = treeFiles("src").filter((path) => /\.tsx?$/.test(path))
    const binders = [...sources, ...treeFiles("test"), ...treeFiles("scripts")].filter((path) => /\.(?:tsx?|mjs)$/.test(path))
    const parsed = new Map(binders.map((path) => [path, parseSource(read(path))]))
    const readers = (name: string, own: string) =>
      binders.filter(
        (path) => path !== own && parsed.get(path)?.imports.some((b) => (b.name === name || b.name === "*") && resolveModule(path, b.from) === own) === true,
      )
    const orphans: string[] = []
    for (const path of sources) {
      for (const name of parsed.get(path)?.exports ?? []) {
        if (readers(name, path).length === 0) orphans.push(`${path}: ${name}`)
      }
    }
    expect(orphans).toEqual([])
  })
})
