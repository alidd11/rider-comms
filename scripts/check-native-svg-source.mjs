// The SVG dependency still has upstream parser advisories. Product code draws
// native primitives using trusted JSX; it must not add access to SVG XML/CSS
// or URI parsers until those upstream dependencies are safely upgraded.
// This is a source-level regression guard, not an assertion of dependency
// remediation, bundle absence, or protection against deliberate obfuscation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const allowedPrimitives = new Set([
  'default', 'Svg', 'G', 'Path', 'Circle', 'Ellipse', 'Rect', 'Line',
  'Polyline', 'Polygon', 'Defs', 'ClipPath', 'LinearGradient', 'RadialGradient', 'Stop',
  // Type-only or value imports of these names cannot expose a parser.
  'SvgProps', 'GProps', 'PathProps', 'CircleProps', 'EllipseProps', 'RectProps',
  'LineProps', 'PolylineProps', 'PolygonProps', 'DefsProps', 'ClipPathProps',
  'LinearGradientProps', 'RadialGradientProps', 'StopProps',
]);

// Disallow deep entrypoints and direct dependencies that could bypass the
// package's static component boundary. Package paths through node_modules are
// also recognised, e.g. an explicit relative import or re-export.
const restrictedModule = /(?:^|\/)(?:react-native-svg|css-select|css-what|domutils)(?:\/|$)/;

function constantString(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) {
    return constantString(node.expression);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = constantString(node.left);
    const right = constantString(node.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const part of node.templateSpans) {
      const value = constantString(part.expression);
      if (value === undefined) return undefined;
      text += value + part.literal.text;
    }
    return text;
  }
  return undefined;
}

function explicitPrimitives(clause) {
  if (!clause) return false;
  // A default import is Svg itself. An import with no default binding must
  // have an explicit list; namespace imports expose the complete parser API.
  if (ts.isImportClause(clause)) {
    const bindings = clause.namedBindings;
    return (!bindings || (ts.isNamedImports(bindings)
      && bindings.elements.every(element => allowedPrimitives.has((element.propertyName ?? element.name).text))))
      && Boolean(clause.name || bindings);
  }
  // export { Path as MyPath } from 'react-native-svg' is allowed; export *
  // and namespace exports would re-expose parsing helpers.
  return ts.isNamedExports(clause)
    && clause.elements.every(element => allowedPrimitives.has((element.propertyName ?? element.name).text));
}

export function svgSourceViolations(path, text) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const issues = [];
  const report = (node, detail) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    issues.push(`${path}:${line + 1}:${character + 1}: ${detail}`);
  };
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (specifier) {
        const moduleName = constantString(specifier);
        if (moduleName && restrictedModule.test(moduleName)) {
          const clause = ts.isImportDeclaration(node) ? node.importClause : node.exportClause;
          if (moduleName !== 'react-native-svg' || !explicitPrimitives(clause)) {
            report(specifier, 'Use only explicit, approved react-native-svg primitive imports/exports; parser APIs and subpaths are prohibited.');
          }
          // A declaration has already been checked; do not report its module
          // literal again. Its other syntax cannot contain another import.
          return;
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const loader = node.expression;
      const isModuleLoader = loader.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(loader) && loader.text === 'require')
        || (ts.isPropertyAccessExpression(loader) && ts.isIdentifier(loader.expression)
          && loader.expression.text === 'require' && loader.name.text === 'resolve');
      if (isModuleLoader && (!node.arguments[0] || constantString(node.arguments[0]) === undefined)) {
        report(node, 'Computed module loading cannot be reviewed for prohibited parser access; use a static module specifier.');
        return;
      }
    }

    // Restrict all remaining constant references, not just direct require()
    // calls: aliases, dynamic import(), import types, require.resolve(),
    // computed literal concatenation, and module-variable assignment.
    const moduleName = constantString(node);
    if (moduleName && restrictedModule.test(moduleName)) {
      report(node, 'Dynamic or indirect access to react-native-svg/parser modules is prohibited; use explicit primitive imports.');
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return issues;
}

