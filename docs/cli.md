---
title: CLI usage
---

# CLI usage

## Commands

| Command             | Description                                                                          |
| ------------------- | ------------------------------------------------------------------------------------ |
| `jdh-cli init`      | Optional: write `myst.yml` and `meta-jdh.yml` into an article repo to customise them |
| `jdh-cli <file.md>` | Run the jupytext conversion pipeline (default workdir `_improved/`)                  |
| `jdh-cli clean`     | Remove the pipeline workdir and legacy `.bak` files                                  |
| `jdh-cli build`     | Build PDF from the workdir via `myst build --pdf`                                    |

## Convert (`jdh-cli <file.md>`)

The primary entry point. Infers the `jupytext` ruleset for `.md` inputs and writes outputs to the workdir.

```bash
jdh-cli article.md
jdh-cli article.md --project-root ./article --workdir _improved
jdh-cli article.md --list-steps          # print planned steps, no writes
jdh-cli article.md --dry-run             # log actions without writing
```

| Option                             | Default                    | Description                                                                                                     |
| ---------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--workdir <path>`                 | `_improved`                | Output directory (relative to project root)                                                                     |
| `--project-root <path>`            | input directory            | Article repo root for assets                                                                                    |
| `-d, --dry-run`                    | off                        | Preview without writing files                                                                                   |
| `--orcid-lookup`                   | off                        | Enable ORCID enrichment in frontmatter step                                                                     |
| `--ror-lookup` / `--no-ror-lookup` | on                         | ROR affiliation resolution                                                                                      |
| `--ror-min-score <float>`          | `0.8`                      | ROR match threshold (0–1)                                                                                       |
| `--no-zotero`                      | notebook metadata used     | Ignore the notebook's citation metadata (`citation-manager` and cite2c alike); use the repo's `.bib` files only |
| `--doi <doi>`                      | JDH API lookup             | Set `project.doi`; accepts `10.…`, `doi:10.…` or a doi.org URL                                                  |
| `--url <url>`                      | JDH article page           | Set the article URL (`project.social.url`)                                                                      |
| `--qr-code <path\|url>`            | repo image, else generated | QR code for the PDF sidebar (see below)                                                                         |
| `--fingerprint <path\|url>`        | repo image, else generated | Fingerprint for the PDF sidebar (see below)                                                                     |
| `--no-generate-images`             | images generated           | Skip generating the QR code and fingerprint; missing ones become placeholders                                   |
| `--table-max-rows <n>`             | `4` (plugin default)       | Rows every table shows before "K rows more"; `0` shows all. A table's own `:max-rows:` wins                     |
| `--code-appendix`                  | off                        | Write the data for the "all code" appendix; `jdh-cli build` needs the same flag (see below)                     |
| `--no-bridge-media`                | bridging on                | Break a hermeneutics run at an untagged figure, table or sound cell instead of reaching over it (see below)     |
| `--list-steps`                     | off                        | List pipeline steps and exit                                                                                    |

### DOI and URL

The last step sets the article's DOI and URL in `_improved/myst.yml`. The JDH article id is read from the repo name (`origin` remote, else the project folder name), e.g. `BHmHNQKJaSWT` from `jdh-observer/BHmHNQKJaSWT` or `jdh001-L2gBr3BzwH8Z`.

| Field | Written to           | Source, in order                                                                                                |
| ----- | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| DOI   | `project.doi`        | `--doi` (no lookup), else the JDH API (`/api/articles/<id>/?format=json`): `citation.URL`, else the `doi` field |
| URL   | `project.social.url` | `--url`, then `https://journalofdigitalhistory.org/en/article/<id>`                                             |

The API's `doi` field holds the manuscript id (`10.1515/JDH.2023.0020.R2`), not the registered DOI. jdh-cli prefers the doi.org link in `citation.URL`; failing that, it converts the manuscript id (`→ 10.1515/jdh-2023-0020`) and prints a note to check that the DOI resolves.

When no DOI can be found, the step prints one warning saying why, and the build goes on without a DOI (the PDF shows "DOI unknown"):

