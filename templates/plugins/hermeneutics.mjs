/**
 * MyST plugin: `hermeneutics` directive.
 *
 * Registers a colon-fenced directive
 *
 *   :::{hermeneutics}
 *   ...content...
 *   :::
 *
 * that emits a MyST `block` AST node with `kind: 'hermeneutics'`. This makes
 * hermeneutic commentary first-class in the AST so downstream renderers
 * (HTML themes, the JDH typst template, JATS, etc.) can target it via
 * `block[kind=hermeneutics]` instead of having to pattern-match on the
 * legacy jupytext `tags=["hermeneutics"]` metadata.
 *
 * The body is parsed as MyST (so prose, links, citations, fenced code blocks
 * etc. all keep working) and attached as the block's children.
 *
 * Wiring:
 * - Bundled with jdh-cli under `templates/plugins/` and copied into
 *   `_improved/plugins/` on every `improve` run.
 * - `initMystConfig` registers all bundled plugins in `project.plugins`.
 * - `improve-hermeneutics-blocks.ts` rewrites jupytext `hermeneutics` regions
 *   and tagged Python cells into `:::{hermeneutics} ... :::` blocks.
 * - A document transform inserts `raw.typst` wrappers so PDF export emits
 *   each hermeneutics block as `#hermeneutics-block[...]` (see `jdh.typ`).
 *
 * Refs:
 * - https://mystmd.org/guide/javascript-plugins
 * - https://mystmd.org/guide/plugins-ast
 * - https://mystmd.org/guide/blocks      (block AST node)
 */

const hermeneuticsDirective = {
  name: 'hermeneutics',
  doc: 'Mark a block of content (prose, code, or mixed) as hermeneutic commentary. Emits a block AST node with kind="hermeneutics".',
  body: {
    type: 'myst',
    doc: 'Block body. Parsed as MyST so prose, citations, fenced code blocks etc. all work inside.',
  },
  run(data) {
    return [
      {
        type: 'block',
        kind: 'hermeneutics',
        children: data.body ?? [],
      },
    ];
  },
};

/**
 * Document transform: wraps `block[kind=hermeneutics]` for typst export.
 *
 * Inserts `raw` nodes whose `typst` field `myst-to-typst` writes verbatim
 * (see mystmd `packages/myst-to-typst/src/index.ts`, `raw` handler).
 */
/** A fence an author typed into a markdown cell, marked by the pipeline (JDH-100). */
function isMarkdownCode(node) {
  return typeof node?.class === 'string' && node.class.split(/\s+/).includes('jdh-markdown-code');
}

/**
 * True if `node` holds an *executed* code block anywhere inside it.
 *
 * Markdown code does not count. It carries no margin markers of its own and takes the
 * background of its layer, so a cell holding one must not break the band — on the website
 * the region runs straight through it (JDH-100).
 */
function hasCode(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'code') return !isMarkdownCode(node);
  return Array.isArray(node.children) && node.children.some(hasCode);
}

/**
 * A hermeneutics cell joins its neighbours only if it holds no code. A code cell
 * draws its own HERMENEUTICS CODE / END markers against the block's top and bottom
 * edges, so it needs a block of its own (JDH-074).
 */
function joinable(node) {
  return node?.type === 'block' && node.kind === 'hermeneutics' && !hasCode(node);
}

/**
 * Media a hermeneutics run reaches over (JDH-092).
 *
 * The tag is not applied consistently in the sources: 6ig87tC5GKjQ has five figures
 * sitting untagged between tagged cells, which split one run into several and left the
 * figures outside the band. JDH want a figure to take the layer it sits in, so the run
 * reaches over it and the band stays continuous. The PDF also has no equivalent of the
 * website's `data` layer, so a figure's output has to take teal or white either way.
 *
 * A dialogue is not media (JDH-109). On journalofdigitalhistory.org a dialogue cell
 * carries its own layer class — the Termime/Aura dialogue in 6ig87tC5GKjQ is
 * `ArticleCell narrative`, white, while the dialogue before it is `ArticleCell
 * hermeneutics`, teal. A dialogue is a primary source in its own right, not an
 * illustration the surrounding prose refers to, so it must not be swallowed by a
 * neighbouring run.
 */
const MEDIA = new Set(['image', 'figure', 'container', 'table']);

function media(node, bridgeMedia) {
  // JDH-109 stands whichever way the switch is set: a dialogue is never bridged over.
  if (node?.type === 'container' && node.kind === 'dialogue') return false;
  if (!bridgeMedia) return false;
  return MEDIA.has(node?.type);
}

/**
 * Document marker that turns media bridging off (`--no-bridge-media`, JDH-092).
 *
 * A MyST plugin cannot read the CLI's options — myst calls the attacher as
 * `plugin(undefined, {select, selectAll})` and the vfile carries only `.path` — so the
 * switch travels through the document itself, the way `#jdh-code-cell(N)` does. Bridging
 * is on by default, so `bridge-media.ts` writes the marker only when it is turned off and
 * a build with no new flags is byte-identical to before.
 */
const NO_BRIDGE_MEDIA = /^\s*#jdh-no-bridge-media\b/;

/**
 * Take the marker out of the tree, returning whether it was there.
 *
 * The scan is a full recursive pass of its own, run before any hermeneutics block is
 * bracketed: the sequence `walk` below stops at every `block`, and a marker written into
 * `article.md` lands inside one, so folding the two together would miss it.
 *
 * The node must go: `jdh-typst-template` has no `#jdh-no-bridge-media` function, so
 * anything left behind would reach Typst and fail the build.
 */