function selfTest() {
  const safe = [
    "import Svg, { Circle, Path as Curve } from 'react-native-svg';",
    "import { default as Svg, type SvgProps } from 'react-native-svg';",
    "export { Path as RoutePath } from 'react-native-svg';",
    "import type { PathProps } from 'react-native-svg';",
    "// import { SvgXml } from 'react-native-svg';\nconst Path = 'ordinary text';",
    "const asset = require('../assets/logo.png');\nimport('./other-screen');",
    "const SvgUri = 'unrelated local name';",
    "const library = require('react-native' + '/Libraries');",
  ];
  const unsafe = [
    "import { SvgCss as Shape } from 'react-native-svg';",
    "import Svg, { SvgXml } from 'react-native-svg';",
    "import { SvgCssUri, SvgUri } from 'react-native-svg';",
    "import { parse, inlineStyles, SvgFromXml } from 'react-native-svg';",
    "import { SvgWithCss, SvgWithCssUri, SvgFromUri, LocalSvg } from 'react-native-svg';",
    "import * as SVG from 'react-native-svg'; const Parser = SVG['SvgXml'];",
    "import 'react-native-svg';",
    "export * from 'react-native-svg';",
    "export * as Shapes from 'react-native-svg';",
    "export { SvgXml as RoutePath } from 'react-native-svg';",
    "import { SvgCss } from 'react-native-svg/css';",
    "import Path from 'react-native-svg/lib/module/elements/Path';",
    "const { SvgUri } = require('react-native-svg');",
    "const loader = require; loader('react-native-svg');",
    "const mod = 'react-native-svg'; import(mod);",
    "import('react-native-' + 'svg');",
    "import(`react-native-${'svg'}`);",
    "const parser = require.resolve('react-native-svg/css');",
    "const prefix = 'react-native-'; const suffix = 'svg'; import(prefix + suffix);",
    "const module = getModuleName(); require(module);",
    "import SVG = require('react-native-svg');",
    "type SvgXml = typeof import('react-native-svg').SvgXml;",
    "import { parse } from 'css-what';",
    "const css = require('../../node_modules/css-select');",
    "import { find } from 'domutils';",
  ];
  for (const text of safe) assert.deepEqual(svgSourceViolations('safe.tsx', text), [], text);
  for (const text of unsafe) assert.ok(svgSourceViolations('unsafe.tsx', text).length > 0, text);
  console.log(`SVG source guard self-tests passed (${safe.length} safe, ${unsafe.length} parser-access cases)`);
}

async function main(root) {
  selfTest();
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'mobile', 'social/mobile', 'shared/src'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(path => /\.[cm]?[jt]sx?$/.test(path)
      && !/(?:^|\/)(?:tests(?:-jest)?|__tests__|fixtures|node_modules|dist|coverage|\.expo)(?:\/|$)/.test(path)
      && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path));
  // Git can list a tracked file twice when working files are partially staged;
  // always inspect the current working file once. Missing files fail the guard
  // rather than silently losing coverage; stage intended deletions first.
  const paths = [...new Set(files)];
  assert.ok(paths.some(path => path.startsWith('mobile/src/')), 'Rider source scope is missing');
  assert.ok(paths.some(path => path.startsWith('social/mobile/src/')), 'Social source scope is missing');
  const issues = [];
  for (const path of paths) issues.push(...svgSourceViolations(path, await readFile(resolve(root, path), 'utf8')));
  assert.equal(issues.length, 0, `Potential SVG parser access:\n${issues.join('\n')}`);
  console.log(`Native SVG source guard passed (${paths.length} Rider, Social and shared source files; static primitives only)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The optional root is for isolated verification; default is this checkout.
  await main(process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('..', import.meta.url)));
}
