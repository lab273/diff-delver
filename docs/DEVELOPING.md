# diff delver: developer guidance

This applies to everyone who works on diff-delver, human or agent. `CLAUDE.md` and
`AGENTS.md`, at the top of the repository, are symlinks to this file, so there is one
copy.

There are three documents, and nothing is said in two of them; the website repeats only
the README's essentials (below):

| Document | For | Holds |
|---|---|---|
| [README.md](../README.md) | Someone who wants to use diff delver, or build it | What it is, how to use it, and how to build it, in plain words and briefly |
| [docs/DESIGN.md](DESIGN.md) | Someone deciding what it should do | What the tool does and why |
| This file | Someone changing it | How the code is laid out, written, tested, committed and released |

Keep the README short. It shows the main ways the tool is used, and what does not
work yet; detail belongs here or in the design. Its pictures are the journeys'
committed screenshots (`tests/journeys/screenshots/`), in both themes, never images
made for it, so they change with the interface. What is built so far, and what is
not, is in the README under [What works today](../README.md#what-works-today).
`scripts/documents.test.ts` fails when a document links to a file or a heading that
is not there, or the README shows a picture that is not a journey's, or shows it in
the wrong theme.

The website, [site/index.html](../site/index.html), published at
<https://lab273.github.io/diff-delver/>, is one page for someone deciding whether to
try diff delver: what it is, how it differs from other review tools, how to start,
where to run it and how it is made. It repeats only the README's essentials, the
quick start among them; how to use it in detail stays in the README, which the page
links to. Change the page when the README's quick start, requirements or status
change. It is plain HTML and CSS, with no scripts, no build and nothing loaded from
another site. Its pictures are compressed JPEGs derived from journey screenshots
in both themes. The Pages workflow copies the named files into `screenshots/`
when it publishes. The same test checks the pictures and the links to this
repository's files on GitHub.

## Glossary

What the page calls a Delve is a **report** in the report service, the database
and the MCP tools (`ReportService`, `ReportId`, `create_report`), and a **diff** in
the routes and the API's schemas (`/diffs/[id]`, `DiffPage`). The code's
**revision** is a **version** in the API and to the agent. The words a person sees
are in [Words the reviewer sees](DESIGN.md#85-words-the-reviewer-sees).

## User experience comes first

Ease of use is the first principle of the project. It wins over features,
implementation convenience and the purity of the model. The commitments that
follow from it are in the design, under
[The first principle: it must be easy](DESIGN.md#11-the-first-principle-it-must-be-easy).
Read them before building anything a person will see.

Before adding a feature, answer one question: what does a first-time user see, and
what do they do next?

## Requirements

- Node 26, the current LTS line. Newer LTS lines are fine.
- pnpm.
- git 2.45 or newer. diff delver checks the git version when it first runs git and
  says plainly if it is too old.
- jj, for the test that makes jj workspaces (`scripts/worktree-folder.test.ts`), since
  a build made in one names its instance after the workspace's folder.
- beads (`bd`), the issue tracker, 1.3.4 or newer. It is needed only to track work, not to build or test.
- For building Kotlin's grammar again (`pnpm grammars:build`) only: x86_64 Linux and
  the network. It fetches its own tree-sitter CLI and toolchain.

Running diff delver, rather than working on it, needs Linux or macOS, Node 26 and git (see
[Use it](../README.md#use-it)): a release is a tarball of the build with no dependencies.

A clone is large, because git keeps the history of every journey screenshot. `git
clone --filter=blob:none <address>` downloads no old images; git fetches one when a
command needs it. diff delver itself never fetches a missing file, so to review
commits that change screenshots in such a clone, have git fetch their images first
(`git log -p --binary <base>..<head> -- tests/journeys/screenshots > /dev/null`), or
make a full clone.

`.nvmrc` pins the Node line and `package.json` pins pnpm (`packageManager`). After
cloning: `pnpm install`, then `pnpm exec playwright install chromium` once. `pnpm
install` also builds the app and the command (the `prepare` script), as `npx
github:` does when it fetches diff delver.

## Commands

| Command | What it does |
|---|---|
| `pnpm fast` | Run formatting, type checks and core tests during development. See [Quick checks](#quick-checks). |
| `pnpm verify` | Everything a commit must pass, failing fast: Prettier check, ESLint, `svelte-check`, a production build, the Vitest suite (whose daemon and command tests use the build), the Playwright journeys with their committed screenshots and the browser specs (`tests/browser/`). Prints the time per step, the slowest tests, and a warning for each test over the time guidance under [Testing](#testing) and for a run over two minutes (`VERIFY_WARN_AFTER_SECONDS` changes that), and the notices tests record (`tests/support/test-notices.ts`), such as an agent trial recorded with an older skill, and the commits not yet on `origin/main` whose author or committer is not on the allow-list (see [Committing as the agent](#committing-as-the-agent)); neither time, a notice nor a commit's identity fails it. |
| `pnpm dev` | The app with live reload, on the data folder in `DIFF_DELVER_DATA_DIRECTORY` or this machine's default, without the daemon's checks: for working on the pages. |
| `pnpm build` | A production build into `build/`: the app (`vite build`, the Node adapter's `build/handler.js`), then the command (`vite.cli.config.ts`, `build/cli/diff-delver.js`), with the daemon's highlighting worker as a second entry beside it (`build/cli/highlight-worker.js`, which alone holds Shiki and its grammars), its code worker as a third (`build/cli/code-worker.js`, which alone holds tree-sitter), and what they share in `build/cli/shared-<hash>.js`. The code worker's WebAssembly is copied beside it as files, the runtime's (`web-tree-sitter.wasm`) and every grammar's (`grammars/`), by `scripts/code-grammars.ts`, since Vite copies neither; the one warning Rolldown gives of them, of the runtime's direct `eval`, is left unsaid (`vite.cli.config.ts`). `node bin/diff-delver.js` runs it. The integration tests that run the command make it themselves when it is older than its sources. Its version is the package version marked `-dev` and a hash of the code; with `DIFF_DELVER_RELEASE_VERSION` set, as the release workflow sets it, the release's version instead. It also records the commit it was built from, when that was made and whether what the hash is made of had changes not committed (`+ changes`; an edited document or a stray file outside it is none, and an ignored file inside it, which the hash reads, is one), from git without its optional locks, or nothing where git or the repository is not there (`buildIdentity` in `src/lib/server/version.ts`); a build that is no release, made in a linked git worktree or jj workspace (`scripts/worktree-folder.ts`, which says in the build's log when it cannot tell), also records the worktree's folder name, the instance it defaults to (`buildDefaultInstance`, see [Running diff delver while developing it](#running-diff-delver-while-developing-it)). `--version` names its short commit after the version (`core/cli/version-line.ts`, which every reader of that line uses), as does the daemon's "started" line in its log. The hash (`scripts/code-hash.ts`) is also the app's SvelteKit version, which SvelteKit would otherwise take from the time of the build, so two builds of the same commit are the same byte for byte, and a release build the same in any folder; nothing else of the build depends on when or where it was made. The bundled fonts are WOFF2 alone: `vite.config.ts` takes the WOFF that Fontsource's styles offer after each WOFF2 out of them, since every browser takes the first, and keeps each a file of its own, never inlined in a style, so packing finds every one. Each of its output folders, `build/client`, `build/server` and `build/cli`, lists the npm packages whose code went into it, by their folders and the files of each, in `.vite/bundled-packages.json` (`scripts/bundled-packages.ts`, a plugin of both builds, with the adapter wrapped to copy the pages' list, which SvelteKit leaves out, into the build), for packing to carry their licences. |
| `pnpm test` | Every Vitest test, core and integration. |
| `pnpm test:core` / `pnpm test:integration` | One Vitest layer. `pnpm test:watch` reruns on change. |
| `pnpm test:journeys` | A production build, then the Playwright journeys against it, with the journey helper's own tests and the browser specs (`tests/browser/`). |
| `pnpm journeys:screenshots [journey ...]` | Builds and runs only the journeys that compare screenshots. On macOS it uses x86-64 Ubuntu in Apple Container. Give part of a journey's file name, such as `j31`, to check just that journey. |
| `pnpm journeys:update` | After an intended change to the interface: runs every journey and rewrites the screenshots whose pixels changed, adds new ones and removes ones no step makes any more, then lists them. Look at them and commit them with the change. Linux only. |
| `pnpm journeys:repeat [runs]` | Checks that the journeys are deterministic: runs every journey many times at once (20 by default) and reports whether every screenshot came out identical, in pixels and in bytes, and equal to the committed one. Not part of `pnpm verify`. |
| `pnpm lint` | ESLint, with warnings counted as failures. |
| `pnpm check` | Incremental `svelte-check` for TypeScript and Svelte files. |
| `pnpm format` | Rewrites files with Prettier. `pnpm format:check` checks with a content cache. |
| `pnpm bd <arguments>` | beads' `bd`, with the agent identity set. `pnpm bd push` flags likely personal data before publishing. See [Tracking work](#tracking-work). |
| `pnpm push:check [<revision>...]` | Before a push: the commits not yet pushed, or of the revisions given, whose author or committer is not on the allow-list. Exits 1 when there are any, 2 when it cannot check. See [Committing as the agent](#committing-as-the-agent). |
| `pnpm release:package [--version <release>] [--out <folder>]` | Packs the build already in `build/` into `release/diff-delver.tgz`, with its checksum and release notes: bin, the build without what it does not run (`leftOutOfPackage`: source maps, the server build's copy of the pages' assets in `build/server/_app`, which SvelteKit writes for styles it would inline, and the `.vite` folders, Vite's manifests and the lists of bundled packages), the licence, the README, the licence of each font the build bundles in `licences/` (`fontLicences`: `Inter-OFL-1.1.txt` and the like, named by the font's family and the licence its package declares, and copied with its copyright from the `@fontsource` package each font file of the build came from, so an upgraded font brings its new licence, and a font no such package holds stops the packing), and beside them `THIRD-PARTY-NOTICES.txt` (`scripts/third-party-notices.ts`): every npm package the build lists as bundled, once, sorted, with its version, the licence its package.json declares and the text of each licence, copying or notice file it carries, and for Shiki's grammars each one that went in, embedded ones too, with its source, its licence and that licence's text, from the `tm-grammars` package Shiki's grammars were made from, a devDependency pinned to the version `@shikijs/langs` names, which packing checks, and for the few it lists no licence for what their projects say, written in the script (`LICENCES_FOUND_BY_HAND`), a package with no declared licence or no licence file, or a grammar with no licence, stopping the packing; last, each tree-sitter grammar the build holds, with the npm package above it came from, or, for Kotlin's, which diff delver builds, the repository and commit its record names and the grammar's LICENSE committed beside it, a grammar of no listed package, or a built one that is not the file its record describes, stopping the packing; and a package.json with no scripts or dependencies, still private. The same build packs into the same bytes: `npm pack` gives every entry the same time, owner 0 and a fixed mode, in a fixed order, and gzip's header no time. With `--version`, refuses a build that reports another. Never builds and never publishes. See [Releasing](#releasing). |
| `pnpm release:check [<tarball>] [--version <release>]` | Proves a packed package works: installs it with `npx` from a local address that redirects as GitHub's does, in a fresh folder with only Node, npm, git and a shell, no registry and nothing of the machine's, asks its version, opens a diff with `--no-open` and asks its page, asks `diff-delver mcp` for its tools over standard input, and stops it, its data folder saying it asked GitHub for the newest release a moment before, so it never does there. Says how long the first run took and what it downloaded. |
| `pnpm fixtures:capture` | Rebuilds the diff fixture repositories with real git and records git's output as the core parser's fixtures. Run it after changing a fixture or the diff command. |
| `pnpm mcp:surface` | Writes what an agent sees of the MCP server, its name, title, capabilities and instructions and every tool's name, description and input schema, into `src/lib/server/mcp/fixtures/agent-surface.json`, after an intended change to them. A test fails until it is written again; read the change and commit it with the change, as with a screenshot. |
| `pnpm grammars:build [--write]` | Builds Kotlin's tree-sitter grammar from the commit its record pins (`src/lib/server/code/grammars/kotlin/grammar.json`), with the tree-sitter CLI the record pins, and checks the file's sha256 against the record's and the grammar's LICENSE at that commit against the one committed; with `--write`, writes the file, the LICENSE and the record's sha256 instead. The CLI is a release binary checked by its sha256, never npm's package. It and the toolchain it downloads on its first build (wasi-sdk and binaryen, about 1 GB) go in `.grammars/`, which git ignores, and the CLI runs with a home folder of its own there; `--work <folder>` puts all of it elsewhere, `--cache <folder>` the toolchain alone. Needs the network and x86_64 Linux. |
| `pnpm grammars:update [--summary <file>]` | Moves every grammar pin to the newest: Kotlin's grammar to the head of the branch its record follows, each grammar's npm package to its newest version, and `web-tree-sitter` and the CLI together to the newest release of the runtime, then builds Kotlin's again, writing it when its commit or the CLI moved and checking it otherwise. A package's latest release waits for a later run if it is younger than pnpm's minimum release age. The runtime and CLI then stay pinned together at their current release. Package adds enforce the age policy, and any change to the workspace configuration rolls the update back. It builds from the new pins before it writes any, runs `pnpm add` only after that build, and when anything fails, or it is interrupted (exiting 130 or 143), stops what it started and puts back every file it may change, saying to run `pnpm install` when `node_modules` changed; no GitHub token reaches what it runs. Only a kill it cannot catch, such as `kill -9`, can leave them half changed: `git checkout -- package.json pnpm-lock.yaml pnpm-workspace.yaml src/lib/server/code/grammars/kotlin` undoes that, and the next run removes the `.partial` files left beside Kotlin's. Leaves the change in the working tree and prints what moved; `--summary` also writes that as Markdown to the file. The weekly grammar workflow runs it (`grammars.yml`). |
| `pnpm trials:run [--agent claude\|codex\|scripted] [--fixture shop\|ledger] [--without-skill]` | One agent trial: a real coding agent, headless, sorts a fixture's diff through our MCP server, written to `tests/agent-trials/recordings/`. Run by hand only; `claude` and `codex` spend the project owner's subscription. See [Agent trials](#agent-trials). |
| `pnpm fixtures:old-database` | Rebuilds the data folder an earlier diff delver wrote (`src/lib/server/reports/fixtures/before-file-units/`), by running that version's code from git history, so it needs a clone with history. Run it only to change what the fixture holds. |

## Quick checks

`pnpm fast` uses Bun 1.5.x when available on `PATH`. It runs `bun fmt` in
check mode, `bun check` after SvelteKit sync, and `bun test` on `src/lib/core`.
Run `pnpm check` for Svelte components and warnings. Use `pnpm format` to fix
formatting. Prettier remains the reference for editor and CI formatting.

`pnpm fast --node` runs `pnpm format:check`, `pnpm check` and `pnpm test:core`.
This is also the default when Bun is missing or outside the supported range.
A failed check fails the command. Neither path installs tools.
`pnpm verify` always runs the full Node toolchain with uncached formatting
and type checks, including on machines with Bun installed.

## Layout

| Path | Holds |
|---|---|
| `src/lib/core/` | Pure domain code: tiny types, the line model, coverage, export rendering. No Node built-ins, SvelteKit, Svelte, browser or server imports, and nothing that reads the clock, randomness, timers, the environment, the locale or the timezone; lint enforces this (`eslint.config.js`, `scripts/eslint-core-purity.ts`). Tests sit next to the code as `*.test.ts` and form the `core` Vitest project. |
| `src/lib/server/` | Daemon-side code: sources, the snapshot store, the database, the daemon, the command, MCP. |
| `src/routes/` | The pages and, under `api/`, the HTTP API. The pages are home, the list of Delves; `start`, the start page, which shows the start page's choice (a short list of sources) or why there is nothing to review; `choose`, the choose page, a repository's branches, commits and open pull requests; `diffs/[id]`, a Delve, with its `history` and its finished `reviews/[review]`; and `storage`. Each page's header and each route handler's comment says what it does. Pages load through the typed client (`#lib/ui/client.ts`) and say every error in place, in plain words; `+layout.svelte` draws what every page has, and `src/hooks.server.ts` hands each request its daemon (`locals.daemon`). |
| `src/lib/api/` | The HTTP API's one Zod schema per request and response (`schemas.ts`, which gives those of `schemas/`, a module for each part of the API), shared by the routes, the pages, the command and tests, and the one typed client (`client.ts`), whose calls return a `Result` with an `ApiError` that has a message for the reviewer. Tiny types are parsed here, at the edge. |
| `src/lib/server/api/` | The routes' half of the API: the report service's results and errors as HTTP answers (`present.ts`, which gives those of `present/`, a module for each part of the API, with the errors' statuses in `http-errors.ts`), and reading a request (`request.ts`). |
| `src/lib/server/daemon/` | The daemon (DESIGN 3, 9), imported by file: start from `daemon.ts`, which starts one for a data folder. `launcher.ts` is how the command finds or starts it, `http-server.ts` and `tailnet-listener.ts` its two listeners, and `context.ts` how the app's routes find it. |
| `src/lib/server/tailscale/` | Serving on the person's tailnet through Tailscale (DESIGN 9.2), the daemon's side: start from `tailnet-control.ts`, which turns it on and off and serves at every start while it is on. `tailscale-command.ts` runs `tailscale`, `tailnet-file.ts` is what the data folder remembers (`tailscale.json`), `leftover-serve.ts` ends a `serve` left behind and `tailnet-off.ts` is `diff-delver tailscale off` with no daemon running. |
| `src/lib/core/releases/`, `src/lib/server/releases/` | Whether a newer release is out (DESIGN 2, "Upgrades"): the pure rule and its words (`core/releases/newer-release.ts`), the daemon's asking GitHub (`server/releases/release-check.ts`), and what the pages say of it (`src/lib/ui/release-notice.svelte.ts`). |
| `src/lib/server/cli/` | The `diff-delver` command, its entry `run.ts` and what each command does and prints in `main.ts`: what opening something prints and which page it opens (`outcome.ts`), the stdio MCP shim (`mcp-shim.ts`), `setup` (`setup.ts`), `upgrade` (`upgrade.ts`) and `instances` (`instances.ts`). `bin/diff-delver.js`, plain JavaScript, checks the Node version and runs the build. |
| `src/lib/core/instance.ts`, `instance-list.ts` | Instances (DESIGN 3.3): which instance or data folder a command uses (`core/instance.ts`, `selectInstance`), whether its daemon is started as a systemd user service (`core/daemon/user-service.ts`, and `server/daemon/user-service.ts`, which runs it), and `diff-delver instances` (`core/instance-list.ts`, `server/cli/instances.ts`). |
| `src/lib/core/daemon/`, `src/lib/core/cli/` | The daemon's and the command's rules, pure: which requests the daemon serves on the machine (`request-gate.ts`, with what it serves another site, on either listener: a page opened from a link whose address names no folder, `otherSiteMayHave`, the folder-naming parameters in `FOLDER_PARAMETERS`) and on the tailnet (`tailnet-gate.ts`), and which port it tries first (`stable-port.ts`); the command line, its errors and its help (`core/cli/command-line.ts`), and what the command says of a daemon of another version (`replaced-daemon.ts`) and of upgrading (`upgrade.ts`). |
| `src/lib/core/tailscale/` | Serving on the tailnet, pure: what Tailscale says, read into facts and problems, each with the one thing to do (`tailscale.ts`); the tailnet's state and its words (`tailnet-state.ts`); and a page's address there (`page-on-tailnet.ts`). |
| `src/lib/core/agent-setup/`, `core/daemon/agent-activity.ts` | Having an agent sort a Delve, pure: the command that gives an agent this copy of diff delver (`agent-server.ts`), the sentence a person pastes to it (`sort-request.ts`), what `diff-delver setup` writes and says (`codex-config.ts`, `skill-file.ts`, `setup-words.ts`), and what a daemon remembers of agents, with which Delves one listens to (`core/daemon/agent-activity.ts`). |
| `src/lib/ui/` | What the pages share: the typed client for pages (`client.ts`), the header, notices, dialogs, menus and the watches the layout hands down as context. `viewer/` is a Delve's page, drawn by `src/routes/diffs/[id]/+page.svelte`: start from `viewer/viewer.svelte.ts`, what the page holds while a person reads; each module's header says what it does, and the browser specs in `tests/browser/` are named for what they check in the browser. |
| `src/**/*.test.ts` outside core, and `scripts/**/*.test.ts` | The `integration` Vitest project. |
| `tests/journeys/` | The journeys' Playwright files, named as [Testing](#testing) says, each with one test named for its journey and written with the journey helper's steps. They run in Chromium against one production build, each with a daemon of its own (`tests/support/journey-world.ts`). `playwright.config.ts` fixes what could vary: viewport, locale, timezone, colour scheme, motion, and the browser's text rendering and fonts. `screenshots/` holds every step's committed images, `<journey>.<step number>.<step name>.<light or dark>.png`; never edit them by hand. |
| `src/lib/server/mcp/` | MCP over streamable HTTP (DESIGN 7.1): `mcp-server.ts` answers each request to `/mcp`, stateless, and `tools.ts` lists the tools and the server's instructions; the tools are in `tools/`, by what they do, with what they share in `tool.ts`, each a thin layer over the report service with one strict Zod schema. `agent-surface.ts` is what an agent sees of it, committed as `fixtures/agent-surface.json` by `pnpm mcp:surface`; never edit that by hand. |
| `src/lib/core/agent/` | The tools' answers, pure, each starting with the report and its version and never longer than `MAX_ANSWER_LENGTH` (`answer.ts`): the manifest, the labelled diff in pages, coverage, sections, notes, reading orders, files, a finished review and the person's requests, one module each. |
| `src/lib/core/diff/` | The diff model (DESIGN 4): reading git's diff output, change units, assignment, coverage, slices and the agent-facing diff text. `diff-too-large.ts` is the most of git's diff output read and the error past it. `word-diff.ts` finds the words one text added and removed against another, for a rewritten line of code and a rewritten block of Markdown, each by its own rule for when too little was kept. `file-unit.ts` says when a file has a file-level unit (no lines, or a change to its name, mode or kind beside them) and gives the plain words for it and for how a file changed. `fixtures/` holds git output recorded by `pnpm fixtures:capture`; never edit it by hand. |
| `src/lib/core/range-set.ts`, `range-map.ts` | Sets of whole numbers and maps from them, stored as intervals. Line assignments are stored in them, and reviewed marks should be too. A set of change units, such as the reviewed marks or the units new since the previous version, is a `UnitSet` (`src/lib/core/diff/unit-set.ts`). |
| `src/lib/core/path-bytes.ts` | Paths, and lines, that are not valid UTF-8: decoded losslessly from git's bytes (`path-codec.ts`), written in an escaped form no two paths share (`escaped-path.tiny.ts`), shown to a person with what cannot be seen escaped (`shown-path.tiny.ts`), and read back from what an agent sends (`agentPathReadings`, `choosePathReading`). Start from `path-bytes.ts`. |
| `src/lib/core/clock.ts`, `ids.ts` | Where time and ids come from: a `Clock` and an `IdSource` (report, revision and snapshot ids, and the secret of each GitHub review's mark) are passed in, never read or made in place, so journeys can fix them. `settableClock` and `sequentialIds` are for tests and journeys; the real clock and random ids are in `src/lib/server/system.ts`. |
| `src/lib/core/reports/` | Reports, pure: reports and revisions as stored (`report.ts`), what makes two sources the same (`report-identity.ts`), the agent's sections (`section-requests.ts`) and reading orders (`reading-order.ts`), a Delve's history (`timeline.ts`), reports in plain words (`describe-report.ts`), a diff's size (`diff-size.ts`) and moving between Delves (`switch-delves.ts`). |
| `src/lib/core/update/` | Bringing a diff up to date (DESIGN 6.2), pure: where each line of a later tree was (`line-map.ts`), the carry-over of sorting and marks to the new version (`carry-over.ts`, whose rules are at its top), of the agent's notes (`carry-notes.ts`) and of threads (`reanchor.ts`), and what an update did (`update-summary.ts`). The invariants are held over random histories by `carry-over.invariants.test.ts`. |
| `src/lib/core/since/` | The changes since a review (DESIGN 6.5), pure: the files of the comparison and how the source moved (`since-files.ts`), one file's blocks (`since-lines.ts`), the view of them (`since-view.ts`) and where it can start (`since-choices.ts`). The server's half is `src/lib/server/reports/changes-since.ts`. |
| `src/lib/core/viewer/` | What a Delve's page shows, pure, so the page and the routes count the same things: each file's parts and the page's frame (`parts.ts`), one part's lines (`part-lines.ts`), with what it folds of a hunk of its own (`hunk-folds.ts`) and the folds next to each other it draws as one row (`gathered-folds.ts`), reading order and the next unread place (`reading-order.ts`, `reading-places.ts`), a line in pieces (`line-pieces.ts`), side by side (`side-by-side.ts`), the words a rewritten line changed against the line paired with it (`changed-words.ts`), the panel of Declarations changed, its rows in reading order, gathered by file under the containers that hold them, the runs of rows with the same state tagged once, and how many are shown (`declaration-lines.ts`), and each row's header drawn as code, a signature change's or a rename's old header over its new, lined up, with the names its file's lines use found where they are drawn (`declaration-diff.ts`), the lines a comment on a row is on and which comments are drawn under it (`declaration-comments.ts`), and the viewer's words (`words.ts`). |
| `src/lib/core/search/` | Searching, pure: finding text in a line (`find-text.ts`), what a search of the diff reads of each part and how its matches are counted, the same in the daemon and on the page (`diff-search.ts`), marking matches (`marks.ts`), and searching the whole repository with `git grep`, with its limits (`repository-search.ts`). |
| `src/lib/core/github/` | GitHub pull requests as a source (DESIGN 3.1, 6.1), pure: a pull request read from its address, its identity and its words (`pull-request.ts`); which of a local repository's remotes is on GitHub (`github-repository.ts`); an open pull request as the choose page lists it (`listed-pull-request.ts`); a finished review as one pull request review (`github-review.ts`); and whether the person signed in opened a pull request, which GitHub then lets them only comment on (`authorship.ts`). Every source a Delve follows is `src/lib/core/sources/source-spec.ts`. |
| `src/lib/server/sources/github/` | GitHub pull requests as sources, imported from `index.ts`: how GitHub is reached (`github-access.ts`), its REST calls (`github-api.ts`), a pull request's snapshot (`snapshot-pull-request.ts`), the downloads kept so an update fetches only what is new (`kept-fetches.ts`), and posting a review (`review-post.ts`). |
| `src/lib/core/history/` | The choose page's rules and words, pure: which commits may be chosen and the source they open (`commit-selection.ts`), a commit's or a run's size (`commit-size.ts`) and title (`commit-run.ts`), where a branch is kept (`branch-place.ts`), and what a remote has that this copy has not fetched (`remote-check.ts`). |
| `src/lib/core/image/` | Images as pictures (DESIGN 8.4), pure: which files are images and the largest shown (`image-format.ts`), an image's size in pixels from the start of its bytes (`image-dimensions.ts`), how it is drawn and described (`image-words.ts`), the ways a changed image is compared (`compare-modes.ts`) and which pixels changed (`pixel-difference.ts`). |
| `src/lib/core/markdown/`, `src/lib/ui/viewer/MarkdownView.svelte`, `markdown-render.ts` | Markdown files drawn rendered (DESIGN 8.4). The pure rules are in `core/markdown/`: which files are Markdown (`markdown-file.ts`), their blocks (`blocks.ts`) and the rich diff (`rich-diff.ts`). On the page, `MarkdownView.svelte` draws a file, `markdown-drawing.ts` decides its blocks and `markdown-render.ts` turns each into safe HTML. |
| `src/lib/core/disk-usage/` | What each Delve takes on disk (DESIGN 9.1), pure: its own figure, which deleting it frees, and what it shares with other Delves of its store (`delve-sizes.ts`), and the words for them (`disk-words.ts`). |
| `src/lib/core/highlight/` | Colouring code by language (DESIGN 8.3), pure: which language a file or a fenced code block is in, and how one is added (`language.ts`), when a file is too much to colour (`limits.ts`), and a run of colour on a line (`colour-run.ts`). |
| `src/lib/server/highlight/` | The blob and snippet colour cache. TypeScript, TSX, JavaScript, JSX and Go use tree-sitter queries in `src/lib/server/code/tree-colours.ts`. When a declaration scan parses a file, it shares packed colours with this cache. A colour request on its own skips tag extraction. Repository indexing stays tags-only. Shiki handles other languages and provides a fallback for incomplete syntax or unavailable tree colours. Shiki runs only in the highlighting worker, a thread of its own (`highlight-worker.ts`, with `highlighter.ts`), so preparing a grammar holds up no request; `colour-worker.ts` is the daemon's side of it, and `file-colours.ts` keeps the colours of whole files. GLSL, which Shiki's C++ grammars embed and whose project states no licence, is left out of the build: the grammars left out are in `left-out-grammars.ts`, and the command's build gives their files as `no-grammar.ts` (`scripts/left-out-grammars.ts`). |
| `src/lib/core/code/`, `src/lib/server/code/` | Reading code with tree-sitter (DESIGN 8.7), for codebase exploration. Pure: which grammar reads each language (`grammars.ts`) and which have a pack (`packs.ts`), what reading a file finds, its lines with syntax errors (`parsed-code.ts`) and, with a pack, its tags: definitions, references, imports and package (`tags.ts`); Declarations changed, the two sides' definitions matched (`declarations.ts`) and placed in the groups of a view (`declaration-places.ts`), with its words, the same on the page and in `get_diff` (`declaration-words.ts`), and which of a view's rows the reviewer has read, each known by a hash of the row and the group that lists it, with no line numbers, so a row read stays read until it changes (`declaration-read.ts`, the hash a `DeclarationToken`, kept in the `declarations_read` table and sent by the `declarations/read` route), and its headers, and the peek's, coloured as the same code in their files, laid over their lines, on the page alone (`header-colours.ts`, drawn by `HeaderCode.svelte`, from `declarations/colours` and the definition route, which colours only from colours already worked out); Kotlin's grammar's record (`grammar-record.ts`) and the pins the weekly update moves (`grammar-pins.ts`); going to a definition, a name's definitions ranked by nearness (`lookup.ts`), the names on a line chosen with the pointer or a tap (`names-on-line.ts`) and the words of the peek (`definition-words.ts`); finding references, a definition's uses found by name, grouped as the diff's changed lines, its files' other lines and the rest of the repository and ranked by nearness, with the repository search's limits (`references.ts`). In the daemon: the code worker, a thread of its own that alone holds tree-sitter, loads a grammar the first time a file of it arrives and runs its pack's tag query (`code-worker.ts`, `tags-of.ts`); the packs, each a tag query and the small rules it leaves to code, such as the wrappers and attributes a header starts with, each tested on a fixture of its language in `fixtures/`, those in JavaScript and TypeScript ending in `.txt` so the project's own checks leave them alone (`packs/`, `kotlin-tags.test.ts`, `pack-tags.test.ts`); what reading a blob found, kept on disk in the data folder's `code/` by pack and blob, counted on the Storage page and dropped after a collection for blobs no store holds (`kept-code.ts`, with `store/held-blobs.ts`), and read for one blob, or not, as the code worker allows (`blob-tags.ts`); the daemon's side of it, started when first needed and stopped with the report service (`code-reader.ts`), and the report service's, which reads both sides of each changed file and keeps a few snapshots' declarations (`reports/declarations.ts`) and the colours of their headers (`reports/declaration-colours.ts`); the index of each snapshot side's definitions by name, and of the names each of its files uses, built in the background from what was kept, sharing blobs between trees, and not built for a tree with more files in languages with packs than the daemon's start-up option (`codeIndex`) allows, 100,000 unless a test lowers it (`tree-index.ts`); the report service's lookup of a name, from the diff's own files until the index is ready (`reports/definitions.ts`), and of a definition's references, which reads the files the index says use the name, nearest first, until the limits (`reports/references.ts`); and the routes that give a line's names, a name's definitions and a definition's references (`src/routes/api/diffs/[id]/names`, `definition`, `references`); where the worker finds the WebAssembly, beside it in the build or in the packages from the sources (`grammar-files.ts`); and Kotlin's grammar, built by `pnpm grammars:build` and committed with its record and LICENSE (`grammars/kotlin/`), never edited by hand. The other grammars are npm packages pinned in devDependencies, with `allowBuilds` false in `pnpm-workspace.yaml`, so installing them builds nothing. |
| `src/lib/core/settings.ts` | How the person likes diffs shown and searched, and whether a release asks for a newer one, with the defaults. Kept in the database's `settings` table, one row per setting changed. |
| `src/lib/core/review/` | The reviewer's own state (DESIGN 5), pure: reviewed marks (`reviewed-marks.ts`) and marking them (`mark-reviewed.ts`), progress (`progress.ts`), draft comments and flags, the overall review, the agent's notes and the reviewer's requests to it, threads of earlier reviews and a thread's change (`threads.ts`, `thread-change.ts`), and a finished review as text written for a language model (`review-export.ts`). |
| `src/lib/core/storage/` | The pure half of storing the assignment state and the reviewed marks: turning them into rows of unit runs and back, checked against the diff, so a damaged table is an error and not a wrong review, and finding the file-level units that rows written before files with lines had them lack (`pathsMissingFileUnit`). |
| `src/lib/server/db/` | The database (DESIGN 9): one SQLite file, `diff-delver.sqlite`, in the data folder, opened with `node:sqlite` from `index.ts`. Numbered, forward-only migrations are in `migrations.ts`; all SQL runs inside `read` or `write`, one transaction each; `tables/` has one module per table, the only code that sees raw rows. Paths are BLOBs of git's exact bytes. |
| `src/lib/server/reports/` | The report service, the one entry point the daemon's routes and the MCP tools call: start from `index.ts`, then `report-service.ts`, whose header says what it keeps where and which collaborators it is made of. The tests beside it each say what they hold; `fixtures/before-file-units/` is made by `pnpm fixtures:old-database`, never by hand. |
| `src/lib/server/git/` | Running git. Everything that calls git goes through `run-git.ts`, isolated from the machine's git config and every `GIT_` variable; `read-diff.ts` reads the diff between two trees with the one fixed diff command, and `alternates.ts` borrows another repository's objects read-only. |
| `src/lib/server/store/` | The snapshot store (DESIGN 3.2): one bare git repository per reviewed repository, at `<data directory>/stores/<store id>.git`, holding snapshots of a base and a head tree. Import it from `index.ts`; `snapshots.ts` takes and pins a snapshot, `read-snapshot.ts` reads one, and `store-lock.ts` keeps garbage collection from everything else. The data directory is a parameter everywhere; `machineDataDirectory` gives this machine's default. |
| `src/lib/server/sources/git/` | Local git sources (DESIGN 3.1), imported from `index.ts`: a working tree, the index, a commit or a range turned into a snapshot without writing to the repository (`snapshot-git-source.ts`), the cheap checks for change, the no-argument start (`suggest-source.ts`), and, for the choose page, a repository's history (`history.ts`) and asking a remote what it has (`check-remote.ts`). |
| `tests/support/` | Shared test helpers, each saying in its header what it is for. Start from `journey.ts`, the journey helper (a journey gets only its `Journey`, never a Playwright page or locator, and lint keeps it so), `journey-world.ts`, a journey's daemon and repositories, and, for integration tests, `daemons.ts` and `fixture-repos.ts`; the stand-ins for GitHub, Tailscale and systemd are here too. `journey.spec.ts` tests the journey helper itself. |
| `tests/browser/` | Browser specs, `<name>.spec.ts`: one part of a page each, such as where a control keeps its place or which keys it takes, checked in the journey browser and run with the journeys, but with no screenshots. Unlike a journey, a spec may use Playwright's page and locators directly. |
| `tests/agent-trials/` | The agent trials (see [Agent trials](#agent-trials)), with their results in its README: `run.ts` is `pnpm trials:run`, `recording.ts` a recording's schema, and `replay.test.ts` replays every recording in `recordings/` in `pnpm verify`. The agent's own transcripts go to the ignored `transcripts/`. |
| `site/` | The website (see the top of this file): `index.html` and `style.css`, nothing else. It names journey screenshots as `screenshots/<file>`; none is copied here. |
| `plugins/claude-code/` | The Claude Code plugin, not installable yet (no marketplace, and no release for its server address to find): its manifest, an `.mcp.json` that runs `diff-delver mcp` from the newest release, and the skill, `skills/diff-delver/SKILL.md` (DESIGN 7.3), the one copy of it, which `skills/diff-delver` links to. |
| `scripts/verify.ts` | The `pnpm verify` runner. |
| `scripts/push-check.ts`, `commit-identity.ts`, `.githooks/pre-push` | `pnpm push:check`: which commits about to be pushed were made by an address not on the allow-list in `issue-tracker-identity.ts`, the same list the beads scan uses, with any address in a subject hidden (`commit-identity.ts`), and the opt-in hook that runs it before `git push`. Tested by `commit-identity.test.ts`. |
| `src/app.css` | The design scale and the shared styles. See [Design scale](#design-scale). |
| `scripts/design-scale.test.ts` | Holds every style to the [design scale](#design-scale). |
| `scripts/documents.test.ts` | Holds the documents to what they point at: every link from `README.md`, `docs/` and `tests/agent-trials/README.md` to a file or a heading finds one, and every picture in the README is a journey screenshot with both themes; and the website's links, ids, pictures and links to this repository's files on GitHub likewise. |
| `scripts/release-package.ts`, `release-check.ts`, `release-preflight.ts`, `release-changes.ts`, `third-party-notices.ts`, `bundled-packages.ts` | Releasing (see [Releasing](#releasing)): `pnpm release:package` and `pnpm release:check`, version allocation and publication checks (`release-preflight.ts`), the changelog (`release-changes.ts`), and the licences and notices the package carries. `release.test.ts` and `release-workflow.test.ts` hold them to their rules. |
| `scripts/grammars.ts`, `code-grammars.ts` | `pnpm grammars:build` and `pnpm grammars:update`; and the command build's plugin that copies the code worker's WebAssembly beside it and records the packages it came from (`code-grammars.ts`). |
| `scripts/test-environment.ts` | What every test runs with, set by the Vitest and Playwright configs (`prepareTestEnvironment`): no daemon started as a systemd user service, none of diff delver's variables that choose an instance or data folder, and none of git's that choose a repository, so no git a test runs, as under a rebase's `--exec`, writes into the repository the tests were run from. |
| `scripts/test-time-limits.ts` | Each type of test's time guidance and its hang timeout, the only time limit that fails a test, and the hang timeouts of waits within a test. The Vitest and Playwright configs and `pnpm verify` read it. |
| `scripts/journeys.ts` | The commands that compare, update and repeat desktop and phone screenshots, and the check `pnpm verify` runs for committed screenshots no step produces. `apple-screenshots.ts` takes the macOS command into an isolated Linux checkout, prepared by `apple-screenshots.sh`. `journey-screenshots.ts` names the images and finds stale ones; `png-pixels.ts` compares two images pixel for pixel; `woff-to-sfnt.ts` unpacks a WOFF font. |
| `scripts/test-timings.ts` | Reads the test reports and works out which tests went over their guidance, for `pnpm verify`; `test-notices.ts` reads the notices tests recorded. |
| `scripts/eslint-journey-rules.ts` | What lint forbids in journey files: Playwright's other fixtures, the methods that run code in the page or change it without input, direct input other than the helper's keys on `journey` and on another device's `device`, and dynamic property access. |
| `scripts/eslint-core-purity.ts` | The lint rule `core/purity`, for what core may not touch that the built-in rules cannot see: `Date` other than `Date.UTC` and `new Date(value)`, `Temporal.Now`, `Intl`, `Reflect.construct`, `import.meta` and locale- or timezone-dependent methods. Tested by `scripts/core-purity-rule.test.ts`. |
| `scripts/capture-diff-fixtures.ts` | The `pnpm fixtures:capture` script. `capture-old-database.ts` is `pnpm fixtures:old-database`'s, and `mcp-surface.ts` `pnpm mcp:surface`'s. |
| `scripts/bd.ts` | The `pnpm bd` wrapper. `bd-push.ts` decides which commands are checked first, when a push is tried again and what a finding says; `private-data-scan.ts` finds personal and sensitive data in the issue data; `issue-tracker-identity.ts` holds the agent identity and the email allow-list. |
| `scripts/ci-commits.sh`, `ci-install-jj.sh` | `ci-commits.sh` lists the commits a push must verify, for CI, and splits them into jobs; `ci-install-jj.sh` installs one release of jj, checked by its SHA-256, before every CI job that runs `pnpm verify`. |
| `.github/workflows/verify.yml` | CI: `pnpm verify` on every commit of every push to `main`, including rewritten commits. Three jobs run in parallel per batch. `pnpm verify checks` runs formatting and type checking together, builds, then runs lint and Vitest together. A failed stage stops the next one. `pnpm verify browser` runs browser and helper specs, and `pnpm verify screenshots` runs every journey and audits the images. Each builds the same revision. |
| `.github/workflows/pages.yml` | The website on GitHub Pages: on a push to `main` that changes `site/`, the journey screenshots or itself, and by hand, it copies `site/` and each screenshot `site/index.html` names, failing on one that is missing, and deploys them. It never builds or releases. Pages is turned on once in the repository's settings (Pages, Source: GitHub Actions). |
| `.github/workflows/grammars.yml` | Newer grammars, proposed each week and when started by hand, in two jobs, so no code fetched from the network runs where a token can write. The first may only read: `pnpm grammars:update`, stopping quietly when nothing moved; otherwise `pnpm verify`, and what changed handed on as a patch in an artifact. The second, alone allowed to push and to open pull requests, runs only git, jq and gh: it refuses a patch that changes any file but `package.json`, `pnpm-lock.yaml` and Kotlin's grammar, record and LICENSE, or makes one other than a plain file, or, checked with jq against the commit, changes `package.json` other than by moving a grammar's or `web-tree-sitter`'s version in `devDependencies` to another exact version, or Kotlin's record other than its commit, its CLI's version and sha256 and its sha256; applies it to the commit the first job verified; commits it as the agent identity; and force-pushes the branch `grammar-updates`, with the token given to git for that one command, together with `refs/grammar-updates/pushed`, a ref only the workflow writes, which records what it pushed. It pushes only when the branch is not there or is that ref; otherwise someone else pushed to it, and it leaves it alone, saying so in the run's summary and with a warning. Then it opens or updates a pull request against `main`, saying what moved, that it is reviewed before it reaches `main`, and that the lockfile, which no check reads, is read before anything is run from the branch. Opening the pull request needs "Allow GitHub Actions to create and approve pull requests", in the organisation's settings as well as the repository's; when GitHub refuses it, the branch is still pushed, and the run's summary says what moved, GitHub's reason and the address to open the pull request by hand, with a warning on the run. No checkout keeps the token, and its actions are pinned to commits. |
| `.github/workflows/release.yml` | The release, started only by hand: checks, `pnpm verify`, packing and trying the package, then the GitHub release. It uses no Actions cache, since code any job runs, such as the packages the grammar workflow fetches, can write one; `grammars.yml` uses none either. See [Releasing](#releasing). |
| `.beads/` | The beads issue tracker's settings. The issue database itself is not in git; it syncs through `pnpm bd push` and `pnpm bd dolt pull`. After cloning, `pnpm bd bootstrap` fetches it. `private-terms.txt`, if you make one, is ignored by git. |

**Tiny-type files.** A tiny type and its parse function live in their own file
named `<name>.tiny.ts` under `src/lib/core/`, for example `line-number.tiny.ts`.
Those are the only files where lint allows a type assertion (`as`) or a type
predicate (`v is T`, `asserts v is T`), since either can forge a tiny type. The
`Tiny` brand itself is in `src/lib/core/tiny.ts` and `Result` in
`src/lib/core/result.ts`.
Comments cannot switch lint rules off, in code (`noInlineConfig`) or in a Svelte
template (`svelte/comment-directive` is off); fix the code instead. A
`svelte-ignore` comment is not lint: it silences the Svelte compiler's
accessibility warnings it names on the element after it, and is used only where
the keyboard reaches what the element does another way: through the controls
inside it, or, for a list's option, through its combobox.

## Draft comments and who may write them

The reviewer's draft is their comments, their flags (comments of kind `flag`,
whose words may be none), their replies to threads of earlier reviews (a
comment that names its thread, `reply_to`), the threads it resolves or opens
again (`draft_resolutions`) and the overall review (`draft_summaries`, one row
per Delve). It goes through the `comments` and `overall` routes and the report
service, which changes a comment's words, or deletes it, only from a page that
shows the Delve's current version and read the words as they are, so a page
that is behind changes nothing and keeps what was typed
(`editDraftComment`). Finishing records the draft with the review and starts a
thread for each other comment and flag. What each row holds is said in
`src/lib/server/db/tables/draft-comments.ts` and in the tables' comments in
`migrations.ts`. The tab keeps work in progress across updates and regroups
(`kept-comments.ts`). Line editors autosave to `unfinished_comments` after a
pause. Save and Discard retire the editor so a late request cannot restore it.
Only an explicit submission adds the comment to the review.

The browser's API client counts calls in `review-sync.svelte.ts`. A retry uses
the same `x-review-action` ID and an increasing `x-review-attempt`. Allow
automatic retries only for reads, repeatable writes and operations with
duplicate protection. `draft_actions` records the result of a submission in
the same transaction as the change. Overall review retries can replace an
earlier attempt while it remains the last writer. The tab keeps outstanding
requests in memory and asks the browser to warn before leaving.

A comment or a flag can also be written on a row of Declarations changed
(DESIGN 8.7), from its state's menu or with `c` and `f` on it. It is an
ordinary draft comment, through the same route and report service, on the
lines the declaration's header is on: the head's, or the base's for a removed
declaration (`core/viewer/declaration-comments.ts`), changed lines or not. The
panel draws under a row every saved comment and flag on exactly those lines,
wherever it was written. A box begun under a row, new or a saved comment's
being changed (`Writing.openedIn` is `panel`, with the row, its panel's id
and its key, in `panelRow`), is drawn under the row while a panel on the
screen draws that row, and under its lines while none does: with the panel
folded, hidden by View or in the view not shown, the row past "and N more",
or, after a regroup, in a group whose panel no longer lists it, until a
regroup lists it there again. Going to it from the draft review while no
panel draws it leaves it under its lines from then on.

A comment or a flag can be on lines of any text file of its version, not only
the diff's (DESIGN 8.7). The page sends a file of the diff by the diff's path,
from the diff or the file reader alike, so one comment is drawn in both; any
other text file, not a symlink, is the same on both sides and is taken only
on its new side, and its row says so (`file_in_diff`, kept on the finished
comment too, and for a reply worked out from its lines in the version it is
written on). The draft review's list
goes to such a comment in the file reader, the review's text marks its
heading `(new, file not in the diff)`, and a pull request's review puts it in
its text, as every comment and flag GitHub cannot place, with a link to its
lines at the commit they were read from, shown as text (`?plain=1`)
(`core/github/github-review.ts`). A finished one becomes a thread, followed
through git's diff of the whole tree like any other.

Every browser that reaches the daemon reads, ticks, writes the drafts,
finishes reviews and deletes Delves, with no code, token or cookie, so an
address works however often and for as long as its page exists. The gate
(`request-gate.ts`) checks only that the `Host` is the machine's own name, at
any port, and that a change's `Origin` is the address the request came to; the
tailnet listener has rules of its own (`tailnet-gate.ts`). MCP has a bearer
token of its own and never reads or writes drafts. The command's bearer token
alone stops the daemon and turns the tailnet on or off (`commandOnly` in
`src/lib/server/api/request.ts`).

## How the viewer stays in step

The page takes everything it shows, the agent's writing among it, from the
frame of the version on screen, and checks that frame's stamp before it
fetches it again (`src/lib/server/reports/frame-versions.ts`). Agent prose is
drawn so it cannot make the browser request anything
(`src/lib/ui/viewer/agent-markdown.ts`). A regroup loads the parts again and
keeps the reader's place and the keyboard (`regroup.svelte.ts`, with
`place-keeping.svelte.ts` and `regroup-focus.ts`).

A Delve's page loaded again, by a reload, such as the one it offers when the
daemon was replaced, or by Back or Forward from another page, goes back to the
file and line the reader was on. The page records it with the tab's history
entry, through SvelteKit's `snapshot`, and returns to it as Return to bookmark
does, but quietly (`place-keeping.svelte.ts`).

## Open file

Open file reads the pinned revision's trees: names are matched from the head
tree, with the files the diff deletes from the base (the `files` route), and
the file reader reads a page of `FILE_PAGE_LINES` (200) lines at a time. The
reader is a shallow history entry over the Delve, so Back restores the Delve
and its place; Forward reads the revision in the reader's address, and a jump
from the reader to the file's change opens that revision of the diff if the
page shows another (`file-reading.svelte.ts`). On the Delve's current version,
while it is open, the reader's line numbers take lines as the diff's do,
pointer, touch and keys (`c`, `f`, `g`, Shift with the arrow keys), and open a
menu under them, Comment, Flag and, on a changed line, Show the change; the
comments, and on the version the page shows the threads of earlier reviews,
are drawn under their lines (`FileReader.svelte`), and a thread on a file the
diff does not change is gone to there, from the dock and with `p`
(`go-to.svelte.ts`). Escape in a comment with words in it asks nothing of the
reader's dialog, which a browser may close however its cancel is refused,
and a dialog that closes by itself puts the reader away. Asking the agent
stays on the diff's lines.

## Going to a definition

A name in code of a language with a pack is chosen with `g` on a line's number, which shows the
line's names (`NamesMenu.svelte`), with a click on a name the pointer
underlines, or with a tap, which takes the nearest name (`code-column.ts`,
`line-names.ts`). Its definition is peeked at over the page
(`PeekPanel.svelte`), a history entry of its own, so Back closes it; opening it
replaces the peek with a step of the file reader's trail, and each step says how
many entries it is from the Delve, so Back to the review returns there in one
press, as Escape and Show in diff do; Back steps along the trail
(`peek.ts`, `file-reading.svelte.ts`). Find references, in the peek or in the
reader's bar at a definition the trail went to, shows the definition's uses in
the peek's place (`PeekReferences.svelte`), listed as the repository search
lists lines (`FoundLine.svelte`): a changed line goes to the diff, as See the
change does, and any other opens in the reader as a step of the trail. A
journey holds the index part-way
with `holdIndex` and lowers its limit with `useMostIndexedFiles`.

## Running diff delver while developing it

Several diff delvers can run on one machine, each an instance with its own data
folder, daemon and port (DESIGN 3.3). A build made in a linked git
worktree of diff delver uses an instance named after the worktree's folder,
so `node bin/diff-delver.js` there, or an agent's `diff-delver mcp` from it,
never stops, replaces or reads the project owner's own diff delver; it says
which instance it is on its first line, and its pages say it beside the build.
Its data is in `instances/<name>` in the default data folder. The main
checkout's build and every release use the default instance; `--instance
default` asks for it from a worktree, and `--instance <name>` for any other.
`diff-delver stop` from the same build stops the instance it started.

An instance's data stays until you remove it. `diff-delver instances` lists
every instance, whether its daemon is running and where, about what it takes
on disk and, for a named one, the copy of diff delver that last ran it (its
daemon records that copy's folder in `copy.json` when it starts), and ends
with the one command that removes those whose copy is gone. `diff-delver
instances remove <name>...` stops each one's daemon as `diff-delver stop`
does, then deletes its folder; it never removes the default instance. Use
these rather than deleting folders by hand. A data folder given by its path
that is an instance's own is that instance, as is the default folder.

Where the session has systemd, the daemon runs as a user service named after
its instance (`systemctl --user status diff-delver-<name>`), so it outlives
the terminal or agent that started it. Tests never start one: they set
`DIFF_DELVER_NO_SERVICE`, and give their own data folders.

## How we work

- **Straight to `main`.** No feature branches and no pull requests. Work lands as
  a series of small commits on `main`. The one exception is the weekly grammar
  workflow's pull request (`grammars.yml`), from the branch `grammar-updates`: it
  is reviewed like any package before it reaches `main`. The person reviewing it
  first reads the diff of `package.json`, `pnpm-lock.yaml` and `grammar.json`,
  before running anything from the branch: the workflow checks that only the pins
  moved in `package.json` and `grammar.json`, but cannot check the lockfile, which
  `pnpm install` follows. Then they check that the rebuilt Kotlin grammar matches its record, by
  running `pnpm grammars:build`, which builds it again and compares. It reaches `main` as any
  package does, never by GitHub's merge button: fetch `grammar-updates`, rebase it
  onto `main` with the agent identity set, run `pnpm verify` and `pnpm
  push:check`, push `main`, then close the pull request.
- **Reviewed before it is pushed.** Work is done in packages: a handful of commits
  with one purpose. When a package is finished and passes `pnpm verify`, a separate
  review agent that did not write it reviews its commits against this guidance and
  the design. Findings are fixed in further commits, each passing `pnpm verify`.
  Only then is the package pushed. Nothing unreviewed reaches `origin`. A finding
  that names a dependence on the machine, such as the user name, the home folder,
  a tool installed here, a file git ignores, the locale or the time zone, is fixed
  before the push, however minor it is called. CI runs on another machine.
- **Every commit stands alone.** Each commit compiles, passes formatting, linting
  and type checks, and passes the whole test suite. Checking out any commit on
  `main` gives working software. There are no "fix the build" or work-in-progress
  commits.
- **One command decides.** `pnpm verify` runs everything a commit must pass:
  format check, lint, `svelte-check`, the Vitest suite, a production build and
  the Playwright journeys. Run it before every commit.
- **CI is the backstop, per commit.** CI runs `pnpm verify` on every commit that
  reaches `main`, not only the newest, so a commit that fails on its own is found
  even when a later one repairs it.
- **If `main` breaks, that comes first.** Fix it or revert the commit before
  anything else.
- **Speed is a feature of the suite, and coverage comes first.** Write tests so
  they run fast; never remove, shrink or skip a test that is needed in order to
  save time. The limits are under [Testing](#testing) and they are guidance.
- **Not published to npm.** The package is private and stays that way. Never run
  a publish command and never reserve the name on a registry.
- **Releases only by hand.** A release is made only by a person starting the
  release workflow; it runs every test before it packages. Nothing releases
  automatically, and nothing else makes a release, a release tag or an asset.
- **Commits carry the agent identity.** Every commit's author and committer is
  on the allow-list, and `pnpm push:check` passes before a push. See
  [Committing as the agent](#committing-as-the-agent).
- **Work is tracked in beads.** See [Tracking work](#tracking-work).

The repository is used with both git and jj, and jj does not run git hooks, so the
check cannot rely on a pre-commit hook alone. `pnpm verify` and per-commit CI are
the mechanism.

## Committing as the agent

Every commit that reaches `origin` is made as the agent identity, `Agent Plog
<plog-agents@lab273.com>`, as author and as committer: an address in pushed
history cannot be taken back. Plain git and jj take the identity from the
machine's settings, which hold a person's own, so set it for each commit, or
once in the clone's own settings:

- git, per command: `git -c user.name="Agent Plog" -c
  user.email="plog-agents@lab273.com" commit …`.
- git, for a shell or an agent's session: set `GIT_AUTHOR_NAME`,
  `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL`, which
  every git command there, a rebase or an amend among them, then uses.
- jj, per command: `jj --config user.name="Agent Plog" --config
  user.email="plog-agents@lab273.com" …`, or `JJ_USER` and `JJ_EMAIL` in the
  environment. jj keeps a change's author once it is made, even when another
  session made the change, so before describing or committing a change you did
  not start, run `jj metaedit --update-author` with the identity set (older jj:
  `jj describe --reset-author`).
- git and beads, for a clone: `git config user.name "Agent Plog"` and `git
  config user.email plog-agents@lab273.com`, without `--global`, which every git
  command in that clone then uses, as do plain `bd` and beads' hooks there,
  which record the agent's address but `Agent Plog` where `pnpm bd` records
  `plog-agents`; and
  for jj, `jj config set --repo user.name "Agent Plog"` and `jj config set --repo
  user.email plog-agents@lab273.com`. Do it only in a clone where you never
  commit as yourself.

Check after each commit with `git log --format='%an <%ae> | %cn <%ce>'`. To
put a commit right before it is pushed, amend it with the identity set and
`--reset-author` (`git commit --amend --no-edit --reset-author`, or the same
in `git rebase --exec` for several; `jj metaedit --update-author -r <change>`
for a change); its tree is unchanged.

Before every push, `pnpm push:check` lists the commits not yet on
`origin/main`, of `HEAD` and of a local `main`, whose author or committer is
not on the allow-list in `scripts/issue-tracker-identity.ts`, the same list
the beads scan uses. Run it as a step of its own: a push made in the same
command, such as `jj git push` after a describe, cannot be stopped by what it
finds. `pnpm verify` prints the same commits as a warning, which never fails
it. It names each by short id and subject, never by its address, and is a
flag for honest mistakes, as `pnpm bd push` is: to allow another address, add
it to the list.

`.githooks/pre-push` runs the check on what `git push` sends and stops the
push when it finds any; `git push --no-verify` pushes regardless. It is off
until you turn it on, for this repository alone, with `git config
core.hooksPath .githooks`. It runs the `node` on `PATH`, which must be Node
26, as it is in a shell where nvm has run. jj runs no git hooks, so with jj
run `pnpm push:check` before `jj git push`.

## Releasing

A release is a tarball on GitHub, `diff-delver.tgz`, which the command under
[Use it](../README.md#use-it) fetches from the newest release. Only the release workflow makes one,
and only when a person starts it.

On GitHub, open **Actions → Release → Run workflow** and leave the branch on
`main`. There are no inputs. Every job uses the commit at dispatch, even if
`main` moves while the run waits or builds.

The run's creation time in UTC determines the year and month. The first
December 2026 release is `2026.12.001`, tagged `v2026.12.001`. The sequence
advances past existing tags and releases and resets each month. The limit
is 999 per month. The CLI preserves the padding. Inside the tarball, npm
requires unpadded numbers in package.json, for example `2026.12.1`.

The workflow runs `pnpm verify`, builds the named version, packs it and tries
the tarball with npx. The notes list first-parent commit titles since the
previous stable release, including direct pushes, with a link to the full
comparison. The previous release must be an ancestor of the selected commit
and there must be new work. Before publishing, the workflow checks the
version and previous release again, including any draft name conflicts.

Afterwards, check the notes, tarball and checksum on GitHub. If creation
failed partway through, check the release and its tag before retrying.
Keep a complete release. For an incomplete one, remove the partial release
and its tag before starting another run. Follow [Upgrading](../README.md#upgrading)
and check the version with `--version`.

The scripts it runs can be run locally: `pnpm build`, `pnpm release:package`, `pnpm
release:check`. They never publish, tag or upload anything.

## Tracking work

Issues and tasks live in [beads](https://beads.gascity.com/) (`bd`), not in
documents, code comments or an agent's memory. If work is owed, found, blocked or
decided, it gets a bead.

Run beads through `pnpm bd`, which takes the same arguments as `bd` and passes
its output and exit status through unchanged.

| Command | What it does |
|---|---|
| `pnpm bd ready` | What can be worked on now: open, with nothing blocking it |
| `pnpm bd show <id>` | One issue, with its notes and dependencies |
| `pnpm bd create "Title" -t task -p 2 -d "…"` | A new issue. Types include `task`, `bug`, `epic` and `decision`; add `--parent <epic>` and `--deps <id>` |
| `pnpm bd update <id> --claim` | Take an issue and mark it in progress |
| `pnpm bd note <id> "…"` | Add what was learned or decided |
| `pnpm bd close <id> --reason "…"` | Finish it, naming the commits |
| `pnpm bd push` | Flag likely personal data, then publish the issue data (see the rules below) |

How we use it:

- One epic per build step in the design, plus one for process and tooling. Tasks
  hang off an epic and depend on what must come first, so `pnpm bd ready` is the queue.
- Claim an issue before starting it and close it with the commit ids when it is
  done and pushed.
- File what you find while working on something else as a new issue instead of
  fixing it in passing or leaving a comment in the code.
- A question only a person can answer gets the `needs-human` label.

**Nothing personal or sensitive goes in a bead.** Issue data is public: it is
pushed to `refs/dolt/data` on `origin`, and beads keeps the full history of every
edit, so a later correction does not remove what was written.

- No personal names, personal email addresses, usernames or home-directory paths.
  Refer to roles: "the project owner", "the reviewer".
- No secrets, tokens, keys or passwords, and nothing from a private repository or
  a customer.
- beads copies the git identity into every issue (`user.email` into `owner`,
  `user.name` into `created_by`). `pnpm bd` always runs it with the agent
  identity instead; plain `bd` does not, unless the clone's own settings hold
  the agent identity (see [Committing as the agent](#committing-as-the-agent)),
  so do not use it to change issues.
- That rule is the control. `pnpm bd push` is a helper for honest mistakes: when
  the command `pnpm bd` runs is `push`, `sync` or `dolt push` (after any of bd's
  global flags, such as `-C <dir>`), it first exports the current issue data and
  flags any field that holds an email address not on the allow-list in
  `scripts/issue-tracker-identity.ts`, something that looks like a secret, a
  home-directory path, or a term from `.beads/private-terms.txt` (a file of your
  own, one term per line, matched as whole words in any case, never committed). It
  lists each finding with the issue and field, secrets masked, and stops; add
  `--anyway` to push regardless. It does not check history, tables the export
  leaves out, or anything pushed another way: plain `bd`, unusual spellings, or
  beads' own automatic push (`dolt.auto-push`, which stays off). If something
  personal has got in, do not push; tell the project owner, because removing it
  means rebuilding the database. A push that times out on the network is tried
  again a few times.

beads' usage metrics are switched off on the project's machines
(`bd config set metrics.disabled true`), and `pnpm bd` sets `DO_NOT_TRACK` as well.

## Tiny types

Every domain value has its own type. No bare `string` or `number` crosses a module
boundary.

```ts
declare const brand: unique symbol;
type Tiny<T, Name extends string> = T & { readonly [brand]: Name };

export type ReportId     = Tiny<string, "ReportId">;
export type ReviewNumber = Tiny<number, "ReviewNumber">; // 1, 2, 3 within a report
export type TreeId       = Tiny<string, "TreeId">;       // git tree hash
export type RepoPath     = Tiny<string, "RepoPath">;     // path inside a tree
export type LineNumber   = Tiny<number, "LineNumber">;   // 1-based
export type ByteSize     = Tiny<number, "ByteSize">;
export type AgentMarkdown = Tiny<string, "AgentMarkdown">; // unsanitised
export type SafeHtml      = Tiny<string, "SafeHtml">;      // sanitised, renderable

export function parseLineNumber(n: number): Result<LineNumber, InvalidLineNumber>;
```

- A tiny type is made only by its parse function, which checks the value, or,
  for a label (below), only where that kind of value comes from. Code that holds
  a `LineNumber` knows it is a positive integer.
- Parsing happens once, at the edge: MCP tool input, HTTP request, database row,
  git output, CLI argument.
- Compound values are small read-only objects built from tiny types: `LineRange`,
  `CommentAnchor`, `RequestAnchor`, `SnapshotRef`.
- The types carry the safety rules. Agent text is `AgentMarkdown` and can only
  reach the page by passing through a sanitising renderer, which returns
  `SafeHtml`, the only thing the page draws with `{@html}`.
  A `Side` is `"old" | "new"`, never a boolean.
- `TextForAgent` and `ReviewerMessage` are labels, not checked values: any code
  may make one, and the type only records who the text is for. `GitStderr` and
  `SafeHtml` are labels too, and lint lets only the modules that make them (and
  tests) do so: `run-git.ts` for `GitStderr`, and the two sanitising renderers,
  `agent-markdown.ts` and `markdown-render.ts`, for `SafeHtml`.

Among the tiny types are the ids of a report (`ReportId`), a revision, a
snapshot, a section, a thread, a draft comment, an agent note and an agent
request, and a review's number (`ReviewNumber`); `TreeId`, `BlobId`, `CommitId`;
`RepoPath`, `Side`, `LineNumber`, `HunkId`; `Role`; `ByteSize`, `Timestamp`;
`AgentMarkdown`, `SafeHtml`; `DaemonToken`.

## Strong typing

- TypeScript `strict`, plus `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. No `any`. No `!`. `as` is allowed only inside a
  tiny type's parse function.
- One schema per boundary, written once with Zod, and the static type is inferred
  from it. The same schema validates an MCP tool's input and produces
  the tool's published JSON schema.
- Variants are discriminated unions, such as `SourceSpec`, `Bucket` and
  `RequestAnchor`, or unions of words, such as `ThreadKind`. Every `switch` over
  one is exhaustive, enforced with a `never` check.
- Expected failures are values, not exceptions: `Result<T, E>` with a typed error
  union such as `GitSourceError`, `UnknownRevision | NoCommitsYet | …`.
- Every error variant must map to a message for the reviewer: what happened and
  what to do next. The mapping is an exhaustive `switch`, so adding an error
  without writing its message does not compile.
- Database rows are parsed into domain types by one module per table. Nothing else
  sees a raw row.
- The UI and the server share one typed API client. A route's response type is the
  type the page receives.

## Testing

**Journeys.** The design lists the
[user journeys](DESIGN.md#10-user-journeys). Each has an end-to-end test file
named after it, `j<N>-<name>.journey.ts`. A journey checked in more than
one way has a file for each, named after the journey with what it adds, as
`j5-tests-apart-on-a-phone.journey.ts` is beside
`j5-tests-with-or-apart.journey.ts`. A journey file not in the design's list
checks one behaviour end to end in the journey browser, as
`regroup-large-change.journey.ts` does, or replays an agent trial (see
[Agent trials](#agent-trials)). A feature is done when its journey passes. New
behaviour starts with a new or changed journey.

**Real tests.** Tests use the real thing wherever it can run on a developer's
machine.

| Real | How |
|---|---|
| git and jj | Fixture builders run the actual commands to create repositories and workspaces in temporary directories. |
| SQLite and the snapshot store | Real files in a temporary data directory. |
| The daemon | Started on a free port and called over HTTP. |
| The agent | The MCP SDK's client, connected through the real stdio shim, running a scripted categorisation; and recordings of real agents, replayed the same way (see [Agent trials](#agent-trials)). |
| The browser | Playwright, including real clipboard reads. |

Stand-ins are used only where the real thing is outside the machine:

- **GitHub**: a local git remote that serves `refs/pull/N/head`, plus a small local
  HTTP server for the handful of REST calls. A separate opt-in suite runs against
  a public fixture repository.
- **Tailscale**: a stand-in `tailscale` command that answers `status`, `serve status`,
  `serve` and `serve off` as Tailscale does, passes requests on with its
  headers, and can linger, hang or ignore being asked to stop. No test runs the machine's Tailscale or changes what it serves.
- **Time**: a `Clock` passed in, with a settable implementation for tests.

No module mocking, and no fake git, file system or database.

**Three layers.**

1. **Core**, pure and fast: the line model, coverage arithmetic, carry-over
   matching, export rendering. Property-based tests hold the invariants, chiefly
   that every change line is in exactly one bucket after any sequence of `assign`
   calls and any diff update.
2. **Integration**: each source against real repositories, the store, the MCP
   tools.
3. **Journeys**: the end-to-end tests above.

**Keeping it fast.** Every commit runs the whole suite, so a slow suite slows
every change. Real tests and fast tests are both wanted. When the two pull apart,
the test wins: a necessary test stays, however long it takes, and the work goes
into making it faster, not into removing it. These are the means of having both:

- Most logic lives in the pure core, where a test takes milliseconds. The slower
  layers check wiring, not rules.
- Fixture repositories are built once per run, keyed by the script that builds
  them, and copied for each test.
- Nothing is shared: no fixed ports, no global state, a temporary data directory
  per test. Every test can run in parallel with every other.
- The daemon starts in-process and takes its data directory as an argument, so a
  test gets its own in a few milliseconds.
- Journey tests run against one production build, in one browser, each with a
  daemon of its own started in its worker's process in a few milliseconds, with a fresh
  browser context per test.
- No sleeps. Tests wait on events or conditions and take time from the `Clock`.
- Slow extras stay out of the per-commit run: the live GitHub suite, other
  browsers and the large-repository measurements. They run on a schedule and
  before a release.

Each type of test has a time limit, as guidance:

| Type of test | Guidance for one test |
|---|---|
| Core | 250 ms |
| Integration | 3 seconds |
| Journey | 20 seconds |

- A test over its limit is reported as a warning, not a failure. Treat the warning
  as a prompt to look for a faster way to test the same thing, or to move the
  test to the layer whose limit fits it. If neither is possible, the test stays.
- There is no limit on the whole suite. `pnpm verify` prints its total time and
  its slowest tests, and warns when the run has become unreasonably long, so a
  slowdown is seen in the commit that causes it.
- A much higher hard timeout remains on every test, only so that a test that
  hangs fails instead of blocking the run.

## Agent trials

The agent trials (`tests/agent-trials/`) put real coding agents, Claude Code and
Codex, in front of our MCP server and the skill, on fixture repositories, and record
what they do. A trial is the test of the agent interface that no scripted test can be:
whether a model that has read nothing else understands the tools, the answers and the
refusals, and sorts a diff the way a reviewer would want. Its results, and what was
changed because of them, are in [tests/agent-trials/README.md](../tests/agent-trials/README.md).

- **Run by hand, never in `pnpm verify` or CI.** A real trial spends the project
  owner's Claude or ChatGPT subscription; run one when the tools, their answers or
  the skill change in a way an agent would notice. `pnpm trials:run --agent claude
  --fixture ledger` runs one; `--agent codex`, `--fixture shop` and
  `--without-skill` choose the others. `--agent scripted`, the scripted
  categorisation behind the same proxy, costs nothing and is for working on the
  harness. The CLI must be installed and logged in.
- **Nothing of the person's reaches the agent but its login.** The harness runs it
  headless in a copy of the fixture outside this repository, with a home folder of
  its own holding only a link to the CLI's login, our MCP server only and the skill
  when asked for, within a time limit. Claude Code has no shell and may read only
  the copy; Codex's commands run in a sandbox that writes nothing and reads only the
  copy and the system's own folders; neither gets a flag that skips permissions or
  the sandbox. What each rule does and does not hold back is in the
  [results](../tests/agent-trials/README.md#what-the-agent-may-do). However the run
  ends, even interrupted, the CLI and what it started are stopped and the link and
  the temporary folder removed. The recording lists what the session loaded.
- **Recording again.** A trial writes `tests/agent-trials/recordings/<fixture>.<agent>[.no-skill].json`,
  replacing the earlier one, and the agent's own transcript to the ignored
  `tests/agent-trials/transcripts/`. Read both, compare the recording with the one in
  git, and commit it with what you changed because of it. Recordings are public:
  `pnpm verify` fails on one that holds a home folder, a user name, an email
  address, a token, a temporary path or an entry code.
- **Replay.** `pnpm verify` sends every recording's calls, in order, through the real
  shim to a real daemon on the same fixture, with the trials' fixed clock and
  sequential ids. A call the tools now accept or refuse otherwise fails it, naming the
  recording and the call; so does a final sorting that differs. A recording made
  with an older tool surface or skill (its `hashes`), and one whose answers are
  worded differently now, are listed among `pnpm verify`'s warnings with the command
  that records them again; neither fails it.
- **Screenshots.** A recording can also have a journey,
  `tests/journeys/trial-<fixture>-<agent>.journey.ts`, which replays it on the
  journey's daemon (`journey.agentTrial`) and takes the page's steps like any
  journey; its images are kept and checked like the others. Which recordings
  have one yet, and why the others do not, is in the results.

## Design scale

[DESIGN 1.3](DESIGN.md#13-design-principles) says what the scale is and what each
colour means. `src/app.css` has it as custom properties (`--size-…`, `--weight-…`,
`--space-…`, `--radius…`, `--color-…`) and, as classes and element styles, everything
more than one screen draws: buttons (plain by default, `primary`, `quiet`, which is
`tool` too in a bar or a menu, `danger`, and `small`), `switch`, `actions`, `chip`, `kbd`, `card`, `bare` lists, `tick`,
`label`, fields, dialogs, quiet links (`aside` for a small, muted one), the `chevron` and the focus ring. A component's
own `<style>` holds its layout only; a look a second component needs goes in
`src/app.css`.

The fonts are bundled, imported in `src/routes/+layout.svelte`: Inter for text, and
for code JetBrains Mono and Iosevka, of which regular and bold are bundled, with
their italics, so semibold code is drawn bold in it. Code is
drawn in `--font-code`, never with ligatures (`font-variant-ligatures: none` wherever
it is used). Which typeface that is is the setting `codeFont`, chosen in the View menu
(`ViewMenu.svelte`, beside the letter spacing, so the menu fits a phone's window, each Automatic choice naming what it draws at the window's width now, as "Automatic (Iosevka)"): left automatic, `src/app.css` makes it Iosevka on a window as
narrow as the one where the outline is put away and JetBrains Mono on a wider one; a
chosen one is written on the root element as `data-code-font`, by
`src/hooks.server.ts` as a page is sent and by a Delve's page when it changes
(`src/lib/ui/code-font.ts`), so every page draws it from the start. A browser
downloads a face only when text on the page is drawn in it. Lines of code, in the
diff, the file reader, read-only lines, a thread's code, a question's excerpts and
the search's results, also take `letter-spacing: var(--code-spacing)`, the setting
`codeSpacing`, chosen and written on the root element (`data-code-spacing`) the same
way: left automatic, letters 0.03em closer on a narrow window and as the typeface
draws them on a wide one. Paths, commands, keys and sizes keep the typeface's own
spacing.

Whether lines show their numbers, in the diff and the file reader, is the setting `lineNumbers`, chosen in the View menu and written on the root
element (`data-line-numbers`, `src/lib/ui/line-numbers.ts`) the same way: left
automatic, hidden on a narrow window and shown on a wide one. With numbers hidden, a
line's number button stays and lies over its marker, so everything that finds a line
by its button still finds it. `PartLines.svelte` and `FileReader.svelte` each
write their rules for it twice, once for the choice and
once for a narrow window left automatic, since CSS cannot join a media query and an
attribute in one selector. A hint that names a line's place says its number in a
`with-numbers` span and the place beside it in a `without-numbers` one, of which
`src/app.css` draws the one that fits by the same rule, so the words are right from
the page's first drawing.

`scripts/design-scale.test.ts` fails, naming the file and line, on a literal size,
weight, corner, space or colour outside the tokens; the few allowed, such as a
hairline, are listed at its top with why. It also checks that text keeps a contrast
of 4.5 to 1 in both themes on the grounds it lists.

## Checking the experience

The first principle is checked, not assumed.

- **Journey tests read the page as a person does.** They find controls by their
  visible label and role, not by hidden test ids. A button with an unclear or
  missing label fails the test.
- **The first-run journey (J0) has a budget.** From a machine with only Node and
  git, to reading a diff: one command. From there to a finished review on the
  clipboard, using only what the page shows.
- **Accessibility is checked by how a journey works**: every journey is completed
  with the keyboard only, finds each control by its role and visible name, and
  checks where the focus is. Journeys do not run an automated accessibility scan;
  do not add one. Contrast and the like are considered when a screen is designed
  and when its screenshots are looked at.
- **Take the short keyboard route.** For a distant file, try its link in
  Sections and check which file gets focus. For a control just behind the
  current one, use `journey.tabBackTo`. Keep the longer route when testing
  tab order or when the scroll position along the way matters.
- **Keep fixtures small.** Cross the relevant boundary with the fewest rows or
  files needed. Keep load tests out of the suite and control concurrent actions
  with explicit events or a test clock.
- **Each build step ends with a cold walkthrough.** Someone who has not used that
  step's features tries its journeys without help. Whatever they stumble on is
  fixed or cut before the next step starts.
- **Every journey step has a committed screenshot.** Every step saves a light
  image. J0 (first run) also saves every step in dark mode, as does any step
  used in the README or on the website. The helper reads the README's light
  image paths and the website's crop list to choose those steps. Fonts and
  character coverage are checked in both themes on every step.
  A first capture with the same dimensions and RGBA pixels as the committed
  PNG is enough, even if the compression differs. For changes, missing
  baselines, updates and repeat runs, two consecutive frames must agree
  before comparison or regeneration. Comparison runs name each PNG that
  needed another capture and report the extra shots and time across workers.
  That time includes waiting for readiness again and comparing the extra
  frames. It can overlap across workers. Website JPEGs reuse the PNG capture.
  `pnpm verify` fails when a step no longer matches its image; a commit
  that changes the interface regenerates the images it affects.
- **Website screenshots come from the same frames.** Selected steps in
  `scripts/site-screenshots.ts` also crop and encode JPEGs in both themes.
  `pnpm verify` checks their bytes, and `pnpm journeys:update` rewrites them
  alongside the PNGs.
- **Journeys are deterministic.** The same commit produces the same screenshots
  on every run and every machine of the reference platform. What could vary is
  fixed before comparison. Fonts are bundled with the app,
  the viewport, locale, timezone and colour scheme are set, animations are off,
  and time, ids and fixture dates are supplied by the test. Capture waits for
  visible sync activity to finish and hides the temporary “Sync successful”
  message while taking the screenshot. Browser tests cover that message
  with a controlled clock. No pixels are excluded from comparison.

On an Apple silicon Mac with Rosetta, install [Apple Container](https://github.com/apple/container)
and start it with `container system start`. On macOS, `pnpm verify` runs Vitest,
the browser specs and journey helper tests on the Mac. Only the
screenshot journeys run in Linux, through `pnpm journeys:screenshots`. That command
copies the checkout's tracked and unignored files into a disposable x86-64
Ubuntu 26.04 container using Rosetta. The first run downloads the image, and
each run installs the locked dependencies and Chromium inside Linux. The host
checkout's images are read for comparison. The command prints the folder under
`.verify/` that holds the browser's failure artefacts. On Linux the same command
runs the journeys directly.

## Tooling

The project is created and extended with the Svelte CLI (`sv`), so its setup stays
the one the Svelte team maintains.

| Add-on | For |
|---|---|
| `sveltekit-adapter` | The Node adapter, which the daemon runs on |
| `eslint` | Linting |
| `prettier` | Formatting |
| `vitest` | Core and integration tests |
| `playwright` | Journey tests |

```
pnpm dlx sv add prettier eslint vitest playwright sveltekit-adapter
```

**Linting** uses the official ESLint add-on
(<https://svelte.dev/docs/cli/eslint>). It installs ESLint with
`eslint-plugin-svelte`, writes `eslint.config.js`, updates
`.vscode/extensions.json`, and configures itself for TypeScript and Prettier.

**Formatting** uses the official Prettier add-on. Prettier owns layout and ESLint
owns correctness, so the two never argue about the same line.

On top of what the add-on generates, the lint config enforces the rules under
[Strong typing](#strong-typing) that the compiler alone does not:

- no `any` and no non-null `!`
- type assertions (`as`) only in the files that define tiny types
- exhaustive `switch` over union types
- type-aware rules switched on, so unhandled promises and unsafe values are caught

Formatting, linting, `svelte-check` and the tests all run in CI, and any of them
failing fails the build.
