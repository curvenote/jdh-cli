/**
 * MyST plugin: narrative code styling for Typst export.
 *
 * Wraps eligible block-level `code` nodes with `#narrative-code-block[...]` so
 * jdh-typst-template can render gray full-bleed code (see `jdh.typ`).
 *
 * Executable code is grey in **every** layer, hermeneutics included — JDH's rule from the
 * 20 Nov call (JDH-099), and what their mockups show: the grey block sits inside the
 * hermeneutics region rather than taking the teal.
 *
 * Excluded:
 * - Markdown code (`jdh-markdown-code`), which takes the background of its layer (JDH-100)
 * - Figure boilerplate (`code:fig:*` labels) — removed by hide-figure-code.mjs
 *
 * Refs: https://mystmd.org/guide/javascript-plugins
 */

function isFigureCodeLabel(value) {
  return typeof value === 'string' && value.startsWith('code:fig:');
}

/**
 * Code an author typed into a markdown cell, handled by markdown-code.mjs (JDH-100).
 * Checked by class rather than by the wrapping flag, so the two plugins do not depend
 * on which of them MyST happens to run first.
 */
function isMarkdownCode(node) {
  return typeof node.class === 'string' && node.class.split(/\s+/).includes('jdh-markdown-code');
}

/** Walk the tree and wrap eligible block `code` nodes for Typst. */
function wrapNarrativeCode(tree) {
  /** @param {unknown[]} children */
  function walk(children) {
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (!node || typeof node !== 'object') continue;

      if (node.type === 'code') {
        if (node.data?.narrativeCodeWrapped) continue;
        if (isMarkdownCode(node)) continue;
        if (isFigureCodeLabel(node.identifier) || isFigureCodeLabel(node.label)) continue;

        node.data = { ...(node.data ?? {}), narrativeCodeWrapped: true };
        children.splice(i, 1, { type: 'raw', typst: '#narrative-code-block[\n' }, node, {
          type: 'raw',
          typst: '\n]',
        });
        i += 2;
        continue;
      }

      if (Array.isArray(node.children)) {
        walk(node.children);
      }
    }
  }

  if (Array.isArray(tree.children)) {
    walk(tree.children);
  }
}

const wrapNarrativeCodeForTypst = {
  name: 'wrap-narrative-code-for-typst',
  stage: 'document',
  plugin: () => (tree) => {
    wrapNarrativeCode(tree);
  },
};

const plugin = {
  name: 'JDH Narrative Code',
  transforms: [wrapNarrativeCodeForTypst],
};

export default plugin;