| Warning                                                    | Cause                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| `could not reach the JDH API (…)`                          | Network error or timeout (15 s)                                    |
| `article <id> is not in the JDH API (HTTP 404)`            | Unknown article id                                                 |
| `article <id> is not public in the JDH API yet (HTTP 403)` | Unpublished article: during production, pass `--doi` (and `--url`) |
| `the JDH API returned HTTP <n> …` / `… is not JSON`        | Other server errors                                                |
| `the JDH API record for <id> has no usable DOI (…)`        | `doi` field missing or not a JDH DOI, and no `citation.URL`        |

```bash
jdh-cli article.md --doi 10.1515/jdh-2025-0002
jdh-cli article.md --url https://journalofdigitalhistory.org/en/article/BHmHNQKJaSWT
```

### QR code and fingerprint

The PDF sidebar shows the article's QR code and fingerprint (`qr_code` and `fingerprint` on the PDF export). For each image, in order:

1. `--qr-code` / `--fingerprint`: a local file (relative to the current directory) or an `http(s)` URL, downloaded during convert. The image is checked by its bytes (PNG, JPEG, GIF or SVG; anything else stops the convert with an error) and written to `generated/qr.<ext>` / `generated/fingerprint.<ext>`; the PDF export is pointed at it.
2. The article repo's own `generated/qr.png` / `generated/fingerprint.png`.
3. Generated by the last pipeline step into the workdir's `generated/` (skipped with `--no-generate-images`):
   - **QR code** (`qr.png`): the article URL (`--url`, else `project.social.url`, else the JDH page for the article id), with the JDH logo in the middle. Works offline.
   - **Fingerprint** (`fingerprint.svg`): drawn from the repo's own `article.ipynb`, so unpublished articles work. No browser and no network call — jdh-cli ports the JDH website's own fingerprint code (see `src/steps/shared/fingerprint-draw/AGENTS.md` for what it was taken from and how to check it still matches). It is written as SVG so it stays vector in the PDF, where the sidebar scales it to about 38mm.
4. A bundled placeholder, with a warning such as `the PDF will show a PLACEHOLDER QR code`, when generation isn't possible (no article id, no `article.ipynb`, no browser, offline).

```bash
jdh-cli article.md --qr-code ./qr.png --fingerprint https://example.org/fingerprint.png
```

### Hermeneutics media bridging

An untagged figure, table or sound cell sitting between two tagged cells would cut a
hermeneutics run in two. By default jdh-cli reaches over it, so the teal band stays
continuous (JDH-092). The PDF has no equivalent of the website's `data` layer, so a
figure's output has to take teal or white; taking the layer it sits in is the least wrong.
This is a deliberate deviation — the website itself does not bridge.

`--no-bridge-media` turns bridging off, so each media cell splits the run again, closer to
the website. A dialogue is never bridged over in either mode (JDH-109).

## Init (`jdh-cli init`)

Scaffolds a new article repo when no `myst.yml` exists yet.

```bash
jdh-cli init            # current directory
jdh-cli init ../my-article
```

Creates `myst.yml` (with `extends: meta-jdh.yml`, `project.id`, `project.github` and `site.template: book-theme`) and copies the bundled `meta-jdh.yml`. Reports "already initialized" if `myst.yml` or legacy `curvenote.yml` is present.

### Iterate in place

Hand edits to the repo's `myst.yml` and `meta-jdh.yml` carry through every convert:

```bash
jdh-cli init                  # once: myst.yml + meta-jdh.yml in the repo
# edit myst.yml / meta-jdh.yml
jdh-cli article.md            # convert (the workdir is rebuilt)
jdh-cli build                 # PDF
```

- **The repo's `myst.yml` is the base** of the workdir config. jdh-cli adds only what it needs: `project.id`, its bundled plugins (alongside any you list), `extends: meta-jdh.yml`, and `toc` and `site.template` when missing. Everything else is kept: exports, extra frontmatter, comments.
- **Your values win** over what jdh-cli derives. If the repo's `myst.yml` sets `project.title`, `keywords`, `authors`, `doi`, `social.url` or `github`, the notebook and API values are not written, and the convert log says "Kept from the repo's myst.yml". Use this to correct metadata by hand, e.g. keywords the notebook formats oddly.
- **Flags win over both:** `--doi` and `--url`.
- **Edits made directly in `_improved/myst.yml`** survive `jdh-cli build`, but are lost on the next convert. Make lasting edits in the repo's files.

