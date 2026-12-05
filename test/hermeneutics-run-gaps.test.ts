import { describe, expect, test } from 'bun:test';
import plugin from '../templates/plugins/hermeneutics.mjs';

type Node = {
  type: string;
  kind?: string;
  value?: string;
  url?: string;
  typst?: string;
  data?: Record<string, unknown>;
  children?: Node[];
};

const herm = (...children: Node[]): Node => ({ type: 'block', kind: 'hermeneutics', children });
const prose = (value = 'Some writing between two tagged cells.'): Node => ({ type: 'text', value });
const image = (url = 'media/cartoon.png'): Node => ({ type: 'image', url });
const ws = (): Node => ({ type: 'text', value: '\n' });
const code = (): Node => ({ type: 'code', value: 'x = 1' });

/**
 * The shapes a real cell actually has. Every notebook cell is a `block`; a figure is a
 * `container` holding the image and its own `caption`, and writing is a `heading` or a
 * `paragraph`. Dumped from 6ig87tC5GKjQ's tree during the build.
 */
const cell = (...children: Node[]): Node => ({ type: 'block', children });
const figure = (url = 'media/cartoon.png', cap = 'Figure 3 A cartoon'): Node => ({
  type: 'container',
  children: [
    { type: 'image', url },
    {
      type: 'caption',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: cap }] }],
    },
  ],
});
const dialogue = (value = 'Termime: I came here in 1998. Aura: And then?'): Node => ({
  type: 'container',
  kind: 'dialogue',
  children: [{ type: 'paragraph', children: [{ type: 'text', value }] }],
});
const paraCell = (value = 'In her 20-minute monologue, Termime spoke about her past.'): Node =>
  cell({ type: 'paragraph', children: [{ type: 'text', value }] });
const headingCell = (value = 'Narrating Termime\u2019s Monologue'): Node =>
  cell({ type: 'heading', depth: 2, children: [{ type: 'text', value }] });

function run(...children: Node[]): Node {
  const tree: Node = { type: 'root', children };
  plugin.transforms[0].plugin({}, {})(tree);
  return tree;
}

/** The `--no-bridge-media` marker, as `bridge-media.ts` writes it into `article.md`. */
const noBridge = (): Node => ({ type: 'raw', typst: '#jdh-no-bridge-media' });

/** Every raw node still in the tree, by its typst payload. */
function raws(tree: Node): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.type === 'raw') out.push(n.typst ?? n.value ?? '');
    (n.children ?? []).forEach(walk);
  };
  walk(tree);
  return out;
}

/** The opening/closing wrappers each hermeneutics block ended up with. */
function brackets(tree: Node): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.type === 'raw' && n.typst?.includes('hermeneutics-block[')) out.push('[');
    else if (n.type === 'raw' && n.typst?.trim() === ']') out.push(']');
    (n.children ?? []).forEach(walk);
  };
  walk(tree);
  return out;
}

/**
 * JDH-092. The hermeneutics tag is not applied consistently: 6ig87tC5GKjQ has figures
 * sitting untagged between tagged cells, which split one run and left the figures outside
 * the band. The website paints the region continuously.
 */
