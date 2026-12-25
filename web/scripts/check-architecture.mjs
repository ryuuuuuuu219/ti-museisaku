import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const layerOf = (path) => relative(root, path).replaceAll('\\', '/').split('/')[0];
const allowed = { sim: ['sim'], render: ['render', 'sim'], ui: ['ui', 'sim'], platform: ['platform', 'sim'], 'main.ts': ['ui', 'render', 'platform', 'style.css'] };

/** AST based: includes type imports, exports, import(), import-equals and require(). */
export function inspectSource(path, source, sourceRoot = root) {
  const layer = relative(sourceRoot, path).replaceAll('\\', '/').split('/')[0];
  const errors = [];
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const check = (specifier) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) { errors.push('non-literal module loading forbidden'); return; }
    if (!specifier.text.startsWith('.')) { errors.push('external or aliased imports forbidden in src'); return; }
    const target = resolve(dirname(path), specifier.text);
    const targetLayer = relative(sourceRoot, target).replaceAll('\\', '/').split('/')[0];
    if (!(allowed[layer] ?? []).includes(targetLayer)) errors.push(`${layer} -> ${targetLayer} forbidden`);
    if (/\.(?:js|mjs|cjs|json)$/.test(target)) errors.push('non-TypeScript module forbidden in src');
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) check(node.moduleSpecifier);
    }
    if (ts.isImportTypeNode(node)) check(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    if (ts.isImportEqualsDeclaration(node)) errors.push('import-equals forbidden');
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) check(node.arguments[0]);
    if (ts.isIdentifier(node) && ['eval', 'Function'].includes(node.text)) errors.push('runtime code generation forbidden');
    if (layer === 'sim') {
      if (ts.isIdentifier(node) && ['Date', 'performance', 'crypto', 'globalThis', 'window', 'document'].includes(node.text)) errors.push('ambient clock/random/DOM forbidden in sim');
      // Reject Math aliases/destructuring too: only explicitly allowlisted deterministic Math members may be accessed.
      if (ts.isIdentifier(node) && node.text === 'Math' && !(ts.isPropertyAccessExpression(node.parent) && ['imul','floor','log10','sign','max','min','hypot','sqrt','sin','cos','atan2','PI'].includes(node.parent.name.text) && node.parent.expression === node)) errors.push('Math access forbidden in sim (except approved deterministic functions)');
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  if (ast.referencedFiles.length || ast.typeReferenceDirectives.length || ast.libReferenceDirectives.length) errors.push('triple-slash references forbidden');
  return errors;
}

function walk(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(resolve(dir, entry.name)) : [resolve(dir, entry.name)]); }
export function checkArchitecture() {
  const errors = [];
  for (const path of walk(root)) {
    if (path.endsWith('.css') && layerOf(path) === 'style.css') continue;
    if (!path.endsWith('.ts')) { errors.push(`${path}: only .ts source allowed`); continue; }
    for (const message of inspectSource(path, readFileSync(path, 'utf8'))) errors.push(`${relative(root, path)}: ${message}`);
  }
  return errors;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkArchitecture();
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
  else console.log('Architecture PASS: main -> ui/render/platform -> sim; no ambient nondeterminism in sim');
}
