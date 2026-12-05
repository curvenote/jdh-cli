import fs from 'node:fs';
import path from 'node:path';
import type { PipelineStep } from '../../engine/types.js';
import { stepOpts } from '../../engine/step-context.js';

/**
 * The switch the `hermeneutics` plugin reads (JDH-092).
 *
 * A MyST plugin cannot see the CLI's options, so the value travels in the document, as
 * `#jdh-code-cell(N)` does. The plugin takes the marker back out of the tree, so nothing
 * reaches Typst — `jdh-typst-template` has no function of this name.
 */
export const NO_BRIDGE_MEDIA_MARKER = ['```{raw:typst}', '#jdh-no-bridge-media', '```', ''].join(
  '\n',
);

/**
 * With `--no-bridge-media`, write the marker that stops a hermeneutics run reaching
 * over a media cell. Bridging is on by default, so without the flag the step is
 * skipped and the article is untouched.
 */
export const bridgeMediaStep: PipelineStep = {
  id: 'bridgeMedia',
  label: 'Turn off hermeneutics media bridging',
  inputs: ['markdown'],
  when: (ctx) => (ctx.options.bridgeMedia ? 'skip' : 'run'),
  run: async (ctx) => {
    const o = stepOpts(ctx);
    const articlePath = path.resolve(o.cwd, 'article.md');
    if (!o.dryRun) {
      const md = fs.readFileSync(articlePath, 'utf8');
      fs.writeFileSync(
        articlePath,
        `${md.replace(/\n*$/, '\n')}\n${NO_BRIDGE_MEDIA_MARKER}`,
        'utf8',
      );
    }
    process.stdout.write(
      `${o.dryRun ? '[dry-run] Would turn' : 'Turned'} hermeneutics media bridging off.\n`,
    );
  },
};