## Clean (`jdh-cli clean`)

```bash
jdh-cli clean --project-root .
jdh-cli clean --workdir _improved
```

## Build (`jdh-cli build`)

Runs `myst build --pdf` in the workdir with `TYPST_FONT_PATHS` set for Fira Code (`myst build --typst` when the template is a zip URL).

```bash
jdh-cli build
jdh-cli build --project-root . --workdir _improved
jdh-cli build --template /path/to/jdh-typst-template
jdh-cli build --template https://github.com/curvenote/jdh-typst-template/archive/refs/tags/v0.1.0.zip
jdh-cli build --figure-placement auto
jdh-cli build --preprint
```

Requires a prior `improve` run, the [MyST CLI](https://mystmd.org), and [Typst](https://typst.app) on the PATH (MyST runs `typst compile`). `build` checks both first (`src/engine/toolchain.ts`). A missing tool stops the build with install instructions; a version outside the tested range gets a warning. Supported: mystmd >= 1.10, Typst 0.15.x. The versions used are printed as `Toolchain: …`. By default the template is `jdh-typst-template` checked out next to jdh-cli; `--template` overrides it with another path (relative to the workdir unless absolute) or a zip URL such as a GitHub release. Before building, the workdir's PDF export is pointed at that template, so article repos never hard-code its location.

### Template from a release

`--template <zip URL>` builds with a pinned release and needs no template checkout. MyST downloads the zip into `_build/templates/typst/<sha256 of URL>/` on the first build (network needed) and reuses it afterwards. jdh-cli sets the export to `format: typst`, runs `myst build --typst`, and points `TYPST_FONT_PATHS` at that folder's `fonts/fira_code` before the download happens, since MyST doesn't pass font paths to Typst itself. See [Typst integration](typst.md#how-the-template-is-found).

`--figure-placement` sets where figures go:

- `none` (default) keeps each figure where it is in the text, so the PDF reads in the same order as the online article (JDH-043). A figure that doesn't fit at the bottom of a page moves to the next one and leaves a gap.
- `auto` floats figures to the top or bottom of a page instead. That packs pages more tightly, but figures can move away from the paragraphs around them.

Tables and dialogue always stay in the text flow.

### Preprint builds

`--preprint` watermarks every page, for a PDF built before the article is published —
authors often need one once peer review is passed (JDH-077). `--preprint-text "…"`
changes the wording from the default "PREPRINT"; the styling (face, size, angle, how
light it is, and whether it sits over or behind the page) comes from the template's
`preprint` theme tokens.

The option is written on every build, so a build without the flag clears a watermark an
earlier one left behind. A normal build is byte-for-byte what it was before.

### Citation style

Citations and references use Typst's built-in APA 7th. `--csl <path>` replaces it with a
[CSL](https://citationstyles.org) style file, which drives both the inline citations and
the reference list (JDH-078). MyST copies the file into the build and rewrites the path,
so any readable path works. Dropping the flag goes back to the built-in style.

### Code appendix

`--code-appendix` adds an **Appendix: Code** section after the References: every code cell
at full length, nothing truncated, figure and table cells included (their output, not their
code, still stands in the body). Each entry carries its cell number in the margin and a
"Back" link to the block it came from, and the body blocks link forward to the appendix.

**Both commands need the flag**, and it is off by default. Convert writes the margin
markers and the appendix data into `article.md`; build sets `code_appendix: true` in
`meta-jdh.yml` so the template prints it. On convert alone the data is written but nothing
prints it; on build alone there is nothing to print.

```bash
jdh-cli article.md --code-appendix
jdh-cli build --code-appendix
```

## Article repo integration

None needed. Run jdh-cli from a plain JDH article repo; it supplies `meta-jdh.yml`, placeholder `generated/` images, plugins and config in the workdir, and writes `_improved/.gitignore`. Files the article repo does provide (its own `meta-jdh.yml`, `myst.yml` or `generated/` images) take precedence.

## Development

```bash
cd jdh-cli
bun install
bun run compile
bun run build
bun test
bun src/index.ts --help
bun src/index.ts ../article/article.md --list-steps --project-root ../article
```
