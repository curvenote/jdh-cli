import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin from '../templates/plugins/hermeneutics.mjs';
import { buildRunContext, parseConvertOptions } from '../src/engine/context.js';
import { bridgeMediaStep, NO_BRIDGE_MEDIA_MARKER } from '../src/steps/jupytext/bridge-media.js';
import { processArticle as wrapTaggedCells } from '../src/steps/jupytext/improve-hermeneutics-blocks.js';

interface Node {
  type: string;
  kind?: string;
  typst?: string;
  children?: Node[];
}

const run = (tree: Node) => {
  plugin.transforms[0].plugin()(tree);
  return tree;
};
/** The typst wrappers the transform adds around a block, as a pair of booleans. */
const wrappers = (node: Node) => ({
  opens: node.children[0]?.typst === '#hermeneutics-block[\n',
  closes: node.children[node.children.length - 1]?.typst === '\n]',
});
const prose = () => ({
  type: 'block',
  kind: 'hermeneutics',
  children: [{ type: 'paragraph', children: [{ type: 'text', value: 'commentary' }] }],
});
const withCode = () => ({
  type: 'block',
  kind: 'hermeneutics',
  children: [{ type: 'code', lang: 'python', value: 'import pandas' }],
});
const cellMarker = () => ({ type: 'raw', typst: '#jdh-cell(9)' });

describe('hermeneutics blocks', () => {
  test('one cell opens and closes its own block', () => {
    const tree = run({ type: 'root', children: [prose()] });
    expect(wrappers(tree.children[0])).toEqual({ opens: true, closes: true });
  });

  test('consecutive prose cells share one block (JDH-061)', () => {
    const tree = run({
      type: 'root',
      children: [prose(), cellMarker(), prose(), cellMarker(), prose()],
    });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: true, closes: false },
      { opens: false, closes: false },
      { opens: false, closes: true },
    ]);
  });

  test('a cell that is only executable code gets no teal wrapper (JDH-099)', () => {
    // Executable code is grey in every layer, and narrative-code.mjs supplies that grey.
    // A teal wrapper here would frame the grey block, which is not what JDH's mockup shows.
    const tree = run({ type: 'root', children: [withCode(), cellMarker(), withCode()] });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: false, closes: false },
      { opens: false, closes: false },
    ]);
  });

  test('a code cell still ends the prose run before it (JDH-074)', () => {
    // The prose block closes; the code cell itself emits nothing and is drawn grey.
    const tree = run({ type: 'root', children: [prose(), cellMarker(), withCode()] });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: true, closes: true },
      { opens: false, closes: false },
    ]);
  });

  test('code nested inside a container keeps its wrapper — it may not be only code (JDH-074)', () => {
    const nested = {
      type: 'block',
      kind: 'hermeneutics',
      children: [
        { type: 'container', children: [{ type: 'code', lang: 'python', value: 'x = 1' }] },
      ],
    };
    const tree = run({ type: 'root', children: [prose(), cellMarker(), nested] });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: true, closes: true },
      { opens: true, closes: true },
    ]);
  });

  test('prose cells either side of a code cell do not join across it', () => {
    const tree = run({
      type: 'root',
      children: [prose(), cellMarker(), withCode(), cellMarker(), prose()],
    });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: true, closes: true },
      { opens: false, closes: false },
      { opens: true, closes: true },
    ]);
  });

  test('content between two cells keeps them apart', () => {
    const tree = run({
      type: 'root',
      children: [
        prose(),
        { type: 'paragraph', children: [{ type: 'text', value: 'main text' }] },
        prose(),
      ],
    });
    const blocks = tree.children.filter((n: Node) => n.kind === 'hermeneutics');
    expect(blocks.map(wrappers)).toEqual([
      { opens: true, closes: true },
      { opens: true, closes: true },
    ]);
  });
});

describe('wrapping tagged cells in :::{hermeneutics} (JDH-066)', () => {
  const cell = (fence: string) => `Prose.\n\n${fence}\nimport re\n\`\`\`\n\nAfter.`;

  test('tags= as the only attribute', () => {
    const { content, codeBlocksWrapped } = wrapTaggedCells(cell('```python tags=["hermeneutics"]'));
    expect(codeBlocksWrapped).toBe(1);
    expect(content).toContain(':::{hermeneutics}\n\n```python\nimport re\n```\n:::');
  });

  test('tags= after the attributes Jupytext writes for a figure cell', () => {
    const fence =
      '```python jdh={"module": "object", "object": {"source": ["PCA"], "type": "image"}} tags=["hermeneutics", "narrative"]';
    const { content, codeBlocksWrapped } = wrapTaggedCells(cell(fence));
    expect(codeBlocksWrapped).toBe(1);
    expect(content).toContain(':::{hermeneutics}');
    // The redundant hermeneutics tag goes; every other attribute survives.
    expect(content).toContain(
      '```python jdh={"module": "object", "object": {"source": ["PCA"], "type": "image"}} tags=["narrative"]',
    );
  });

  test('tags= after editable/slideshow attributes', () => {
    const fence =
      '```python editable=true slideshow={"slide_type": ""} tags=["hermeneutics", "narrative"]';
    const { content, codeBlocksWrapped } = wrapTaggedCells(cell(fence));
    expect(codeBlocksWrapped).toBe(1);
    expect(content).toContain(
      '```python editable=true slideshow={"slide_type": ""} tags=["narrative"]',
    );
  });

  test('a cell without the tag is left alone', () => {
    const md = cell('```python editable=true tags=["narrative"]');
    expect(wrapTaggedCells(md)).toEqual({ content: md, regionsConverted: 0, codeBlocksWrapped: 0 });
  });
});

describe('--no-bridge-media flag', () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jdh-bridge-'));
    fs.writeFileSync(path.join(tmpDir, 'article.md'), 'Intro.\n');
  });
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const ctxFor = (bridgeMedia?: boolean) =>
    buildRunContext(
      'jupytext',
      path.join(tmpDir, 'article.md'),
      parseConvertOptions({ workdir: tmpDir, projectRoot: tmpDir, bridgeMedia }),
    );

  test('it defaults to on, and --no-bridge-media turns it off', () => {
    // Commander's negation form leaves the option undefined unless --no-bridge-media is
    // given, so an absent option must read as true.
    expect(parseConvertOptions({}).bridgeMedia).toBe(true);
    expect(parseConvertOptions({ bridgeMedia: false }).bridgeMedia).toBe(false);
    expect(bridgeMediaStep.when?.(ctxFor(undefined))).toBe('skip');
    expect(bridgeMediaStep.when?.(ctxFor(true))).toBe('skip');
    expect(bridgeMediaStep.when?.(ctxFor(false))).toBe('run');
  });

  test('off: the marker ends the article', async () => {
    await bridgeMediaStep.run(ctxFor(false));
    const out = fs.readFileSync(path.join(tmpDir, 'article.md'), 'utf8');
    expect(out).toInclude('#jdh-no-bridge-media');
    expect(out.endsWith(NO_BRIDGE_MEDIA_MARKER)).toBe(true);
  });

  test('on: the article is untouched, so a build with no new flags is unchanged', async () => {
    const before = fs.readFileSync(path.join(tmpDir, 'article.md'), 'utf8');
    expect(bridgeMediaStep.when?.(ctxFor(true))).toBe('skip');
    expect(fs.readFileSync(path.join(tmpDir, 'article.md'), 'utf8')).toBe(before);
  });
});
