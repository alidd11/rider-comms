import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const base = '@expo/vector-icons';
const allowed = new Set([base + '/Ionicons', base + '/MaterialCommunityIcons']);

function iconImportIssues(source: string, path: string): { issues: string[]; packs: string[] } {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const issues: string[] = [];
  const packs: string[] = [];
  function visit(node: ts.Node): void {
    const moduleSpecifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
        ? node.arguments[0]
        : undefined;
    if (moduleSpecifier && ts.isStringLiteralLike(moduleSpecifier)
      && (moduleSpecifier.text === base || moduleSpecifier.text.startsWith(base + '/'))) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      if (!allowed.has(moduleSpecifier.text) || !ts.isImportDeclaration(node)
        || !node.importClause?.name || node.importClause.namedBindings) {
        issues.push(`${path}:${line} must use a direct default import from a used icon family`);
      } else {
        packs.push(moduleSpecifier.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { issues, packs };
}

test('checks module use rather than matching strings in comments or labels', () => {
  assert.deepEqual(iconImportIssues(`// ${base}
    import Ionicons from '${base}/Ionicons';
    const caption = '${base}';`, 'fixture.tsx'), { issues: [], packs: [base + '/Ionicons'] });
});

test('rejects barrel imports, namespace imports, and accidental extra icon families', () => {
  const { issues } = iconImportIssues(`
    import { Ionicons } from '${base}';
    import * as Icons from '${base}';
    import { Ionicons as Icon } from '${base}/Ionicons';
    export { default } from '${base}/Ionicons';
    const glyph = require('${base}');
    const asyncGlyph = import('${base}/FontAwesome');`, 'fixture.tsx');
  assert.equal(issues.length, 6);
});

test('the app loads only the two direct icon families it renders', () => {
  const mobile = fileURLToPath(new URL('..', import.meta.url));
  const paths = ['App.tsx', ...readdirSync(join(mobile, 'src'), { recursive: true, encoding: 'utf8' })
    .filter(path => /\.[jt]sx?$/.test(path)).map(path => join('src', path))];
  const results = paths.map(path => iconImportIssues(readFileSync(join(mobile, path), 'utf8'), path));
  assert.deepEqual(results.flatMap(result => result.issues), []);
  assert.deepEqual(new Set(results.flatMap(result => result.packs)), allowed);
});
