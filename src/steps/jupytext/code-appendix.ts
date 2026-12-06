import fs from 'node:fs';
import path from 'node:path';
import type { PipelineStep } from '../../engine/types.js';
import { stepOpts } from '../../engine/step-context.js';
import {
  audioLabelFromTag,
  figureLabelFromTag,
  loadNotebook,
  readTaggedCells,
  tableLabelFromTag,
  videoLabelFromTag,
  type CellKind,
  type RawNotebook,
} from '../shared/notebook-cells.js';
import { websiteCellNumbers } from './number-cells.js';

/** One code cell of the notebook, as the appendix lists it. */
export interface AppendixEntry {
  /** The website's cell number (the margin number). */
  num: number;
  language: string;
  /** Full source, exactly as in the notebook. */
  code: string;
  /** `body` for an ordinary code cell, else the kind of figure-like cell it produced. */
  kind: 'body' | CellKind;
  /** MyST label of the figure/table/media (`fig:1`, `table:2`), null for body cells. */
  label: string | null;
}

/**
 * MyST's own label normalisation (`normalizeIdentifier` in mystmd): collapse
 * whitespace, drop quotes, trim, lowercase. The Typst export writes this
 * identifier as the label (`<aud:nova-gorica>`), but the appendix data goes out
 * through a `{raw:typst}` fence that MyST passes through untouched, so we must
 * normalise it ourselves. JDH-110: without this, a tag with a capital
 * (`sound-Nova-Gorica-*`) yields `aud:Nova-Gorica` here while the document holds
 * `aud:nova-gorica`; Typst's `query()` is case-sensitive, so `jdh-has-target`
 * finds nothing and the template silently drops the appendix's "Back" link.
 */
function normalizeIdentifier(label: string): string {
  return label
    .replace(/[\t\n\r ]+/g, ' ')
    .replace(/['‘’"“”]+/g, '')
    .trim()
    .toLowerCase();
}

function labelFor(kind: CellKind, tag: string): string {
  if (kind === 'table') return normalizeIdentifier(tableLabelFromTag(tag));
  if (kind === 'video') return normalizeIdentifier(videoLabelFromTag(tag));
  if (kind === 'sound') return normalizeIdentifier(audioLabelFromTag(tag));
  return normalizeIdentifier(figureLabelFromTag(tag));
}

function languageOf(nb: RawNotebook): string {
  const info = nb.metadata?.language_info as { name?: string } | undefined;
  const spec = nb.metadata?.kernelspec as { language?: string } | undefined;
  return info?.name ?? spec?.language ?? 'python';
}

/**
 * Every code cell in notebook order, with its number. Body code cells come from
 * the notebook directly; figure, table, video and sound cells — whose code is
 * dropped from the body — come from {@link readTaggedCells} with the label of the
 * figure they produced. Hidden and empty cells are left out.
 */
export function codeAppendixEntries(nb: RawNotebook): AppendixEntry[] {
  const language = languageOf(nb);
  const tagged = new Map(readTaggedCells(nb).map((c) => [c.index, c]));
  const entries: AppendixEntry[] = [];
  for (const { index, num } of websiteCellNumbers(nb)) {
    const cell = nb.cells?.[index];
    if (!cell || cell.cell_type !== 'code' || num === null) continue;
    const tags = Array.isArray(cell.metadata?.tags) ? (cell.metadata.tags as string[]) : [];
    const jdh = cell.metadata?.jdh as { hidden?: boolean } | undefined;
    const source = Array.isArray(cell.source) ? cell.source.join('') : (cell.source ?? '');
    if (!source.trim() || tags.includes('hidden') || jdh?.hidden) continue;
    const fig = tagged.get(index);
    entries.push({
      num,
      language,
      code: source,
      kind: fig ? fig.kind : 'body',
      label: fig ? labelFor(fig.kind, fig.tag) : null,
    });
  }
  return entries;
}

/**
 * A Typst string literal that is safe inside a MyST ```{raw:typst} fence: no
 * backtick survives (they would close the fence), so each becomes `\u{60}`.
 * `#`, `$`, `@` and `<` are plain text inside a Typst string.
 */
export function typstString(text: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are escaped on purpose
  const body = text.replace(/[\\"`\u0000-\u001f\u2028\u2029]/g, (ch) => {
    if (ch === '\\') return '\\\\';
    if (ch === '"') return '\\"';
    if (ch === '\n') return '\\n';
    if (ch === '\r') return '\\r';
    if (ch === '\t') return '\\t';
    return `\\u{${ch.codePointAt(0)!.toString(16)}}`;
  });
  return `"${body}"`;
}

/**
 * The block the template reads: one call with an array of dictionaries, in
 * document order. Always trailing commas, so a single entry is still an array.
 * Empty string when there is no code.
 */
export function codeAppendixBlock(entries: readonly AppendixEntry[]): string {
  if (!entries.length) return '';
  const rows = entries.map(
    (e) =>
      `  (num: ${e.num}, lang: ${typstString(e.language)}, kind: ${typstString(e.kind)}, ` +
      `label: ${e.label === null ? 'none' : typstString(e.label)}, code: ${typstString(e.code)}),`,
  );
  return ['```{raw:typst}', '#jdh-code-appendix((', ...rows, '))', '```', ''].join('\n');
}

/**
 * With --code-appendix, end `article.md` with the data for the "all code"
 * appendix: every code cell at full length, figure and table code included
 * (their output, not their code, stays in the body). Without the flag the step
 * is skipped and the article is untouched.
 */
export const codeAppendixStep: PipelineStep = {
  id: 'codeAppendix',
  label: 'Emit the code appendix data',
  inputs: ['markdown', 'ipynb'],
  when: (ctx) => (ctx.options.codeAppendix ? 'run' : 'skip'),
  run: async (ctx) => {
    const o = stepOpts(ctx);
    const articlePath = path.resolve(o.cwd, 'article.md');
    const nb = loadNotebook(path.resolve(o.cwd, 'article.ipynb'));
    if (!nb) {
      process.stdout.write('No article.ipynb; no code appendix.\n');
      return;
    }
    const entries = codeAppendixEntries(nb);
    const block = codeAppendixBlock(entries);
    if (!block) {
      process.stdout.write('No code cells; no code appendix.\n');
      return;
    }
    if (!o.dryRun) {
      const md = fs.readFileSync(articlePath, 'utf8');
      fs.writeFileSync(articlePath, `${md.replace(/\n*$/, '\n')}\n${block}`, 'utf8');
    }
    process.stdout.write(
      `${o.dryRun ? '[dry-run] Would emit' : 'Emitted'} ${entries.length} code cell(s) for the code appendix.\n`,
    );
  },
};
