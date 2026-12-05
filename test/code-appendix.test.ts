import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRunContext, parseConvertOptions } from '../src/engine/context.js';
import {
  codeAppendixBlock,
  codeAppendixEntries,
  codeAppendixStep,
  typstString,
} from '../src/steps/jupytext/code-appendix.js';
import { numberCellsStep } from '../src/steps/jupytext/number-cells.js';
import type { RawNotebook } from '../src/steps/shared/notebook-cells.js';

const md = (source: string) => ({ cell_type: 'markdown', source, metadata: {} });
const code = (source: string, tags?: string[]) => ({
  cell_type: 'code',
  source,
  metadata: tags ? { tags } : {},
  outputs: [],
});

const nb: RawNotebook = {
  metadata: { language_info: { name: 'python' } },
  cells: [
    md('Intro.'), // 1
    code('x = 1'), // 2
    code('import matplotlib.pyplot as plt\nplt.plot(x)', ['figure-1-*']), // 3
    code('df.head()', ['table-six-degrees-*']), // 4
    code('print("hidden")', ['hidden']), // 5
    code('y = 2'), // 6
  ],
};

describe('codeAppendixEntries', () => {
  test('lists every code cell in order with its number; figure and table source is captured with its label', () => {
    expect(codeAppendixEntries(nb)).toEqual([
      { num: 2, language: 'python', code: 'x = 1', kind: 'body', label: null },
      {
        num: 3,
        language: 'python',
        code: 'import matplotlib.pyplot as plt\nplt.plot(x)',
        kind: 'figure',
        label: 'fig:1',
      },
      { num: 4, language: 'python', code: 'df.head()', kind: 'table', label: 'table:six-degrees' },
      { num: 6, language: 'python', code: 'y = 2', kind: 'body', label: null },
    ]);
  });

  test('labels are lowercased, as MyST lowercases the identifier it emits (JDH-110)', () => {
    const caps: RawNotebook = {
      metadata: { language_info: { name: 'python' } },
      cells: [
        code('plt.plot(pca)', ['figure-plotPCA-*']),
        code('Audio(f)', ['sound-Nova-Gorica-*']),
        code('df.head()', ['table-Six-Degrees-*']),
      ],
    };
    expect(codeAppendixEntries(caps).map((e) => e.label)).toEqual([
      'fig:plotpca',
      'aud:nova-gorica',
      'table:six-degrees',
    ]);
  });

  test('a lowercase tag is left alone', () => {
    const lower: RawNotebook = {
      metadata: { language_info: { name: 'python' } },
      cells: [
        code('plt.plot(pca)', ['figure-plot-pca-*']),
        code('Audio(f)', ['sound-nova-gorica-*']),
      ],
    };
    expect(codeAppendixEntries(lower).map((e) => e.label)).toEqual([
      'fig:plot-pca',
      'aud:nova-gorica',
    ]);
  });

  test('the language comes from the kernel, python by default', () => {
    const r = { cells: [code('x <- 1')], metadata: { kernelspec: { language: 'R' } } };
    expect(codeAppendixEntries(r)[0].language).toBe('R');
    expect(codeAppendixEntries({ cells: [code('x = 1')] })[0].language).toBe('python');
  });
});

describe('escaping', () => {
  const nasty =
    'a = "q"\nb = \'s\'\nc = r"C:\\path\\n"\n# comment #1 $x$ @y <z>\nd = `cmd`\n```\ne\t= 1\r\n';

  test('backticks, quotes, backslashes and # are all inert in the literal', () => {
    const lit = typstString(nasty);
    expect(lit).not.toInclude('`');
    expect(lit).not.toInclude('\n');
    expect(lit).toInclude('\\"q\\"');
    expect(lit).toInclude('C:\\\\path\\\\n');
    expect(lit).toInclude('\\u{60}cmd\\u{60}');
    expect(lit).toInclude('# comment #1');
  });

  test('the literal decodes back to the source (Typst escapes are the JS ones used here)', () => {
    const lit = typstString(nasty);
    // Decode the escapes Typst understands: \\ \" \n \r \t \u{..}
    const decoded = lit
      .slice(1, -1)
      .replace(/\\(u\{[0-9a-f]+\}|.)/g, (_m, e: string) =>
        e.startsWith('u{')
          ? String.fromCodePoint(parseInt(e.slice(2, -1), 16))
          : (({ n: '\n', r: '\r', t: '\t' } as Record<string, string>)[e] ?? e),
      );
    expect(decoded).toBe(nasty);
  });

  test('the block holds no fence-closing line inside the raw block', () => {
    const block = codeAppendixBlock([
      { num: 2, language: 'python', code: nasty, kind: 'body', label: null },
    ]);
    const lines = block.trimEnd().split('\n');
    expect(lines[0]).toBe('```{raw:typst}');
    expect(lines.at(-1)).toBe('```');
    expect(lines.slice(1, -1).some((l) => l.startsWith('```'))).toBe(false);
    expect(block).not.toInclude('```\\n');
  });
});

describe('codeAppendixBlock', () => {
  test('one call with an array of dictionaries, trailing commas, none for a body label', () => {
    expect(codeAppendixBlock(codeAppendixEntries(nb).slice(0, 2))).toBe(
      [
        '```{raw:typst}',
        '#jdh-code-appendix((',
        '  (num: 2, lang: "python", kind: "body", label: none, code: "x = 1"),',
        '  (num: 3, lang: "python", kind: "figure", label: "fig:1", code: "import matplotlib.pyplot as plt\\nplt.plot(x)"),',
        '))',
        '```',
        '',
      ].join('\n'),
    );
  });

  test('no code, no block', () => {
    expect(codeAppendixBlock([])).toBe('');
  });
});

describe('--code-appendix flag', () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jdh-appendix-'));
    fs.writeFileSync(path.join(tmpDir, 'article.ipynb'), JSON.stringify(nb));
    fs.writeFileSync(
      path.join(tmpDir, 'article.md'),
      'Intro.\n\n```python\nx = 1\n```\n\n```python\ny = 2\n```\n',
    );
  });
  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const ctxFor = (codeAppendix: boolean) =>
    buildRunContext(
      'jupytext',
      path.join(tmpDir, 'article.md'),
      parseConvertOptions({ workdir: tmpDir, projectRoot: tmpDir, codeAppendix }),
    );

  test('it defaults to off', () => {
    expect(parseConvertOptions({}).codeAppendix).toBe(false);
    expect(codeAppendixStep.when?.(ctxFor(false))).toBe('skip');
    expect(codeAppendixStep.when?.(ctxFor(true))).toBe('run');
  });

  test('off: numbering leaves no code markers', async () => {
    await numberCellsStep.run(ctxFor(false));
    const out = fs.readFileSync(path.join(tmpDir, 'article.md'), 'utf8');
    expect(out).toInclude('jdh-cell(1)');
    expect(out).not.toInclude('jdh-code-cell');
  });

  test('on: code cells are numbered and the appendix data ends the article', async () => {
    await numberCellsStep.run(ctxFor(true));
    await codeAppendixStep.run(ctxFor(true));
    const out = fs.readFileSync(path.join(tmpDir, 'article.md'), 'utf8');
    expect(out).toInclude('jdh-code-cell(2)');
    expect(out).toInclude('jdh-code-cell(6)');
    expect(out.trimEnd().endsWith('))\n```')).toBe(true);
    expect(out).toInclude('#jdh-code-appendix((');
  });
});
