import fs from 'node:fs';
import path from 'node:path';
import type { PipelineStep } from '../../engine/types.js';
import { stepOpts } from '../../engine/step-context.js';
import type { RawNotebook } from '../shared/notebook-cells.js';

/**
 * Cell sections the JDH website treats as metadata: they get no paragraph
 * number (`SectionChoices` in C2DH/journal-of-digital-history).
 */
const METADATA_SECTIONS = [
  'title',
  'abstract',
  'contributor',
  'collaborators',
  'keywords',
  'disclaimer',
];
/** Tag prefixes the website reads as figures (`AvailableFigureRefPrefixes`); a tag must start with one. */
const FIGURE_PREFIXES = [
  'figure-',
  'table-',
  'quote-',
  'dialog-',
  'sound-',
  'video-',
  'gallery-',
  'cover',
  'data-table-',
];
/** Cells moved out of the body by earlier steps (front matter, parts) or kept whole by later ones. */
const NO_MARKER_TAGS = /^(copyright|dialog(?:ue)?(?:$|[-_:]))/i;

export interface NumberedCell {
  index: number;
  /** The website's paragraph number, or null for metadata cells. */
  num: number | null;
  /** True when the PDF should show the number (a visible markdown cell). */
  shown: boolean;
}

function sourceOf(cell: { source?: string | string[] }): string {
  return Array.isArray(cell.source) ? cell.source.join('') : (cell.source ?? '');
}

/**
 * Paragraph numbers as the JDH website gives them (`src/logic/ipynb.jsx`):
 * every cell takes the next number except metadata cells (title, abstract,
 * contributor, …) that are not figures or hidden. Only markdown cells show
 * theirs, so code, figure and hidden cells leave gaps.
 */
export function websiteCellNumbers(nb: RawNotebook): NumberedCell[] {
  let n = 0;
  return (nb.cells ?? []).map((cell, index) => {
    const tags = ((cell.metadata?.tags as string[] | undefined) ?? []).map(String);
    const source = sourceOf(cell);
    const isFigure = tags.some((t) => FIGURE_PREFIXES.some((p) => t.startsWith(p)));
    const jdh = cell.metadata?.jdh as { hidden?: boolean } | undefined;
    const isHidden = source.length === 0 || tags.includes('hidden') || Boolean(jdh?.hidden);
    const isMetadata = !isFigure && !isHidden && tags.some((t) => METADATA_SECTIONS.includes(t));
    const num = isMetadata ? null : ++n;
    const shown =
      num !== null &&
      cell.cell_type === 'markdown' &&
      !isFigure &&
      !isHidden &&
      !tags.some((t) => NO_MARKER_TAGS.test(t));
    return { index, num, shown };
  });
}

/** Typst marker for the template: the next block shows this number (JDH-042). */
export function cellMarker(num: number): string {
  return ['```{raw:typst}', `#jdh-cell(${num})`, '```', ''].join('\n');
}

/**
 * Typst marker for a code cell's number (code appendix). Distinct from
 * {@link cellMarker}: the template shows a paragraph number in the margin but
 * links a code number to its entry in the appendix.
 */
export function codeCellMarker(num: number): string {
  return ['```{raw:typst}', `#jdh-code-cell(${num})`, '```', ''].join('\n');
}

/**
 * Code cells that appear in the body of the PDF: numbered, not hidden, not a
 * figure/table/media cell (those are replaced by their output).
 */
export function websiteCodeCells(
  nb: RawNotebook,
): { index: number; num: number; source: string }[] {
  const cells = nb.cells ?? [];
  const out: { index: number; num: number; source: string }[] = [];
  for (const { index, num } of websiteCellNumbers(nb)) {
    const cell = cells[index];
    if (num === null || cell.cell_type !== 'code') continue;
    const tags = ((cell.metadata?.tags as string[] | undefined) ?? []).map(String);
    const source = sourceOf(cell);
    const jdh = cell.metadata?.jdh as { hidden?: boolean } | undefined;
    const isFigure = tags.some((t) => FIGURE_PREFIXES.some((p) => t.startsWith(p)));
    const isHidden = source.length === 0 || tags.includes('hidden') || Boolean(jdh?.hidden);
    if (isFigure || isHidden) continue;
    out.push({ index, num, source });
  }
  return out;
}

/**
 * Put a `#jdh-code-cell(N)` marker in front of each body code cell's fence in
 * `article.md`. Fences inside a `<!-- #region -->` belong to markdown cells and
 * are skipped (as in mark-markdown-code); cells are found by the start of their
 * first source line, searching forward with a cursor of their own so markdown
 * numbering is unaffected.
 */
