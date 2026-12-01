import { describe, expect, test } from 'bun:test';
import plugin from '../templates/plugins/fix-link-escapes.mjs';

/** Just enough of an mdast node for these trees; the plugins only read these fields. */
type TestNode = {
  type: string;
  url?: string;
  value?: string;
  typst?: string;
  children?: TestNode[];
};

function run(tree: TestNode) {
  plugin.transforms[0].plugin({}, {})(tree);
  return tree;
}

const link = (url: string, children: TestNode[]): TestNode => ({ type: 'link', url, children });
const text = (value: string): TestNode => ({ type: 'text', value });

describe('fix-link-escapes (JDH-094)', () => {
  test('a URL with "&" becomes raw Typst, with the ampersand unescaped', () => {
    const url = 'https://data.un.org/Data.aspx?q=internet&d=ITU&f=ind1Code%3AI99H';
    const tree = {
      type: 'root',
      children: [{ type: 'paragraph', children: [link(url, [text(url)])] }],
    };
    run(tree);
    const node = tree.children[0].children[0] as { type: string; typst: string };
    expect(node.type).toBe('raw');
    expect(node.typst).toBe(`#link("${url}", "${url}")`);
    // The two faults this ticket is about: no backslash anywhere, and one link only.
    expect(node.typst).not.toInclude('\\&');
    expect(node.typst.match(/#link\(/g)).toHaveLength(1);
  });

  test('link text that differs from the URL is kept', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [link('https://ex.com/a?x=1&y=2', [text('UNData')])] },
      ],
    };
    run(tree);
    expect(tree.children![0].children![0].typst).toBe(
      '#link("https://ex.com/a?x=1&y=2", "UNData")',
    );
  });

  test('a URL with "_" becomes raw Typst too', () => {
    // 6ig87tC5GKjQ: MyST wrote `…/004\_Tec\_Creator.docx` into the PDF link target.
    const url =
      'https://github.com/jdh-observer/6ig87tC5GKjQ/blob/main/script/transcripts/004_Tec_Creator.docx';
    const tree = {
      type: 'root',
      children: [{ type: 'paragraph', children: [link(url, [text('conversation 4')])] }],
    };
    run(tree);
    const node = tree.children[0].children[0] as { type: string; typst: string };
    expect(node.type).toBe('raw');
    expect(node.typst).toBe(`#link("${url}", "conversation 4")`);
    expect(node.typst).not.toInclude('\\_');
  });

  test('every character MyST escapes in a URL takes the raw path', () => {
    // myst-to-typst's `hrefOnlyReplacements`, as bundled in mystmd 1.13.0.
    for (const char of ['&', '`', '$', '#', '_', '*', '{', '}', '[', ']', '^', '@', ';']) {
      const node = link(`https://ex.com/a${char}b`, [text('x')]);
      const tree = { type: 'root', children: [{ type: 'paragraph', children: [node] }] };
      run(tree);
      expect(tree.children[0].children[0].type).toBe('raw');
    }
  });

  test('a URL MyST leaves alone is left for MyST', () => {
    // None of these characters is in `hrefOnlyReplacements`, so MyST writes them verbatim.
    for (const url of ['https://ex.com/plain', 'https://ex.com/a/b-c.d?q=1+2%3A3~4!5,6']) {
      const node = link(url, [text('plain')]);
      const tree = { type: 'root', children: [{ type: 'paragraph', children: [node] }] };
      run(tree);
      expect(tree.children[0].children[0]).toBe(node);
    }
  });

  test('an unresolved internal reference is left for MyST to report', () => {
    // 7XSDVCtnbXva has three of these. Rewriting `#anchor-citations` would drop the
    // backslash but the PDF link stays dead, and MyST would stop warning about it.
    const node = link('#anchor-citations', [text('Internet Archive citations')]);
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [node] }] };
    run(tree);
    expect(tree.children[0].children[0]).toBe(node);
  });

  test('a fragment on a real URL is still rewritten', () => {
    const node = link('https://ex.com/page#sec_1', [text('section 1')]);
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [node] }] };
    run(tree);
    expect(tree.children[0].children[0].typst).toBe(
      '#link("https://ex.com/page#sec_1", "section 1")',
    );
  });

  test('a link with rich content is left alone — a string body cannot hold it', () => {
    const node = link('https://ex.com/a?x=1&y=2', [{ type: 'emphasis', children: [text('see')] }]);
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [node] }] };
    run(tree);
    expect(tree.children[0].children[0]).toBe(node);
  });

  test('an empty link body falls back to the URL, and quotes are escaped', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [link('https://ex.com/a?x=1&y=2', [])] },
        { type: 'paragraph', children: [link('https://ex.com/a?q="x"&y=2', [text('q"x"')])] },
      ],
    };
    run(tree);
    expect(tree.children![0].children![0].typst).toBe(
      '#link("https://ex.com/a?x=1&y=2", "https://ex.com/a?x=1&y=2")',
    );
    expect(tree.children![1].children![0].typst).toBe(
      '#link("https://ex.com/a?q=\\"x\\"&y=2", "q\\"x\\"")',
    );
  });

  test('typographic quotes are undone in a URL body, kept in prose', () => {
    // MyST's smartquote transform has already run, so the AST text holds “ ”.
    const url = 'https://w.uk/shine/search?query=%22sick+note%22&page=1';
    const tree = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [link(url, [text('https://w.uk/shine/search?query=“sick+note”&page=1')])],
        },
        {
          type: 'paragraph',
          children: [link('https://ex.com/a?x=1&y=2', [text('the “sick note” search')])],
        },
      ],
    };
    run(tree);
    // Straight quotes, escaped for the Typst string literal they sit in.
    expect(tree.children![0].children![0].typst).toInclude('query=\\"sick+note\\"&page=1');
    expect(tree.children![0].children![0].typst).not.toInclude('“');
    // Prose keeps the typography the rest of the document uses.
    expect(tree.children![1].children![0].typst).toInclude('the “sick note” search');
  });

  test('links nested deeper in the tree are rewritten too', () => {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'blockquote',
          children: [
            {
              type: 'paragraph',
              children: [text('see '), link('https://ex.com/a?x=1&y=2', [text('here')])],
            },
          ],
        },
      ],
    };
    run(tree);
    const para = tree.children![0].children![0];
    expect(para.children[1].type).toBe('raw');
  });
});