function takeNoBridgeMarker(node) {
  let found = false;
  if (!node || typeof node !== 'object' || !Array.isArray(node.children)) return false;
  node.children = node.children.filter((child) => {
    if (child?.type === 'raw' && NO_BRIDGE_MEDIA.test(child.typst ?? child.value ?? '')) {
      found = true;
      return false;
    }
    if (takeNoBridgeMarker(child)) found = true;
    return true;
  });
  return found;
}

/**
 * A hermeneutics cell whose whole content is executable code.
 *
 * Executable code is grey in every layer (JDH-099), and narrative-code.mjs gives it that
 * grey block. Wrapping it in `#hermeneutics-block[…]` as well would frame the grey in
 * teal, which is not what JDH's mockup shows — there the grey block sits on its own, with
 * the teal region resuming after it. So these emit no hermeneutics wrapper at all.
 */
function codeOnly(node) {
  if (node?.type !== 'block' || node.kind !== 'hermeneutics') return false;
  const content = (node.children ?? []).filter((n) => !ignorable(n));
  return content.length > 0 && content.every((n) => n.type === 'code' && !isMarkdownCode(n));
}

/** Markup that carries no content of its own and never ends a run. */
function ignorable(node) {
  if (node?.type === 'raw' || node?.type === 'comment') return true;
  return node?.type === 'text' && !(node.value ?? '').trim();
}

/** The nodes between `i` and the nearest hermeneutics block in `step`, in document order. */
function spanTo(sequence, i, step) {
  const span = [];
  for (let j = i + step; j >= 0 && j < sequence.length; j += step) {
    const node = sequence[j];
    if (node?.type === 'block' && node.kind === 'hermeneutics') {
      return { block: node, span: step < 0 ? span.reverse() : span };
    }
    span.push(node);
  }
  return { block: undefined, span: step < 0 ? span.reverse() : span };
}

/**
 * Whether a run should reach across this span.
 *
 * Judged a whole cell at a time, which is the unit the tags and the website both work in.
 * A cell of media bridges — its caption rides inside the figure's own `container`, so it
 * comes along. A cell holding a `heading` or a `paragraph` does not: which layer a piece
 * of *writing* belongs to is an editorial question, not something to infer from its
 * neighbours, and guessing wrong paints narrative text teal.
 *
 * Deciding per cell rather than per leaf is what makes that distinction possible at all.
 * Flattening put a heading, a paragraph and a figure's caption in the sequence as the
 * same bare `text`, so the rule could not be enforced however it was phrased.
 *
 * The span is always read in document order, so the block on each side of it agrees and
 * the Typst brackets stay balanced.
 */
function bridges(node, bridgeMedia) {
  if (ignorable(node)) return true;
  if (node?.type !== 'block') return media(node, bridgeMedia);
  const content = (node.children ?? []).filter((n) => !ignorable(n));
  // A cell of region markers only is transparent; otherwise every part must be media.
  return content.every((n) => media(n, bridgeMedia));
}

function spanBridges(span, bridgeMedia) {
  return span.every((n) => bridges(n, bridgeMedia));
}

const wrapHermeneuticsForTypst = {
  name: 'wrap-hermeneutics-for-typst',
  stage: 'document',
  plugin: () => (tree) => {
    // Consecutive hermeneutics cells share one block, as on the JDH website (JDH-061):
    // the first opens `#hermeneutics-block[`, the last closes it, and the cell-number
    // markers between them land inside, so each cell keeps its number. A cell holding
    // code keeps a block of its own (JDH-074).
    // Read and drop the switch first, so no block is bracketed before it is known.
    const bridgeMedia = !takeNoBridgeMarker(tree);
    const sequence = [];
    const walk = (node) => {
      if (node.type === 'raw' && /^\s*#jdh-cell\(/.test(node.typst ?? node.value ?? '')) return;
      // Every notebook cell is a `block`, so the sequence is the cells in document
      // order. Recursing past them flattened a heading and a paragraph to bare `text`,
      // which is also how a caption arrives — so the span could not tell writing from a
      // figure, and the run bridged across a section heading (6ig87tC5GKjQ, cells 77-78).
      if (node.type === 'block') {
        sequence.push(node);
        return;
      }
      if (node.children) {
        node.children.forEach(walk);
        return;
      }
      sequence.push(node);
    };
    walk(tree);
    sequence.forEach((node, i) => {
      if (node.kind !== 'hermeneutics' || node.data?.hermeneuticsWrapped) return;
      node.data = { ...(node.data ?? {}), hermeneuticsWrapped: true };
      if (codeOnly(node)) return;
      const before = spanTo(sequence, i, -1);
      const after = spanTo(sequence, i, 1);
      const joinedBefore =
        joinable(node) && joinable(before.block) && spanBridges(before.span, bridgeMedia);
      const joinedAfter =
        joinable(node) && joinable(after.block) && spanBridges(after.span, bridgeMedia);
      node.children = [
        ...(joinedBefore ? [] : [{ type: 'raw', typst: '#hermeneutics-block[\n' }]),
        ...(node.children ?? []),
        ...(joinedAfter ? [] : [{ type: 'raw', typst: '\n]' }]),
      ];
    });
  },
};

const plugin = {
  name: 'JDH Hermeneutics',
  directives: [hermeneuticsDirective],
  transforms: [wrapHermeneuticsForTypst],
};

export default plugin;