describe('a hermeneutics run reaches over media (JDH-092)', () => {
  test('two adjacent cells already share one block', () => {
    expect(brackets(run(herm(prose()), herm(prose())))).toEqual(['[', ']']);
  });

  test('a figure cell between two cells no longer splits the run', () => {
    const tree = run(herm(prose()), cell(figure()), herm(prose()));
    // One block open, one close: the figure and its caption fall inside it.
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test("a figure's caption rides inside the container, so it comes along", () => {
    const tree = run(
      herm(prose()),
      cell(figure('media/cartoon.png', 'A cartoon produced by citizen scientists')),
      herm(prose()),
    );
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('a heading after a figure ends the run (6ig87tC5GKjQ cells 77-78)', () => {
    // The regression this rule was rewritten for: the run reached over the video at cell
    // 76 and kept going across a section heading and its paragraph to rejoin cell 79,
    // painting both teal. Flattening had made the heading indistinguishable from a
    // caption, so the span had no way to stop.
    const tree = run(herm(prose()), cell(figure()), headingCell(), paraCell(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a paragraph cell on its own still ends the run', () => {
    const tree = run(herm(prose()), paraCell(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a heading cell on its own still ends the run', () => {
    const tree = run(herm(prose()), headingCell(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a cell of region markers only is transparent', () => {
    const tree = run(herm(prose()), cell({ type: 'comment', value: ' #region ' }), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('several figures in a row all fall inside', () => {
    const tree = run(herm(prose()), image('a.png'), image('b.png'), image('c.png'), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('prose between two cells still ends the run', () => {
    // Which layer a piece of writing belongs to is editorial, not something to infer from
    // its neighbours — guessing wrong paints narrative text teal.
    const tree = run(herm(prose()), prose('A paragraph of narrative.'), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('prose before a figure still ends the run', () => {
    const tree = run(herm(prose()), prose('Narrative.'), image(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a code cell ends the run and emits no wrapper of its own (JDH-099)', () => {
    // Executable code is grey in every layer, so it takes no teal wrapper — but it still
    // ends the run, leaving one block before it and one after.
    const tree = run(herm(prose()), image(), herm(code()), image(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('whitespace and raw directives never end a run', () => {
    const tree = run(
      herm(prose()),
      ws(),
      { type: 'raw', typst: '#figure(' },
      image(),
      { type: 'comment', value: 'x' },
      ws(),
      herm(prose()),
    );
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('brackets stay balanced however the run is broken up', () => {
    const tree = run(
      herm(prose()),
      image(),
      herm(prose()),
      prose('Narrative.'),
      herm(prose()),
      image(),
      herm(prose()),
    );
    const b = brackets(tree);
    expect(b.filter((x) => x === '[').length).toBe(b.filter((x) => x === ']').length);
    expect(b).toEqual(['[', ']', '[', ']']);
  });

  test('a trailing figure does not leave the run open', () => {
    const tree = run(herm(prose()), image());
    expect(brackets(tree)).toEqual(['[', ']']);
  });
});

/**
 * JDH-109. A dialogue arrives as a `container`, the same node type a figure arrives as, so
 * the media rule used to reach over it. But a dialogue carries its own layer on the
 * website — the Termime/Aura dialogue in 6ig87tC5GKjQ is `ArticleCell narrative`, white,
 * while the dialogue before it is `ArticleCell hermeneutics`, teal — and it is a primary
 * source, not an illustration, so a run must stop at it.
 */
describe('a hermeneutics run does not reach over a dialogue (JDH-109)', () => {
  test('a dialogue cell between two cells splits the run', () => {
    const tree = run(herm(prose()), cell(dialogue()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a bare dialogue container between two cells splits the run', () => {
    const tree = run(herm(prose()), dialogue(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a figure still bridges, a dialogue beside it does not', () => {
    const tree = run(herm(prose()), cell(figure()), cell(dialogue()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });
});

/**
 * JDH-100 meets JDH-061. A markdown-cell fence inside hermeneutics used to end the run,
 * because the run skipped any cell holding a `code` node (JDH-074, so the HERMENEUTICS
 * CODE markers had clean edges). JDH-099 turned those markers off, and markdown code never
 * drew them, so the band must run straight through it as it does on the website.
 */
describe('markdown code does not break the band (JDH-100)', () => {
  const mdCode = (): Node => ({ type: 'code', class: 'jdh-markdown-code', value: 'id: 2' });

  test('a markdown-code cell stays inside the run', () => {
    const tree = run(herm(prose()), herm(mdCode()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('two markdown-code cells in a row stay inside', () => {
    const tree = run(herm(prose()), herm(mdCode()), herm(mdCode()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('an executed code cell ends the run and takes no wrapper', () => {
    const tree = run(herm(prose()), herm(code()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('a cell mixing prose and markdown code still joins', () => {
    const tree = run(herm(prose()), herm(prose(), mdCode()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('a cell mixing markdown code and executed code does not join', () => {
    // Mixed content still carries prose-like markdown code, so it keeps its teal wrapper.
    const tree = run(herm(prose()), herm(mdCode(), code()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']', '[', ']']);
  });
});

/**
 * JDH-092 made switchable. Bridging is on by default, so a build with no new flags is
 * unchanged; `--no-bridge-media` writes a `{raw:typst}` marker into `article.md`, which is
 * how a CLI value reaches a plugin here — myst calls the attacher as
 * `plugin(undefined, {select, selectAll})` and the vfile carries only `.path`.
 */
describe('media bridging is switchable (JDH-092)', () => {
  test('on by default: a figure cell between two cells bridges', () => {
    // Same shape as 'a figure cell between two cells no longer splits the run' above,
    // restated here as the baseline the marker is measured against.
    expect(brackets(run(herm(prose()), cell(figure()), herm(prose())))).toEqual(['[', ']']);
  });

  test('with the marker: the same figure cell splits the run again', () => {
    const tree = run(noBridge(), herm(prose()), cell(figure()), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('with the marker: a bare image between two cells splits the run', () => {
    const tree = run(noBridge(), herm(prose()), image(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('the marker is found wherever it sits, including inside a cell', () => {
    // The sequence walk stops at every `block`, and the marker written into article.md
    // lands inside one, so it is taken out by a recursive pass of its own.
    const tree = run(herm(prose()), cell(figure()), herm(prose()), cell(noBridge()));
    expect(brackets(tree)).toEqual(['[', ']', '[', ']']);
  });

  test('the marker does not survive into the output tree', () => {
    const tree = run(noBridge(), herm(prose()), cell(figure()), herm(prose()));
    // jdh-typst-template has no #jdh-no-bridge-media function, so nothing may reach Typst.
    expect(raws(tree).some((r) => r.includes('jdh-no-bridge-media'))).toBe(false);
  });

  test('whitespace and ordinary raw markers still never end a run with the marker present', () => {
    const tree = run(noBridge(), herm(prose()), ws(), herm(prose()));
    expect(brackets(tree)).toEqual(['[', ']']);
  });

  test('a dialogue splits the run in either mode (JDH-109)', () => {
    // The point of having both switches: re-enabling bridging must not resurrect JDH-109.
    expect(brackets(run(herm(prose()), cell(dialogue()), herm(prose())))).toEqual([
      '[',
      ']',
      '[',
      ']',
    ]);
    expect(brackets(run(noBridge(), herm(prose()), cell(dialogue()), herm(prose())))).toEqual([
      '[',
      ']',
      '[',
      ']',
    ]);
  });
});