export function markCodeCells(
  md: string,
  nb: RawNotebook,
): { content: string; marked: number; missing: number[] } {
  const lines = md.split('\n');
  // Top-level plain fences (not directives), with the line after the opening.
  const fences: number[] = [];
  let depth = 0;
  let inFence = false;
  lines.forEach((line, i) => {
    if (inFence) {
      if (/^```\s*$/.test(line)) inFence = false;
      return;
    }
    if (/^<!--\s*#region/.test(line)) depth++;
    else if (/^<!--\s*#endregion/.test(line)) depth = Math.max(0, depth - 1);
    else if (/^```/.test(line)) {
      if (depth === 0 && /^```[A-Za-z]/.test(line)) fences.push(i);
      inFence = true;
    }
  });
  const inserts = new Map<number, number>();
  const missing: number[] = [];
  let cursor = 0;
  for (const { index, num, source } of websiteCodeCells(nb)) {
    const first = source
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    if (!first) continue;
    const key = first.slice(0, 40);
    const at = fences.findIndex(
      (f) =>
        f >= cursor &&
        lines
          .slice(f + 1)
          .find((l) => l.trim())
          ?.trim()
          .startsWith(key),
    );
    if (at < 0) {
      missing.push(index);
      continue;
    }
    cursor = fences[at] + 1;
    inserts.set(fences[at], num);
  }
  const out: string[] = [];
  lines.forEach((line, i) => {
    const num = inserts.get(i);
    if (num !== undefined) out.push(codeCellMarker(num));
    out.push(line);
  });
  return { content: out.join('\n'), marked: inserts.size, missing };
}

/**
 * Put a number marker in front of each shown markdown cell of `article.md`.
 * Cells are found by the start of their first line, searching forward
 * (Jupytext copies markdown cells verbatim); a cell with metadata gets the marker before its
 * `<!-- #region … -->` line. Returns the article and the cells not found.
 */
export function markCellNumbers(
  md: string,
  nb: RawNotebook,
): { content: string; marked: number; missing: number[] } {
  const lines = md.split('\n');
  const inserts = new Map<number, number>();
  const missing: number[] = [];
  let cursor = 0;
  const cells = nb.cells ?? [];
  for (const { index, num, shown } of websiteCellNumbers(nb)) {
    if (!shown || num === null) continue;
    const first = sourceOf(cells[index])
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean);
    if (!first) continue;
    // Match the start of the line: later edits (e.g. citations rewritten for a
    // local .bib) may change the rest of it.
    const key = first.slice(0, 40);
    let at = -1;
    for (let i = cursor; i < lines.length; i++) {
      if (lines[i].trim().startsWith(key)) {
        at = i;
        break;
      }
    }
    if (at < 0) {
      missing.push(index);
      continue;
    }
    cursor = at + 1;
    // Step back over blank lines to a region opening, if this cell has one.
    let open = at - 1;
    while (open >= 0 && !lines[open].trim()) open--;
    const target = open >= 0 && /^<!--\s*#(region|raw)/.test(lines[open]) ? open : at;
    inserts.set(target, num);
  }
  const out: string[] = [];
  lines.forEach((line, i) => {
    const num = inserts.get(i);
    if (num !== undefined) out.push(cellMarker(num));
    out.push(line);
  });
  return { content: out.join('\n'), marked: inserts.size, missing };
}

/**
 * Number paragraphs as the JDH website does: one number per notebook cell,
 * shown on the cell's first block (JDH-042). Runs before any step rewrites
 * cell text, so the cells can be found verbatim.
 */
export const numberCellsStep: PipelineStep = {
  id: 'numberCells',
  label: 'Number cells as the JDH website does',
  inputs: ['markdown', 'ipynb'],
  run: async (ctx) => {
    const o = stepOpts(ctx);
    const articlePath = path.resolve(o.cwd, 'article.md');
    const notebookPath = path.resolve(o.cwd, 'article.ipynb');
    if (!fs.existsSync(notebookPath)) {
      process.stdout.write('No article.ipynb; paragraphs are numbered in order.\n');
      return;
    }
    const nb = JSON.parse(fs.readFileSync(notebookPath, 'utf8')) as RawNotebook;
    const { marked, missing, ...numbered } = markCellNumbers(
      fs.readFileSync(articlePath, 'utf8'),
      nb,
    );
    let content = numbered.content;
    if (ctx.options.codeAppendix) {
      const codeCells = markCodeCells(content, nb);
      content = codeCells.content;
      process.stdout.write(`Numbered ${codeCells.marked} code cell(s) for the code appendix.\n`);
      if (codeCells.missing.length) {
        process.stdout.write(
          `Warning: ${codeCells.missing.length} code cell(s) not found in article.md (cells ${codeCells.missing.slice(0, 8).join(', ')}${codeCells.missing.length > 8 ? ', …' : ''}).\n`,
        );
      }
    }
    if (!o.dryRun) fs.writeFileSync(articlePath, content, 'utf8');
    process.stdout.write(
      `${o.dryRun ? '[dry-run] Would number' : 'Numbered'} ${marked} cell(s) as on the JDH website.\n`,
    );
    if (missing.length) {
      process.stdout.write(
        `Warning: ${missing.length} markdown cell(s) not found in article.md (cells ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ', …' : ''}); their paragraphs get no number.\n`,
      );
    }
  },
};
