import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

test('native scroll surfaces do not bounce or overscroll when their content fits', () => {
  const root = new URL('../src/', import.meta.url);
  let count = 0;
  for (const file of readdirSync(root, { encoding: 'utf8', recursive: true }).filter(name => name.endsWith('.tsx'))) {
    const source = ts.createSourceFile(file, readFileSync(new URL(file, root), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
          && /^(ScrollView|FlatList|SectionList)$/.test(node.tagName.getText(source))) {
        count += 1;
        const props = new Map(node.attributes.properties.filter(ts.isJsxAttribute)
          .map(attribute => [attribute.name.getText(source), attribute.initializer?.getText(source)]));
        const location = resolve(file) + ':' + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
        const isInbox = file === 'screens/MemberInboxScreen.tsx' && props.get('testID') === '"member-inbox-scroll"';
        if (isInbox) {
          // The message list needs just enough pull for native refresh.
          // Details still scroll only when measured content actually overflows.
          assert.equal(props.get('alwaysBounceVertical'), '{canRefresh}', location);
          assert.equal(props.get('scrollEnabled'), '{canRefresh || needsScroll}', location);
          assert.match(props.get('refreshControl') ?? '', /^\{canRefresh \?/);
          assert.match(source.getFullText(), /const canRefresh = Boolean\(riderId\) && !detail;/);
        } else {
          assert.equal(props.get('alwaysBounceVertical'), '{false}', location);
        }
        assert.equal(props.get('alwaysBounceHorizontal'), '{false}', location);
        assert.match(props.get('overScrollMode') ?? '', /^"(auto|never)"$/, location);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.ok(count > 20, 'expected to audit the native page and sheet scroll surfaces');
});
