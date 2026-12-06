import { describe, expect, test } from 'bun:test';
import narrativeCode from '../templates/plugins/narrative-code.mjs';

type TestNode = {
  type: string;
  typst?: string;
  lang?: string;
  value?: string;
  children?: TestNode[];
};

const code = (value: string): TestNode => ({ type: 'code', lang: 'python', value });
const marker = (n: number): TestNode => ({ type: 'raw', typst: `#jdh-code-cell(${n})` });
const root = (...children: TestNode[]): TestNode => ({ type: 'root', children });

function run(tree: TestNode) {
  narrativeCode.transforms[0].plugin()(tree);
  return tree;
}

/** The typst of every raw node, in order, with the code nodes shown as `<code>`. */
const flat = (tree: TestNode) =>
  (tree.children ?? []).map((c) => (c.type === 'raw' ? c.typst : `<${c.type}>`));

describe('narrative-code labels (code appendix)', () => {
  test('labels a block after its closing bracket from the marker before it', () => {
    const tree = run(root(marker(70), code('x = 1')));
    expect(flat(tree)).toEqual([
      '#jdh-code-cell(70)',
      '#narrative-code-block[\n',
      '<code>',
      '\n]#label("jdh-code-70")',
    ]);
  });

  test('a marker outside a directive reaches the code nested inside it', () => {
    const tree = run(root(marker(5), { type: 'block', children: [code('a')] }, code('b')));
    const block = (tree.children ?? [])[1];
    expect((block.children ?? []).map((c) => c.typst)).toEqual([
      '#narrative-code-block[\n',
      undefined,
      '\n]#label("jdh-code-5")',
    ]);
    // The marker is used up: the next code cell carries none.
    expect((tree.children ?? [])[tail(tree)].typst).toBe('\n]');
  });

  test('without a marker the output is unchanged', () => {
    const tree = run(root(code('x = 1')));
    expect(flat(tree)).toEqual(['#narrative-code-block[\n', '<code>', '\n]']);
  });
});

const tail = (tree: TestNode) => (tree.children ?? []).length - 1;
