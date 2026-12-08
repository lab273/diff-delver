# diff delver: developer guidance

This applies to everyone who works on diff-delver, human or agent. `CLAUDE.md` and
`AGENTS.md`, at the top of the repository, are symlinks to this file, so there is one
copy.

There are three documents, and nothing is said in two of them:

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
- git 2.45 or newer, and jj for the jj source and its tests. diff delver checks the
  git version when it first runs git and says plainly if it is too old.
- beads (`bd`), the issue tracker, 1.3.4 or newer. It is needed only to track work, not to build or test.

Running diff delver, rather than working on it, needs only Linux, Node 26 and git (see
[Use it](../README.md#use-it)): a release is a tarball of the build with no dependencies.

`.nvmrc` pins the Node line and `package.json` pins pnpm (`packageManager`). After
cloning: `pnpm install`, then `pnpm exec playwright install chromium` once. `pnpm
install` also builds the app and the command (the `prepare` script), as `npx
github:` does when it fetches diff delver.

## Commands

| Command | What it does |
|---|---|
| `pnpm verify` | Everything a commit must pass, failing fast: Prettier check, ESLint, `svelte-check`, a production build, the Vitest suite (whose daemon and command tests use the build), the Playwright journeys with their committed screenshots, and the viewer's speed on a large diff (`tests/speed/`). Prints the time per step, the slowest tests, and a warning for each test over the time guidance under [Testing](#testing) and for a run over two minutes (`VERIFY_WARN_AFTER_SECONDS` changes that), and the notices tests record (`tests/support/test-notices.ts`), such as an agent trial recorded with an older skill, and the commits not yet on `origin/main` whose author or committer is not on the allow-list (see [Committing as the agent](#committing-as-the-agent)); neither time, a notice nor a commit's identity fails it. |
| `pnpm dev` | The app with live reload, on the data folder in `DIFF_DELVER_DATA_DIRECTORY` or this machine's default, without the daemon's checks: for working on the pages. |
| `pnpm build` | A production build into `build/`: the app (`vite build`, the Node adapter's `build/handler.js`), then the command (`vite.cli.config.ts`, `build/cli/diff-delver.js`), with the daemon's highlighting worker as a second entry beside it (`build/cli/highlight-worker.js`, which alone holds Shiki and its grammars) and what the two share in `build/cli/shared-<hash>.js`. `node bin/diff-delver.js` runs it. The integration tests that run the command make it themselves when it is older than its sources. Its version is the package version marked `-dev` and a hash of the code; with `DIFF_DELVER_RELEASE_VERSION` set, as the release workflow sets it, the release's version instead. It also records the commit it was built from, when that was made and whether what the hash is made of had changes not committed (`+ changes`; an edited document or a stray file outside it is none, and an ignored file inside it, which the hash reads, is one), from git without its optional locks, or nothing where git or the repository is not there (`buildIdentity` in `src/lib/server/version.ts`); a build that is no release, made in a linked git worktree or jj workspace (`scripts/worktree-folder.ts`, which says in the build's log when it cannot tell), also records the worktree's folder name, the instance it defaults to (`buildDefaultInstance`, see [Running diff delver while developing it](#running-diff-delver-while-developing-it)). `--version` names its short commit after the version (`core/cli/version-line.ts`, which every reader of that line uses), as does the daemon's "started" line in its log. The hash (`scripts/code-hash.ts`) is also the app's SvelteKit version, which SvelteKit would otherwise take from the time of the build, so two builds of the same commit are the same byte for byte, and a release build the same in any folder; nothing else of the build depends on when or where it was made. The bundled fonts are WOFF2 alone: `vite.config.ts` takes the WOFF that Fontsource's styles offer after each WOFF2 out of them, since every browser takes the first, and keeps each a file of its own, never inlined in a style, so packing finds every one. Each of its output folders, `build/client`, `build/server` and `build/cli`, lists the npm packages whose code went into it, by their folders and the files of each, in `.vite/bundled-packages.json` (`scripts/bundled-packages.ts`, a plugin of both builds, with the adapter wrapped to copy the pages' list, which SvelteKit leaves out, into the build), for packing to carry their licences. |
| `pnpm test` | Every Vitest test, core and integration. |
| `pnpm test:core` / `pnpm test:integration` | One Vitest layer. `pnpm test:watch` reruns on change. |
| `pnpm test:journeys` | A production build, then the Playwright journeys against it, with the journey helper's own tests and the viewer's speed on a large diff. |
| `pnpm journeys:update` | After an intended change to the interface: runs every journey and rewrites the screenshots whose pixels changed, adds new ones and removes ones no step makes any more, then lists them. Look at them and commit them with the change. Linux only. |
| `pnpm journeys:repeat [runs]` | Checks that the journeys are deterministic: runs every journey many times at once (20 by default) and reports whether every screenshot came out identical, in pixels and in bytes, and equal to the committed one. Not part of `pnpm verify`. |
| `pnpm lint` | ESLint, with warnings counted as failures. |
| `pnpm check` | `svelte-check`: types in TypeScript and Svelte files. |
| `pnpm format` | Rewrites files with Prettier. `pnpm format:check` only checks. |
| `pnpm bd <arguments>` | beads' `bd`, with the agent identity set. `pnpm bd push` flags likely personal data before publishing. See [Tracking work](#tracking-work). |
| `pnpm push:check [<revision>...]` | Before a push: the commits not yet pushed, or of the revisions given, whose author or committer is not on the allow-list. Exits 1 when there are any, 2 when it cannot check. See [Committing as the agent](#committing-as-the-agent). |
| `pnpm release:package [--version <release>] [--out <folder>]` | Packs the build already in `build/` into `release/diff-delver.tgz`, with its checksum and release notes: bin, the build without what it does not run (`leftOutOfPackage`: source maps, the server build's copy of the pages' assets in `build/server/_app`, which SvelteKit writes for styles it would inline, and the `.vite` folders, Vite's manifests and the lists of bundled packages), the licence, the README, the licence of each font the build bundles in `licences/` (`fontLicences`: `Inter-OFL-1.1.txt` and the like, named by the font's family and the licence its package declares, and copied with its copyright from the `@fontsource` package each font file of the build came from, so an upgraded font brings its new licence, and a font no such package holds stops the packing), and beside them `THIRD-PARTY-NOTICES.txt` (`scripts/third-party-notices.ts`): every npm package the build lists as bundled, once, sorted, with its version, the licence its package.json declares and the text of each licence, copying or notice file it carries, and for Shiki's grammars each one that went in, embedded ones too, with its source, its licence and that licence's text, from the `tm-grammars` package Shiki's grammars were made from, a devDependency pinned to the version `@shikijs/langs` names, which packing checks, and for the few it lists no licence for what their projects say, written in the script (`LICENCES_FOUND_BY_HAND`), a package with no declared licence or no licence file, or a grammar with no licence, stopping the packing; and a package.json with no scripts or dependencies, still private. The same build packs into the same bytes: `npm pack` gives every entry the same time, owner 0 and a fixed mode, in a fixed order, and gzip's header no time. With `--version`, refuses a build that reports another. Never builds and never publishes. See [Releasing](#releasing). |
| `pnpm release:check [<tarball>] [--version <release>]` | Proves a packed package works: installs it with `npx` from a local address that redirects as GitHub's does, in a fresh folder with only Node, npm, git and a shell, no registry and nothing of the machine's, asks its version, opens a diff with `--no-open` and asks its page, asks `diff-delver mcp` for its tools over standard input, and stops it, its data folder saying it asked GitHub for the newest release a moment before, so it never does there. Says how long the first run took and what it downloaded. |
| `pnpm fixtures:capture` | Rebuilds the diff fixture repositories with real git and records git's output as the core parser's fixtures. Run it after changing a fixture or the diff command. |
| `pnpm mcp:surface` | Writes what an agent sees of the MCP server, its name, title, capabilities and instructions and every tool's name, description and input schema, into `src/lib/server/mcp/fixtures/agent-surface.json`, after an intended change to them. A test fails until it is written again; read the change and commit it with the change, as with a screenshot. |
| `pnpm trials:run [--agent claude\|codex\|scripted] [--fixture shop\|ledger] [--without-skill]` | One agent trial: a real coding agent, headless, sorts a fixture's diff through our MCP server, written to `tests/agent-trials/recordings/`. Run by hand only; `claude` and `codex` spend the project owner's subscription. See [Agent trials](#agent-trials). |
| `pnpm fixtures:old-database` | Rebuilds the data folder an earlier diff delver wrote (`src/lib/server/reports/fixtures/before-file-units/`), by running that version's code from git history, so it needs a clone with history. Run it only to change what the fixture holds. |

## Layout

| Path | Holds |
|---|---|
| `src/lib/core/` | Pure domain code: tiny types, the line model, coverage, export rendering. No Node built-ins (with or without `node:`), SvelteKit, Svelte, browser or server imports, and no clock, randomness, timers or environment: no `process`, `new Date()`, `Date.now`, `Temporal.Now`, `performance`, `crypto`, `Math.random`, `globalThis`, `import.meta` or `Intl`, and no method whose result depends on the locale or timezone (`toLocaleString`, `localeCompare`, local-time `Date` getters, a `Date` turned into text); lint enforces this. Tests sit next to the code as `*.test.ts` and form the `core` Vitest project. |
| `src/lib/server/` | Daemon-side code: sources, the snapshot store, the database, the daemon, the command, MCP. |
| `src/routes/` | The pages and, under `api/`, the HTTP API. The pages are home, the list of Delves; `start`, the start page, which shows the start page's choice (a short list of sources) or why there is nothing to review; `choose`, the choose page, a repository's branches, commits and open pull requests; `diffs/[id]`, a Delve, with its `history` and its finished `reviews/[review]`; and `storage`. Each page's header and each route handler's comment says what it does. Pages load through the typed client (`#lib/ui/client.ts`) and say every error in place, in plain words; `+layout.svelte` draws what every page has, and `src/hooks.server.ts` hands each request its daemon (`locals.daemon`). |
| `src/lib/api/` | The HTTP API's one Zod schema per request and response (`schemas.ts`), shared by the routes, the pages, the command and tests, and the one typed client (`client.ts`), whose calls return a `Result` with an `ApiError` that has a message for the reviewer. Tiny types are parsed here, at the edge. |
| `src/lib/server/api/` | The routes' half of the API: the report service's results as the API's values and its errors as HTTP answers with their messages (`present.ts`), reading a request's body and id (`request.ts`), the repositories of the diffs listed, with whether each one's folder is still there, a folder that has not answered within `FOLDER_CHECK_MS` counted as there, a check still under way shared by the next list, which does not wait again once one list has waited the whole time (`repositories.ts`), a stored comment as the API gives it (`comments.ts`), how to have an agent sort a Delve, with whether its repository's folder is still there (`agent-sorting.ts`), whether a request's browser may write the person's drafts, with what a browser that may not is told (`review-session.ts`), and a finished review as the API gives it (`reviews.ts`). |
| `src/lib/server/daemon/` | The daemon (DESIGN 3, 9), imported by file. `daemon.ts` starts one for a data folder: the report service, a server on 127.0.0.1 with the request gate in front of the app (`http-server.ts`), on the port it is given when it can have it (`preferredPort`: the command gives `STABLE_PORT`, 12321, for the default instance, and a named instance a port of its own from its name, between 12322 and 12999 (`namedInstancePort`), by the rule in `core/daemon/stable-port.ts`; tests give one they found free, never 12321) and otherwise on a free one, which it says once, with why, in its log and through the command (`portNotice`); a port in use is tried again for `PREFERRED_PORT_TRIES_FOR_MS` first, though a daemon it replaces closes its server before it lets its lockfile go, so its port is free by then; the lock (`lockfile.ts`: `daemon.lock` with port, process, token and version, made whole or not at all, replaced when stale, and checked every few seconds: a daemon whose lockfile is gone or another's stops, since nothing could reach it), the removal of snapshots left behind, the counting of binary files an earlier diff delver did not count (`countBinaryFiles`), once it is serving, and, from the same repeating check as the lock and by its clock, tidying the stores every `TIDY_STORES_EVERY_MS`, and, once its catch-ups at the start are done, measuring what each Delve takes on disk in the stores that changed (`measureDiskUsage`, which journeys turn off, since git's sizes and when they come are not the same on every machine); it takes its `Clock` and `IdSource` as arguments, which only tests and journeys fix. What it has to say, its own lines, the report service's, the app's unexpected errors, its start with its version and its stop with why (`core/daemon/stop-reason.ts`: `diff-delver stop`, another copy replacing it, which says its version in the stop request, a signal, or its lockfile gone) and, started in the background, why it could not start, goes through its log (`daemon-log.ts`), standard error, which is `daemon.log` when the command started it, each line beginning with when it was written, in UTC to the second, by its clock (`core/daemon/log-line.ts`); what the command prints to the person has no time. Its starter also tells it what it knows of the machine (`MachineFacts`: the file the command was run by, the machine's default data folder and the person's home folder), from which it works out how an agent is given this very daemon (`agentSetupOf`); the command gives all three (`serve` in `main.ts`), and a daemon told nothing names its data folder and gives the release's command. It remembers, in memory only, the agents heard from on `/mcp` (`core/daemon/agent-activity.ts`). `context.ts` is where the app's routes find their daemon: each listener hands the app every request with the context it serves it with (`appWithContext`), with where the request came in (`reach`, the machine or the tailnet), and `hooks.server.ts` reads it back from the request, never by port. `tailnet-listener.ts` is the second listener for the person's tailnet (DESIGN 9.2), which a daemon serves when given `DaemonOptions.tailnet` or asked with `serveOnTailnet`, and stops with `stopServingOnTailnet` or with itself: on 127.0.0.1 at a free port, for `tailscale serve` to pass requests to, the same app behind the tailnet's rules (`core/daemon/tailnet-gate.ts`), which read the path as the app's router does, and never `/mcp`, with `hooks.server.ts` refusing the machine's own routes (`MACHINE_ONLY_ROUTES`) there again by the route the router decided on; first it checks that the connection was made by the account `tailscaled` runs as (`TailnetOptions.account`, which its starter finds; tests give their own), reading `/proc/net/tcp` and `tcp6`, and refuses it when they cannot say; it takes `Authorization` and `Cookie` out of each request it serves, and hands the app each request with the daemon's context changed by `tailnetContextOf`, whose `isReviewBrowser` is always yes, so every route that checks review access through `canReview` grants it there, while no request is the command, no entry code is given out and no window opened; a request on a connection opened before it began closing is refused as the tailnet's (`not-serving`), never passed to the app without a context; its log says when it starts and stops, and each kind of refusal at most every ten minutes; and it compresses the app's answers for a device that takes brotli or gzip (`compression.ts`, by the rule in `core/daemon/compression.ts`: brotli at quality 4, else gzip at level 4, text, JSON, JavaScript, XML and SVG of 1 KiB or more, never an image already compressed, a body already encoded, a range, a HEAD request, a 204 or a 304, with `Vary: Accept-Encoding`, no `Content-Length` and a weak `ETag`), compressing a body as it is written and flushing what the compressor holds on the next turn of the event loop, so a page sent in pieces is never held back. The machine's own listener compresses nothing: there nothing crosses a network, and compressing showed as slower ticks of a group and regrouping on a large diff (`tests/speed/`). `launcher.ts` is how the command finds the daemon of its data folder, starts one (`diff-delver serve`, logging to `daemon.log`, its ready signal carrying what it said of its port): an instance's as a systemd user service of its own, `diff-delver` or `diff-delver-<name>`, where the session has a user manager (DESIGN 3.3; `user-service.ts` runs `systemd-run --user` and `systemctl`, and `daemonStartFor` is the one place that decides, by the pure rule and command line in `core/daemon/user-service.ts`: only for an instance, on Linux, with the manager's private socket and `systemd-run` on `PATH`, and never while `DIFF_DELVER_NO_SERVICE` is set), given the command's variables by name only and writing its ready signal whole into a file the command names, the command also asking systemd whether it still runs, a replacement first waiting for the old service's name to be free, and a start systemd refuses made in the background instead; otherwise, and for a data folder given by itself, in the background, detached, its ready signal over IPC or replaces one of an older release or another build, saying whether the new one is at the old one's port, so its pages offer to reload, and uses one of a newer release as it is, as it does any running daemon when the data folder's database has a migration this copy does not know (`newestMigrationIn`, which opens the database read-only), since its own daemon would refuse it, and never replaces a daemon the same call has just started, nor, once it has started or replaced three, takes one of another version still running for its own, as when another copy keeps starting one (`KeptReplaced`); there is no `--port`; `probe.ts` tells a live daemon from a stale lockfile. `browser-access.ts` keeps what lets a browser write the person's drafts in the data folder (`browser-access.json`, made by the first daemon and replaced unless it is a plain file of ours, the person's own, that nobody else may read), so a browser keeps review access when the daemon restarts; every other token and every entry code is one daemon's. A daemon reads it once, when it starts: to take review access from every browser, stop the daemon, delete the file and start diff delver again. `http-server.ts` hands `/mcp` to the MCP server (`#lib/server/mcp/`) instead of the app. `app-handler.ts` loads the app from the build (`#build/handler.js`, typed by `src/build-handler.d.ts`), which holds no compressed copies of the app's files (the Node adapter's `precompress` is off): the tailnet listener compresses what it serves (`compression.ts`), on the machine nothing crosses a network, and the copies would make the release larger. `development.ts` is `pnpm dev`'s. |
| `src/lib/server/tailscale/` | Serving on the person's tailnet through Tailscale (DESIGN 9.2). `tailnet-control.ts` is the daemon's side (`DaemonOptions.tailscale`, `DaemonContext.tailnet`): turning it on for the command, after asking Tailscale what it needs, saying it is starting meanwhile when it was off, and remembering it only once it serves; off at once; serving at every start while it is on, without holding the start up; and, while it is on and cannot serve, saying why in the log, once for each reason, and trying again once `TAILNET_RETRY_EVERY_MS` has passed by the daemon's clock, from its repeating check, reading the machine's name again; while it serves, reading Tailscale's status as often, to serve again at a new name, or stop serving there, saying why, when Tailscale has stopped or signed out. Only the daemon of the machine's default data folder (`MachineFacts.defaultDataDirectory`) serves there, and only on Linux. To serve, it opens the daemon's tailnet listener and runs `tailscale serve --https=12321 http://127.0.0.1:<its port>` as its child, in the foreground, never `--bg` or Funnel; a daemon that stops stops its `serve` and waits for it before it closes the listener and lets its lockfile go. `tailnet-file.ts` is what the data folder remembers, `tailscale.json`, written whole: whether it is on, and the process id and listener port of a `serve` that may be running, the daemon's own, recorded the moment it is started and forgotten if its start fails, once it has ended, or one not yet seen gone; a file of its own, not the database's settings, which pages, a page on the tailnet among them, write. `leftover-serve.ts` ends a recorded `serve` (`endServe`): the process while its arguments, read again before it is killed, say it is still that `serve`, SIGTERM then SIGKILL, only ESRCH counting as gone; then what Tailscale serves read until the listener is no longer among it, for up to `LISTED_AFTER_END_MS`, since tailscaled lists a foreground `serve` a moment after it ends, and Tailscale asked to stop serving the port if it still lists it and nothing else serves there. The record is forgotten only once Tailscale no longer serves its listener, or once its process has ended, or was no longer that `serve`, and Tailscale cannot be asked because it is not installed or tailscaled is not running, since a foreground `serve`'s setting ends with its process and with tailscaled, and it is ended at every start before anything is checked, when it is turned off and when the daemon stops, as is the daemon's own `serve` once it has ended. Turning it off takes effect at once, cutting short a start under way (its questions to Tailscale and a `serve` still starting are killed); stopping does too, and gives Tailscale at most `STOP_WITHIN_MS`, so a daemon stops within the time the command that replaces it allows even when tailscaled hangs. `tailnet-off.ts` is `diff-delver tailscale off` with no daemon running: the command writes `tailscale.json` itself and ends a `serve` left behind, since a daemon started to turn it off would serve first. It counts no daemon as running only when there is no lockfile or its process does not exist (`daemonToTurnOff`); one whose process exists and does not answer is asked again for as long as the command gives a daemon to start (`START_WITHIN_MS`), then said not to answer, never taken for gone; `tailnet-off.test.ts` tests it. A daemon, in turn, reads `tailscale.json` again before it tries to serve and before it writes whether it is on, except when it is turned on, and takes an off it finds there as the command's: it turns off and ends its `serve`, so a daemon that started meanwhile, or one the command did not reach, never undoes it. `tailscale-command.ts` runs `tailscale`, `tailscale` on `PATH` unless the daemon is given another (`TailscaleOptions.command`), reads its JSON with Zod for `core/tailscale/` and starts `serve`, which counts as started only once `serve status` lists its listener at port 12321, asked from the moment it is started, since it may instead say that Serve is not enabled on the tailnet, with a link, and wait; that is looked for on both its streams and said with the link, and the `serve` killed, and one that never serves fails with what it said on either. On Linux `serve` runs through util-linux's `setpriv --pdeathsig KILL` when there is one that takes the option, as `setpriv --pdeathsig KILL -- true` shows once (`findSetpriv`; util-linux before 2.33 and BusyBox refuse it, and then `serve` runs as it is) (`serveCommandLine`), so it dies with a daemon killed outright instead of passing the tailnet's requests to a port another program may take, and a daemon that exits otherwise kills every `serve` it started; `tailscale-command.test.ts` checks both from a process of its own (`tests/support/serve-parent.ts`), and a stand-in `setpriv` too old to take the option. `processes.ts` reads `/proc`: the account `tailscaled` runs as, the owner of every process of that name, and a process's arguments.
| `src/lib/core/releases/`, `src/lib/server/releases/` | Whether a newer release is out (DESIGN 2, "Upgrades"). Pure, in `core/releases/newer-release.ts`: when a release asks again (`releaseCheckDue`, a day by the daemon's clock since it last asked, answered or not), which release is newer than the one running, never for a build that is no release, and the words the pages, the command and the log say. `server/releases/release-check.ts` is the daemon's asking (`DaemonOptions.releases`, `DaemonContext.releases`): GitHub's REST answer for the latest release, `GET /repos/lab273/diff-delver/releases/latest`, anonymous (no token or cookie, a User-Agent of `diff-delver`), within `RELEASE_CHECK_SECONDS`, from the daemon's repeating check without waiting for it, only from a release and while the setting `checkReleases` is on; a failure is one line of the log; when it last asked and the newest release named are kept in `release-check.json` in the data folder, written whole. The command gives GitHub's address (`machineReleaseCheck`); a daemon given none never asks, and tests give `tests/support/release-stand-in.ts`'s. The command says the line after what it opened (`newerReleaseLine` in `server/cli/outcome.ts`), from `api/release`, never asking GitHub itself. `release-check.test.ts` tests it against the stand-in. The pages read it with the layout's server load (`app:release`, which turning the setting on or off reads again) into `src/lib/ui/release-notice.svelte.ts`, handed down as context: while asking is on and a newer release is known, `Build.svelte` says "diff delver 0.3.0 is out" beside the build, kept in the header at a phone's width, and a Delve's More menu says it at every width, each opening `NewerRelease.svelte`, drawn once by the layout, with the release, a link to it on GitHub, `UPGRADE_COMMAND` to copy and the switch that stops the asking; with asking off, the list of Delves offers to turn it on again. `tests/support/newer-release.spec.ts` checks them, with `makeJourneyWorld`'s `release` option, which makes the daemon a release and its newest release a stand-in's. |
| `src/lib/server/cli/` | The `diff-delver` command: `main.ts` (what each command does and prints; `--tailscale`, given to `diff-delver` alone or to `open` or `choose`, asks the daemon to serve on the tailnet too through `api/daemon/tailnet` and prints what became of it before carrying on, and `diff-delver tailscale` and `tailscale off` ask where it stands or turn it off, `off` without starting a daemon when none runs, and through the daemon that answers, whatever its version, never replacing it, since its replacement would read that it is on and might serve first (one from before serving on the tailnet, which has no such route, never serves there, and is turned off alone beside), each saying first, on anything but Linux, that it is not offered there yet; `tailscale.test.ts` runs them from the build with the stand-in `tailscale` first on `PATH`, against a daemon in the test's process that plays the default data folder's), `outcome.ts` (what opening something, or `diff-delver choose`, prints and which page it opens, if any: none for a pull request that cannot be opened or has nothing to review, since no page would say why; and what `--tailscale` says before it, `tailnetOnOutcome`; shared with the journeys), `open-browser.ts`, `mcp-shim.ts` (`diff-delver mcp`: finds or starts the daemon as the command does and passes stdio MCP to its `/mcp` with the token, the folder it was started in and whether to open the browser in headers; finds the daemon again and sends a message again when its daemon stopped or was replaced, so the agent never sees it, comparing it then with the command on disk (`versionOnDisk`), which may have been rebuilt since the shim started; standard output is only the protocol; the agent cancelling a call, a message of its own to a stateless server, also drops that call's connection, so the daemon stops what it was doing for it, such as a wait), `setup.ts` (`diff-delver setup`: finds Claude Code by its `claude` command and Codex by its `codex` command or its folder, `CODEX_HOME` or `~/.codex`, and gives each this copy's MCP server and the skill, the build's own copy of `plugins/claude-code/skills/diff-delver/SKILL.md`, bundled with `?raw`; Claude Code's server through its own `claude mcp add --scope user`, read from its settings only to compare, and Codex's in its `config.toml`; `--undo` takes out only what this copy would put in; its tests run the build with a home folder and a `PATH` of stand-ins of their own, never the machine's agents), `upgrade.ts` (`diff-delver upgrade`: when this copy is the one npx keeps, removes that one folder, `<cache>/_npx/<hash>`, only when it is plainly npx's copy of diff delver from the release's address, found from the command's file with its links resolved, first stopping the selected instance's daemon as `diff-delver stop` does when its process runs from that folder, and runs `npx --yes <release address> --version` to download the newest release; any other copy is left as it is, with what to do instead; which kind of copy is running and the words are `core/cli/upgrade.ts`, with `RUN_COMMAND` and `UPGRADE_COMMAND`, which `src/lib/ui/run-command.ts` gives the pages; `upgrade.test.ts` runs it from the build in a copy laid out as npx's, in an npm cache of its own, with a stand-in `npx` first on `PATH`, and a data folder of its own whose daemon a test starts from that copy), and `run.ts`, the build's entry. `bin/diff-delver.js`, plain JavaScript, checks the Node version and runs the build. |
| `src/lib/core/instance.ts`, `instance-name.tiny.ts`, `core/daemon/user-service.ts`, `service-unit.tiny.ts` | Instances (DESIGN 3.3), pure: an instance's name and data folder (`instances/<name>` in the default one), the service it runs as, which instance or data folder a command uses (`selectInstance`: the command line, then `DIFF_DELVER_INSTANCE` or `DIFF_DELVER_DATA_DIRECTORY`, then the build's own default, then the default instance; `--instance` beside `--data-directory` refused) the instance whose own folder a data folder given by itself is (`instanceAtFolder`: the default folder, by any path or link to it, is the default instance; the command resolves the links of as much of each path as exists, `realPathSoFar` in `src/lib/server/real-folder.ts`, so an instance's folder not made yet counts too) and the instance a worktree's build defaults to (`instanceNameOfFolder`, never the default one); a named instance's port is in `stable-port.ts`. `user-service.ts` is whether a daemon is started as a systemd user service (`startWayFor`), which of the command's variables it is given, by name, and the `XDG_DATA_HOME` it is always given, the `systemd-run` command line, run as given (`--expand-environment=no` on systemd 254 and later, `$` written `$$` before), the description that marks a service as one the command started, with the data folder it serves (`serviceDescription`), and whose a unit of that name is, by it: ours, ours for another data folder, as from a shell with another `XDG_DATA_HOME`, or not ours (`serviceOwner`), and the scope a service's daemon opens the browser in (`scopeCommandLine`; `browserOpener` in `server/cli/open-browser.ts` asks once per daemon whether one can be made, by running `true` in one, and runs the opener in one or as it is, never both); `NO_SERVICE_VARIABLE` is the tests' guard. The server's half, `server/daemon/user-service.ts`, starts the service, waiting while a unit of its name that is ours is there and using a daemon that answers meanwhile, and never waiting on, stopping or advising to stop a unit that is not ours or serves another data folder, but starting in the background beside it and saying why; `ready-files.ts` is the files a service's daemon says how starting went in, which a daemon removes once they are older than a start may take. `tests/support/systemd-stand-in.ts` plays `systemd-run` and `systemctl` for its tests. `core/instance-list.ts` is `diff-delver instances` and `instances remove`, pure: the folder of the copy a command was run by, from its file (`copyFolderOf`), which instances count as gone, recorded and that folder no longer there, never one with no record (`copyIsGone`), and what both print; `server/cli/instances.ts` reads the instances without starting a daemon (the lockfile and `probeLock`, and the blocks of their files) and removes one, stopping its daemon through `stopDaemon` first, never one whose process is there but does not answer, and refusing an entry, or a folder of instances, that is a link; `server/daemon/copy-record.ts` is `copy.json`, which a named instance's daemon writes whole when it starts, for a build that is no release; `server/cli/instances.test.ts` runs both from the build. |
| `src/lib/core/daemon/request-gate.ts`, `entry-codes.ts`, `review-windows.ts`, `stable-port.ts`, `tailnet-gate.ts`, `connection-table.ts`, `ip-address.tiny.ts`, `tailnet-name.tiny.ts`, `tailnet-address.tiny.ts`, `process-start.ts`, `core/cli/command-line.ts` | Pure: which requests the tailnet listener serves (`tailnet-gate.ts`, DESIGN 9.2: `Host` and `X-Forwarded-Host` exactly the tailnet name at 12321, the last `X-Forwarded-For` in Tailscale's ranges, not its 4via6 one, and not one of the machine's own, `Origin` exactly the tailnet address on every change, and never `/mcp`, `/api/entry`, `/api/review-window`, `/api/daemon/stop` or `/api/daemon/tailnet`, however spelled, with dot segments, backslashes and escapes resolved as the app's router resolves them), what each refusal says, and how often the log says it; which account made a connection, from the rows of `/proc/net/tcp` and `tcp6` in the machine's byte order (`connection-table.ts`); an IP address in one form, IPv4 written as IPv6 as IPv4 (`ip-address.tiny.ts`); the machine's tailnet name (`tailnet-name.tiny.ts`) and diff delver's address there, `https://<name>:12321` (`tailnet-address.tiny.ts`); an account by its user id (`core/account-id.tiny.ts`); and when a process started, from `/proc`, so a lockfile's process id given since to another program is told from a slow daemon (`process-start.ts`). Which port a daemon tries first, `STABLE_PORT` for the machine's default data folder and any free one for another, and what it says when it could not have it; which requests the daemon serves (`Host`, `Origin` for changes, a single-use entry code from the address, the token in a cookie or `Authorization`, and for `/mcp` only in `Authorization`) and what a refusal says; the entry codes a daemon has given out, each good once, at most `MOST_ENTRY_CODES_KEPT` unused kept, and each for one grant, to read and tick (`view`) or also to write the person's drafts (`review`), so the token is never on a command line; how often a window that may write drafts is asked of the system, at most one every few seconds by the daemon's clock, whoever asks; reading the command line, its errors and its help, with `TAILSCALE_COMMAND`, `diff-delver tailscale`, which the tailnet's refusals name and a test holds to the parser. |
| `src/lib/core/tailscale/` | Serving on the tailnet through Tailscale (DESIGN 9.2), pure: what `tailscale status --json` says, read at the edge, made into the machine's tailnet name and own addresses or why it cannot be served there, signed out, not running or without HTTPS certificates (`factsOfStatus`); who serves port 12321, from what `tailscale serve status --json` says of the background and each foreground `serve`: nobody, a listener of ours that a daemon of this data folder recorded, or another (`whoServes`); the arguments of a foreground `serve` and of `serve --https=12321 off`, never `--bg` or Funnel, and whether a process's arguments are a `serve` of ours (`isServeOf`); a refused `serve` read, "access denied" being a want of operator rights (`serveProblemOf`), and Serve not enabled on the tailnet, with Tailscale's link (`serveNotEnabledIn`); whether a listener is still served (`servesListener`); the account `tailscaled` runs as, the one owner of every process of that name (`tailscaledAccountOf`); where it is offered, Linux so far; each problem with the one thing to do (`describeTailscaleProblem`, `tailscale.ts`); the tailnet's state as the daemon gives it, what became of turning it on or off, and the command's, the log's and the pages' words for them (`tailnet-state.ts`); and the address of the page being read as it is on the tailnet, with its path and query and never an entry code (`page-on-tailnet.ts`). The `tailscale` command run (`tailscale-command.tiny.ts`) and what Tailscale said, in its own words, on one line (`tailscale-words.tiny.ts`), are labels. |
| `src/lib/core/agent-setup/`, `core/daemon/agent-activity.ts` | Having an agent sort a Delve, pure. `agent-server.ts`: which copy of diff delver a daemon is (a release, or a build that is no release, run by the file that started it with the Node the daemon runs on) and the command that gives an agent that copy on that data folder, as Claude Code's `claude mcp add`, as Codex's `config.toml` entry and as the plain command for any other agent; `--data-directory` is in it only when the folder is not the machine's default. `shell-words.ts`: words quoted for a POSIX shell, so any folder pastes as itself, and a path under the home folder written from `~`. `sort-request.ts`: the sentence a person pastes to their agent, which names the report by id, says not to create another and where to begin, and the `cd` to the Delve's repository. `text-to-copy.tiny.ts`: the label for text written to be pasted elsewhere. `codex-config.ts`: our table in Codex's `config.toml` found, compared, replaced or removed with every other byte kept, by a scan that follows strings and brackets, and an entry in any other form left alone. `skill-file.ts`: the skill as setup writes it, with the mark that says setup put it there, so a `SKILL.md` without it is never overwritten or removed. `setup-words.ts`: what setup and its undo did, for each agent, in words. `agent-activity.ts`: what a daemon remembers of agents, bounded and by its clock (when a server started in each folder last sent a message, with that folder's links resolved by the daemon, `src/lib/server/real-folder.ts`, so a link to a repository counts as the repository; when a tool call that was answered last named each report), and the words for it, which say when something happened and never that an agent is connected now, since `/mcp` keeps no session; and which Delves an agent listens to (`agentListening`, held by the report service): one whose `wait_for_requests` call is open or ended less than `LISTENING_LINGERS_MS` ago, the one thing a page calls "Agent connected". |
| `src/lib/ui/` | What the pages share: the typed client for pages (`client.ts`), the header, notices, dialogs, menus and the watches the layout hands down as context. `viewer/` is a Delve's page, drawn by `src/routes/diffs/[id]/+page.svelte`: start from `viewer/viewer.svelte.ts`, what the page holds while a person reads; each module's header says what it does and which spec checks it in the browser. |
| `src/**/*.test.ts` outside core, and `scripts/**/*.test.ts` | The `integration` Vitest project. `src/lib/scale.test.ts` measures the pure diff model and the carry-over at full size here, for the larger guidance, and `src/lib/work-growth.test.ts` counts its work at two sizes, so a quadratic slowdown in core's own code fails on any machine; work done inside a built-in such as `includes`, a spread or `sort` counts as one step, so it is not seen there. |
| `tests/journeys/` | One Playwright file per journey, `j<N>-<name>.journey.ts`, with the journey's name as its `describe` and one test, written with the journey helper's steps. They run in Chromium against one production build, each with a daemon of its own (`tests/support/journey-world.ts`). `playwright.config.ts` fixes what could vary: viewport, locale, timezone, colour scheme, motion, and the browser's text rendering and fonts. `screenshots/` holds every step's committed images, `<journey>.<step number>.<step name>.<light or dark>.png`; never edit them by hand. |
| `tests/speed/` | The viewer's speed on a large diff (2,000 files, 200,000 changed lines, the `large` repository of `journey-world.ts`) and on one change of 80,000 rows (`long-file`), in the journey browser: time to first readable content, to move to the next file, to tick one, to tick and untick the whole group (with the part requests that sends, bounded), to show every file, to put tests apart and back, and to show and tick the very large change, timed in the page and recorded as Playwright annotations (`MEASURED_TIME_ANNOTATION`), which `pnpm verify` warns about when over their guidance, as it does the Vitest measurements. |
| `src/lib/server/mcp/` | MCP over streamable HTTP (DESIGN 7.1): `mcp-server.ts` answers each request to `/mcp` with a server of its own, stateless and in plain JSON, listing each tool's input schema from its Zod schema and calling it; `tools.ts` holds the tools, each a thin layer over the report service with one strict Zod schema that checks its input and is its published schema, a description written for an agent that has read nothing else, how to write for the person (`WRITING_EXPLAINED`, DESIGN 7.4, style only: what each text says is with its own tool or field) in the server's instructions and in each tool that takes prose, and answers from `#lib/core/agent/`; `input-problems.ts` turns Zod's issues into sentences about the call; `agent-errors.ts` says the service's errors in terms of the call. Writes take the `version` the agent read and are refused, saying what to do, when the diff has moved on. `wait_for_requests` long-polls the report service for at most `MAX_WAIT_SECONDS` (45, below the usual clients' tool time limits; a test passes `timeout`: 1), and `answer_request` reads each of its `references` from the snapshot as an excerpt before the service stores it, so an agent never sends code: from the current version, which get_file and get_diff read, refused, saying to read the code again, when the version the agent says it read, or, left out, the version the question was asked on, is not the current one. Each tool call gets an abort signal that fires when its HTTP request is gone (`ToolContext.signal`). `mcp-server.ts` also tells the daemon's memory of agents (`AgentActivity`) that a message came, with the folder its shim was started in, and which report a tool call named. `agent-surface.ts` is what an agent sees of it, committed as `fixtures/agent-surface.json` (`pnpm mcp:surface`); never edit that by hand. |
| `src/lib/core/agent/` | The tools' answers, pure: each starts with the report and its version and is never longer than `MAX_ANSWER_LENGTH` (`answer.ts`, with `boundedAnswer` as the guarantee, and lists that stop by length as well as by count, with a long path shortened by `listedPath`, so what follows a list is never cut); the manifest, a summary (with a pull request's title and description, quoted as untrusted text and cut short) then a line per file, and the labelled diff, each in pages of about `PAGE_LENGTH` with a cursor that names the version, the place and the filters (`page-cursor.tiny.ts`); what is left to sort and the warnings, cut and counted (`coverage-answer.ts`); what the agent has written of a section, its words quoted in the manifest up to a length, and the line said to a call that adds to many sections that say what to look for (`sections-answer.ts`, DESIGN 7.4); what each `assign` item took or why not (`assign-answer.ts`); what an `add_notes` call did to the version's notes (`notes-answer.ts`); a section's reading order, as `set_reading_order` answers it and the manifest lists it (`reading-order-answer.ts`); lines of a file for context (`file-answer.ts`); a review the person finished, as the text they copied between markers, in parts of about `PAGE_LENGTH` (`review-answer.ts`); and the person's requests handed over by `wait_for_requests`, at most `MAX_REQUESTS_PER_WAIT`, each quoted with what it is about in get_diff's labels, with an update, a finished review or a close since the last wait, and what `answer_request` did (`requests-answer.ts`). |
| `src/lib/core/diff/` | The diff model (DESIGN 4): reading git's diff output, change units, assignment, coverage, slices and the agent-facing diff text. `diff-too-large.ts` is the most of git's diff output read and the error past it. `file-unit.ts` says when a file has a file-level unit (no lines, or a change to its name, mode or kind beside them) and gives the plain words for it and for how a file changed. Import it from `#lib/core/diff/index.ts`, its one entry point. `fixtures/` holds git output recorded by `pnpm fixtures:capture`; never edit it by hand. |
| `src/lib/core/range-set.ts`, `range-map.ts` | Sets of whole numbers and maps from them, stored as intervals. Line assignments are stored in them, and reviewed marks should be too. A set of change units, such as the reviewed marks or the units new since the previous version, is a `UnitSet` (`src/lib/core/diff/unit-set.ts`). |
| `src/lib/core/path-bytes.ts` | Paths that are not valid UTF-8: decoded losslessly from git's bytes (odd bytes become U+DC80 to U+DCFF), the exact bytes back for reading a tree, and the escaped form: odd bytes as `\xHH` and, in any path with a backslash or an odd byte, backslashes doubled, so no two paths look alike. The decoding itself is in `path-codec.ts` and the escaped form in `escaped-path.tiny.ts`. A file's lines are decoded by the same rule (`linesOf` in `file-text.ts`, and the diff's patch text in `core/diff/raw-listing.ts`), so a line that is not UTF-8 keeps its bytes and two that differ only in one are two lines; such a byte is written `\xHH` wherever code is shown, on the page, to an agent and in a review (`escapeCharacter` in `hidden-characters.ts`). The stored quotes of code are JSON, which keeps it; a lone surrogate in a TEXT column of node:sqlite would not.  How a path is shown to a person, on the page, in what is read out and in every message, is `shown-path.tiny.ts`: the escaped form with each character that cannot be seen, or turns text round, written as an escape, by the same rule as code's (`hidden-characters.ts`: `\r`, `\xHH` below U+0080, `\uHHHH`, and `\u{HHHHH}` past U+FFFF, so where an escape ends is never in doubt); `PathText.svelte` draws it with those escapes marked. An agent is shown the escaped form as `agentPath` writes it (`core/diff/agent-text.ts`), as a JSON string with those characters as `\uHHHH` whenever it holds one, a quote, a backslash or `: `. `resolveEscapedPath` reads any of these back as the path, the shown form's escapes of hidden characters too (`readCharacterEscape`); a path sent as its own characters, with no backslash, is itself. An agent may send the JSON string quoted, what it holds, or the text between its quotes, and the last two can name different paths (`a\\\\b` read as an escaped form is `a\\b`; read as the text between a JSON string's quotes it holds `a\\b`, which is the escaped form of `a\b`), so every tool that takes a path reads it through `agentPathReadings`, each way it can be read, and `choosePathReading`, which takes the one reading that names a path the diff, or the tree read, has, and refuses it, saying to send it as written, quotes included, when more than one does (`AmbiguousFile` for a changed file, `meantPath` in `src/lib/server/mcp/tools.ts` for a tree's, looking up every reading with one `cat-file` before reading any); a tool that takes a changed file also refuses a path one of whose readings is a changed file and another a file of either tree that is not a path of the diff, as a renamed file's old path is not (`FilesBesideDiff` in `core/diff/assign.ts`, which the MCP tools find before calling the report service, `filesBesideDiff`, with one `cat-file` per side, `snapshotEntries` in the store); a path with no backslash and no quote has one reading. |
| `src/lib/core/clock.ts`, `ids.ts` | Where time and ids come from: a `Clock` and an `IdSource` (report, revision and snapshot ids, and the secret of each GitHub review's mark) are passed in, never read or made in place, so journeys can fix them. `settableClock` and `sequentialIds` are for tests and journeys; the real clock and random ids are in `src/lib/server/system.ts`. |
| `src/lib/core/reports/` | A Delve's history (`timeline.ts`, DESIGN 6.4: its versions and finished reviews in order, each review after the version it was finished on, what a version brought, how a review was handed over, where the comments it started stand today, and what it held, each against the version it was written on), reports and revisions as stored (`report.ts`), what makes two sources the same source (`report-identity.ts`, DESIGN 6.1), the agent's section requests, with each section's cross-references to lines in other sections, what to look for in it (DESIGN 7.4, at most `MAX_LOOK_FOR_LENGTH` characters, `core/look-for.tiny.ts`: kept when left out, removed by a blank one) and the removal of empty sections (`section-requests.ts`), a section's reading order (`reading-order.ts`, DESIGN 4.3.1: its steps, each narrowed to the section's units no earlier step took, a step that takes none refused, the steps as a version reads them after an `assign` or an update, `effectiveOrders`, where a unit is read, `StepLookup`, and the steps as unit sets for the carry-over), reports in plain words (`describe-report.ts`: a report's title is its source in words, and a run of commits is titled by its commits, kept with the report), a diff's size and its words (`diff-size.ts`: files and lines, with the lines that are tests, of role `test` or `snapshot`, counted apart so the rest and the tests add up to the whole, by the roles stored or, with no Delve yet, by the path rule a first version uses; and its binary files, added, removed and changed, with their sizes in bytes, counted from their blobs' sizes by one rule for a Delve and the choose page, `countBinaryChanges`), what a report's page says when its source has nothing left to review, with the source to offer instead (`nothing-left.ts`), and moving between Delves (`switch-delves.ts`: the repositories the Delves listed are of, each once and marked when two share a folder name, the folder to show beside a Delve when its repository's name alone does not say which it is, when a list of Delves gets a box to find one by name, and finding by the words typed, in a Delve's title, its repository or the folder where that is shown). |
| `src/lib/core/update/` | Bringing a diff up to date (DESIGN 6.2): `line-map.ts` says where each line of a later tree was in an earlier one, from git's diff between the two (renames followed; copies, new files and binary files followed by nothing); `carry-over.ts` gives the new version's assignment state, reviewed marks (and, with `carryUnitSets`, any other set of units, such as cross-references, and with `carryLikeMarks`, any set kept by the rule for marks), the units new since the previous version and those whose mark it took off (`unmarked`, which the page explains), with the matching rule and the rule for keeping a mark (nothing new or removed within `MARK_DISTANCE` shown lines) at its top, and `near-changes.ts` measures that distance; `carry-notes.ts` carries an agent note, in its state, only when every change line shown from its first line to its last, on either side, is kept by the rule for marks and no other change line is shown between them now; `update-summary.ts` is what an update did, in counts and in plain words. `reanchor.ts` follows a thread of an earlier review to its lines in a later tree, from git's diff between the two trees of its side: unchanged lines to their new numbers, lines git replaced to what replaced them, lines put between its own taken in, all of those counting as its code changed, and lines removed with nothing in their place, a deleted file or trees in different stores gone; `followThread` also counts an old-side thread's code changed when the later version's diff no longer removes the lines the earlier one did; `reanchor.test.ts` holds it to Myers' line-up over random edits. `carry-over.invariants.test.ts` holds the invariants over random histories (with renames, copies and changes of mode and kind), and `carry-over.distance.test.ts` the examples of the distance rule. |
| `src/lib/core/since/` | The changes since a review (DESIGN 6.5), pure: merge-tree's output read, the merged tree and the paths that conflicted, each once (`merge-tree-output.ts`); the files of the comparison from git's diffs, each the author's change alone (`author`), compared head to head because the base's change did not apply cleanly to it (`conflicted`), or changed only by the base (`base-only`), with which tree its old side is, whether the author put it back as it was on the main branch, its path in the current version's diff and its words and counts, a conflicted file whose head is the same in both versions left out since it has nothing to draw; the paths a comparison is limited to (`touchedPaths`); how the source moved, new commits (the earlier work in the new history, with whether the base moved too, as when the main branch is merged in), rebased, uncommitted changes on a newer commit, or only changed, and its words, naming the base by its short name, from the ref the current version's base was named by when it was taken, as the version keeps it (`Revision.baseRef`, a `BaseRef`, `core/base-ref.tiny.ts`), or, for a version that kept none, as one an earlier diff delver took, or one whose base git could not name a ref for, as for a name that is both a branch and a tag, where a range names it as a branch (`baseNameOf`), and otherwise "a newer base", with the line that folds away the files only the base changed (`describeBaseOnly`) (`since-files.ts`); and one file's blocks, its hunks with the unchanged lines between folded away as a part's (`hiddenLines` in `viewer/part-lines.ts`), each added line tied to the current version's change on the same line of its head, and each deleted line, through git's diff from the current base to the old tree (`TreeLineMap`), to the line of the base the current version deletes, a line put back as it was tied to none (`since-lines.ts`); and the view of them (`since-view.ts`): where it starts as the address writes it, `review-1` or `version-2`, and in words, the current version's changes it shows, each changed line that is one and the change to a file itself when the file changed as a file since (`sinceUnits`, which `frameOf`, `fileParts` and `markReviewed` take as `within`, counting and marking only those, and leaving out a part with none), and a part's lines with each change at home where the current version reads it, a line that is none, the author's earlier code or a line put back as it was, drawn once, in the first part the view shows of its file, and in the others as at home there, an added one put back marked "=" and counted in that part alone (`sincePartBlocks`, by the rule of a file shown apart, `isPutBackLine`, so never in a file compared head to head, whose lines that are none are the main branch's, drawn unmarked), and the files the view shows apart, after the sections, with what each says of having nothing to tick (`filesApart`, `apartNote`); and where it can start (`since-choices.ts`): every earlier version and the reviews finished on them, newest first, with when, as Compare with lists them, and none on a version older than the current one, and the last review when the Delve was updated since it (`reviewUpdatedSince`). Old-side numbers are the old tree's, the earlier head's or, after a rebase, the merged tree's; unchanged lines are read from the current head. |
| `src/lib/core/viewer/` | What the diff's page shows, pure, so the page and the routes count the same things: each file's parts (one per group it has changes in, and in a section with a reading order one per step it has lines in, the steps first and the rest in path order) with their tallies of changes, reviewed, new and unmarked, and whether all its changes are tests or snapshots, and the page's frame, the groups in reading order and every file once, in the `tests-separate` view with files that are all tests last in Uncategorised and no section whose tests were all it had (`parts.ts`); one part's lines when open, its hunks, hunks of other groups as one block that says where, and the unchanged lines between them to open, numbered on both sides (`part-lines.ts`); the next part that waits, the next and previous part shown, from wherever the reader is, even a part the filter has just hidden, and what "only what I have not reviewed" shows (`reading-order.ts`); the next unread place with the agent's overview and each section's summary, with what to look for in it, among the parts, a summary waiting while unread and while its section has a part that waits, in its own group or its Tests group, so as much is left to read however tests are shown, and its head is drawn while it waits, and what is left to read in words (`reading-places.ts`); a line in pieces, with tabs, trailing white space, a carriage return and characters that cannot be seen made visible, and its text split where its colours change (`line-pieces.ts`); runs of line numbers and their form in an address, `1-20,40-60` (`line-spans.ts`); a part's lines paired side by side, as GitHub pairs them, the row each line is drawn in (`sideBySideRows`), by which `F` walks the flags in the layout shown, and the side a drawn line is on (`drawnSide`) (`side-by-side.ts`); which changes only change white space, by the rule at its top, drawn as unchanged lines when the person hides them (`white-space.ts`); counts and sizes in words (`words.ts`); a group written in an address (`group-text.ts`); which unchanged lines a step opens, twenty at a time from either end or all of them (`expansion.ts`). |
| `src/lib/core/search/` | Searching, pure: the text a person searches for (`search-text.tiny.ts`), finding it in a line as plain text with only A to Z folded when case does not matter, as git's own search does in the store (`find-text.ts`), what a search of the diff reads of each part, a change drawn muted in another part read only in its own, and how its matches are counted, the same in the daemon and on the page (`diff-search.ts`, with `DiffSearchIndex` for the daemon), and marking matches on drawn pieces of a line or a path (`marks.ts`); and searching the whole repository (`repository-search.ts`): its limits, `MOST_MATCHING_LINES` (500), `SEARCH_TIME_LIMIT_SECONDS` (5) and `MOST_OUTPUT_BYTES`, `git grep -n -z`'s output read, paths from their exact bytes and lines as a file's are decoded, with its records counted as they come (`GrepRecordCount`), a pathspec that names one file whatever its bytes (`grepPathspec`), a long line shortened to `SHOWN_LINE_CHARACTERS` (200) around its first match with its matches, the lines grouped by file, and what the search box says of them. |
| `src/lib/core/github/` | GitHub pull requests as a source (DESIGN 3.1, 6.1), pure: the tiny types of a host, an owner (a repository's, never one of GitHub's `[bot]` accounts), an author (a pull request's, which may be one), a repository's name, a branch, a number, a title, a description and a token (`*.tiny.ts`; a token's parse error never holds it); a repository on GitHub and which of a local repository's remotes are on it, from their addresses in any of git's forms, github.com only so far, and the one whose pull requests it offers, `upstream` first, as a clone of a fork names the repository it was forked from, then `origin` (`github-repository.ts`); a pull request read from its address, written back in one form, its identity (host, owner and repository in lowercase, number), its title in words (`Pull request #12: “…”`) and what a Delve of it says when it was merged or closed or has nothing left, and when commits were pushed to it or only its base changed (`pull-request.ts`), and its address as the link a Delve of it shows, `Pull request #12 on GitHub` by its title and in the list of Delves, made from its identity, never taken from GitHub (`pull-request-address.tiny.ts`); and an open pull request as the choose page lists it, with the words of its row and of the list (`listed-pull-request.ts`). `src/lib/core/sources/source-spec.ts` is every source a Delve follows, a git source or a pull request: text written as a web address is read only as a pull request's.; and a finished review as one pull request review (`github-review.ts`): which comments GitHub can place on their lines (every line in one hunk of the version reviewed, on its side, a run with its first line; a comment on an earlier version, outside every hunk, on a file GitHub shows no lines of, on a copy's old side or on a path that is not UTF-8 goes in the review's text with its file, lines and code, never dropped), the text (the overall review, with any code fence or HTML block it leaves open ended after it, `open-blocks.ts`, which follows HTML blocks that end at a blank line too, since a fence inside one is not a fence, so nothing after it is swallowed or hidden, those comments, the flags under their own heading, never on lines, the threads of earlier reviews this review replied to, resolved or reopened, never the others, which every review would otherwise repeat, and a mark GitHub does not show that names the Delve and the review, with a secret made for each post, `review-mark.tiny.ts`, so nobody can plant one before it is posted), the kinds it is posted as (Comment, Approve, Request changes, or a draft on GitHub) and their words, the most characters GitHub takes in a review's text and in each comment (`GITHUB_TEXT_LIMIT`, checked before anything is sent), and the review's id and its address on GitHub, made from the pull request and the id, never taken from GitHub's answer (`github-review-id.tiny.ts`, `github-review-address.tiny.ts`). |
| `src/lib/server/sources/github/` | GitHub pull requests as sources, imported from `index.ts`. `github-access.ts`: how GitHub is reached (`GitHubAccess`: the API's address, the address git fetches a repository from, made from its name and never taken from GitHub's answers, and the person's token, from `gh auth token`, else `GITHUB_TOKEN`, asked each time and kept nowhere, and the time limits, `GITHUB_SECONDS` for a request and the much longer `GITHUB_FETCH_SECONDS` for downloading a pull request's commits), which the daemon and the report service take as an option so tests give the stand-in's. `github-api.ts`: the REST calls, one pull request (asked with its last answer's `ETag`, `github-etag.tiny.ts`) and a repository's open ones, each with a time limit and its answer read with Zod, how long a refusal for too many requests asks to wait, and every refusal a typed error (`github-error.ts`, each with its message: sign in with `gh auth login`, the token was refused, no access, too many requests, not found, unreachable). `github-remote.ts`: a local repository's remotes on GitHub, from its config, offline, a partial clone's too. `snapshot-pull-request.ts`: a pull request's snapshot, its branch (`refs/pull/<n>/head`) and base fetched into the store with the clone borrowed read-only as alternates, unless it is partial or shallow, when GitHub would leave out what the clone never downloaded, written into a folder of its own with the store and the clone as alternates and kept as a pack so nothing in the clone is touched, under refs of its own (`FETCHING_REFS`) deleted once its trees are found, before it lets the store go, the token only in git's environment as a header for GitHub's address, never in its arguments (`fetchEnvironment`, `fetchArguments`, tested by `snapshot-pull-request.test.ts`); base is the merge base; and its fingerprint (head commit, base branch and the commit GitHub last saw it at). `kept-fetches.ts`: each download kept in the store as the pack GitHub sent, with a `.keep` file naming the pull request (by a hash of its identity) and the commits it fetched, which the next fetch, of any pull request of the store, points refs of its own at while it runs, so git tells GitHub it has them and an update downloads only what is new, from a clone not fetched again and from a partial or shallow one alike; never refs in between, since their history may be in the borrowed clone and the store's collection walks every ref, while a kept pack it never touches. When a fetch that offered them fails, as it does when that clone is gone, it is made again without them, and only if that works are they forgotten: every one kept before the first try, and what that try kept, since which could not be used is not known without walking each one's history, and a failure of both says nothing against them; forgetting removes only the `.keep` file, and the next collection frees what no snapshot uses. A move into the store stopped midway, which leaves our `.keep` beside a pack with no index, is removed with its parts by tidying once it is older than the grace period (`removeHalfKeptFetches`). `pull-request-downloads.test.ts` in the report service counts what each download brings. `review-post.ts`: posting a review (`postReview`, a POST that is never redirected, its token only in the header, GitHub's 422 read, from GitHub's own words, as a draft review already there, which keeps GitHub from taking any other, one's own pull request, a text too long, a commit no longer in the pull request, as after a force-push, or, only when they name a line, a path, a position or the diff, lines it cannot place) and finding one posted before by its mark, only among the reviews of the account signed in (`GET /user`), so one planted by anyone else is never taken for it (`findReview`), and why a review was not posted (`ReviewNotPosted`, each reason with its message, which says nothing was finished and the draft is as it was). |
| `src/lib/core/history/` | The choose page's rules and words, pure: a branch's full name (`branch-ref.tiny.ts`) and where it is kept, in this copy or as its record of a remote's branch, so that two branches whose names read the same are told apart by a tag and a local branch named like a remote's, or `HEAD`, is never called by its short name alone (`branch-place.ts`), a commit's author and subject as a list shows them, a remote's name and a count of commits; the rule that keeps the commits chosen one unbroken run of a branch's first-parent list, whatever is ticked, the source it opens (the commit alone, or the range from the parent of its oldest commit, or from git's empty tree when that is the first commit) and the words for it (`commit-selection.ts`, with its invariant held by a property test); a commit's or a run's size read from git's `--raw --numstat -z` output, its binary files by their blobs, and the sizes `cat-file --batch-check` gives them (`commit-size.ts`); what is kept of a run of commits, how many it is and the subjects of its oldest and newest, each cut to `RUN_SUBJECT_LENGTH` characters (`run-subject.tiny.ts`), and the title made of them, such as `3 commits: “Add a discount rate” to “Say which code was used”`, or for one commit its short id and subject, `Commit abc1234: “Add prices”` (`commit-run.ts`); when something happened and how far a branch has gone from the main branch, and when the repository last fetched, in words (`history-words.ts`); and what a remote has that this copy has not fetched, from `git ls-remote`'s answer, with why a remote could not be asked, read from what git and ssh say (`remote-check.ts`). |
| `src/lib/core/image/` | Images as pictures (DESIGN 8.4), pure: which files are images the page shows, PNG, JPEG, GIF, WebP and SVG, known by name and then by the start of their bytes (`bytesToKnowFormat`), the content type each is served with, and the largest shown, `MAX_IMAGE_SIZE` (`image-format.ts`); an image's width and height from the start of its bytes, PNG's IHDR, GIF's logical screen, WebP's VP8, VP8L or VP8X header, a JPEG's first frame header, walked to through its segments and turned by its Exif orientation, within `RASTER_HEADER_BYTES` (256 KiB) of its start, and an SVG's as Chromium sizes it from its root's plain `width`, `height` and `viewBox`, with only a `viewBox` its shape fitted within 300 × 150, anything else or damaged unknown, never an error (`image-dimensions.ts`, with `bytesToKnowDimensions`, how much of a file to read to know both its format and its size); how much larger a small image is drawn, the same for both sides so they line up, and an image's size in words (`image-words.ts`); the ways a changed image is compared, in the order the `i` key steps through them (`compare-modes.ts`); and which pixels changed, over the RGBA bytes a canvas gives, lined up at the top left, with the picture that marks them in magenta over a copy of the image after faded toward white, drawn on a light ground in both themes, how many times their own size two images are compared at, 1 for raster images and as the page draws them when either is an SVG, unless that would compare too many, and the most pixels compared (`pixel-difference.ts`). |
| `src/lib/core/markdown/`, `src/lib/ui/viewer/MarkdownView.svelte`, `markdown-render.ts` | Markdown files drawn rendered (DESIGN 8.4). Pure, in core: which files are Markdown, `.md` or `.markdown` in any case, and the most of a side drawn rendered, `MOST_MARKDOWN_BYTES` (`markdown-file.ts`); a side's top-level blocks as `marked` reads them, GitHub-flavoured, each with its lines, each fenced code block numbered in the side, an HTML block that leaves an element open, such as `<details>`, taken with what follows until it closes (`blocks.ts`); the rich diff, the new side's blocks with those holding an added line marked and the old side's blocks all of whose lines were removed placed where they were, each paired with the block of the same kind that took its place, if any, as is a block that lost lines and gained some, and a block that several blocks which lost lines go on in, as two paragraphs joined, standing for them all, its words then compared with none (`rich-diff.ts`); the words two blocks differ by, with Myers' algorithm, given up on past `MOST_TOKENS` or when too few are kept (`word-diff.ts`); what is on a block's lines, comments, flags, agent notes, questions and earlier comments, and its marker's words (`block-marks.ts`); footnotes, a small `marked` extension of our own, references and definitions with their indented or carried-on further lines, numbered by first reference, a reference to a label with no definition its own text (`footnotes.ts`); the fenced code blocks of a side with the language each fence names (`languageOfFence` in `core/highlight/language.ts`), at most `MOST_FENCES_COLOURED` coloured (`fences.ts`); and an address in the file resolved from its folder, to a file of the repository with its line, a heading of the file, the web or refused, as one that leads out of the repository, with heading ids as GitHub makes them (`markdown-url.ts`). The page reads both sides' text from the `markdown` route (`ReportService.readMarkdown`, up to that size, from the snapshot), draws a file only in its first part, and only in the whole diff, never the changes since; `markdown-render.ts` turns a block into HTML with DOMPurify's allow-list (no `style`, `id`, `class`, handler or `data-`), then, in a document of its own that loads nothing, gives a repository picture the `image` route's address with `tree` (any picture of the version's side by its path, `readTreeImage`), draws a picture from the web or held in the file as a box with its words and host, never loaded, and gives each link its place: the file reader, a heading by an id in the part's own space, or a new tab with nothing passed to it; for a block paired with the one it replaced, it marks the words added in its text nodes and puts the words removed, as text, where they were (`markWords`), outside a link or code it followed, so the block removed is not drawn, unless the words could not be marked, or it is fenced code, whose lines are marked instead; `markdown-drawing.ts` decides that first and then draws every block in order, so headings that read the same get their ids in that order, and has a block stand for the block removed it was paired with whenever that is not drawn itself, and gathers the footnotes at the end under Footnotes, those after the change by number, those no reference names after them, and each removed one after the one it followed (`footnotesLast`). What the renderer makes of footnotes and fenced code is written as elements marked with a word made for each drawing, which the file's own HTML cannot guess, and drawn once sanitised: a reference as a link to its footnote, or its number alone within a link, and each footnote with its number and a way back to each reference, their ids in the part's own space beside the headings', and fenced code with its colours, as text in the classes the diff's code is coloured with, once the `markdown/colours` route (`ReportService.readMarkdownColours`, each block coloured by the highlighting worker as a snippet of the side's blob, `ColourCache.snippetColours`) answers, asked after the blocks are drawn and `aria-busy` until then, and drawn on the blocks already drawn (`colourFences`), so an opened `<details>` stays open and the keyboard where it was; code in a block whose words are marked is drawn plain, and a footnote's ways back are added once its words are marked, so they are never taken for words it changed. `MarkdownView.svelte` draws the blocks, each with its number as a button to its source, where the keyboard goes to its first line's number, and, when something is on its lines, a marker that goes to the first of them in the source as the dock's lists go to it (`goToBlockThing` in `go-to.svelte.ts`, given what the marker names, `block-thing.ts`: a comment or flag, a note, a question or an earlier thread). Source or Rendered is the setting `markdownView`, and `m` switches it. While a file is drawn rendered its lines are not (`Viewer.drawsAt`, with `renderedAt` and `reachesAt`): the dock lists the agent's notes, questions and threads on them in full, under "Not drawn while Markdown is rendered" for the first two, and every way to their lines, Go to, `F` and `p`, draws the source first (`sourceForLines`), once the file's sides are read and it is still to be drawn rendered, so going to a file drawn as its source never changes the setting. The viewer reads a file's sides and keeps them (`Viewer.readMarkdown`, `markdown-sides.ts`, read again after a read that failed, as Try again in the part asks), so a file whose side is too large or not text, drawn as its source with why, counts as drawn; one not read yet, or whose lines have not come, counts as rendered unless its part has no rows to draw. `tests/support/rendered-markdown-lines.spec.ts` checks both. `markdown-render.test.ts` holds the sanitising to its rules in jsdom; `tests/support/markdown-fixtures.ts` is the README of the route's tests and J32. |
| `src/lib/core/disk-usage/` | What each Delve takes on disk (DESIGN 9.1), pure: its own figure, the size of the objects it alone reaches, which deleting it frees, and its shared figure, those another Delve of the store reaches too, from the objects each Delve reaches and each object's size on disk (`delve-sizes.ts`); and the words for them, always "about", on the list ("About 40 MB on disk"), on hover and in the question before deleting ("Deleting it frees about 40 MB on disk within about an hour"), and a store's or the database's exact size with when it was measured (`disk-words.ts`). |
| `src/lib/core/highlight/` | Colouring code by language (DESIGN 8.3), pure: the kinds of code the page colours and a run of colour on a line (`colour-run.ts`), which language a file is in, from its name or a `#!` line, and a fenced code block of Markdown, from its fence's info string (`languageOfFence`), and how one is added, and how a file of a language where white space can change what a line means is named (`language.ts`), and when a file is too large or looks minified to colour, and how long a line of each language may be and still be coloured (`limits.ts`). |
| `src/lib/server/highlight/` | Colouring in the daemon with Shiki, its grammars bundled and run by its JavaScript engine (`highlighter.ts`): a whole side of a file at a time, a short slice of lines per turn (a line's worth of characters at most) with the grammar's state carried over, every grammar registered when it is made and compiled when first used, and nothing in the colours depending on how long they took. It runs only in the daemon's highlighting worker, a thread of its own (`highlight-worker.ts`), so preparing a grammar, one synchronous step of up to half a second for C++ the first time, holds up no request; the worker sends a side's colours back packed, its two typed arrays moved, not copied (`packed-colours.ts`, the messages in `worker-messages.ts`). `colour-worker.ts` is the daemon's side: it starts the worker, which makes its highlighter at once, when a page loads a Delve's frame (`ReportService.prepareColouring`), so it is ready by the time the page asks for colours, or else when first needed, from `HIGHLIGHT_WORKER` beside itself (the `.ts` file, which Node runs as it is, under Vitest and `pnpm dev`; `build/cli/highlight-worker.js` in the build), gives it `MOST_AT_ONCE` files at a time, which take turns slice by slice, keeps at most `MOST_WAITING` more waiting in order and refuses the next, holds the process open only while the worker has work, answers what it had as unavailable (a `ColourFailure`, as a `Result`) should it end, or should it still have a file `COLOUR_TIME_LIMIT_MS` (30 seconds, which no file within the limits on colouring comes near) after it took it, timed from when it is ready, when it is ended, and starts another for what waits; after `MOST_FAILED_STARTS` starts in a row that end before the worker says it is ready, it starts none until the daemon is started again, says once in the log that colouring is off and why, and files are shown plain; the report service ends it when it closes. The worker answers a request it cannot read as failed when it can read its id, and otherwise drops it and says so on standard error, never ending over it. The colours of whole files are kept by blob and language, packed, as are those of a snippet of one, such as a Markdown file's fenced code block, by its blob, which snippet it is and its language (`snippetColours`), within the same limits, the oldest let go past `MOST_BYTES_KEPT` (64 MiB) (`file-colours.ts`), and a file not coloured because the worker was unavailable is not kept, so it is coloured when next asked for, while a file the worker kept past the time limit is remembered by blob and language as shown plain for the daemon's life, at most `MOST_TOO_LONG_KEPT` of them, the oldest forgotten first: the file it last named, as it names each before a slice of another, or the one file it had when it named none, and only when it had said nothing for `SILENT_TO_BLAME_MS` (5 seconds), so a slow file is not blamed while it takes turns with another; a file waiting with the same lines and language is answered with it, never sent. `ReportService.readColours` gives the lines a page asks for. `colour-worker.test.ts` checks that the first C++ file does not hold up another request, that a worker that ends, or keeps a file past the time limit (given a short one), is started again (`tests/support/misbehaving-highlight-worker.ts`), that a file kept past it is never sent to a worker again while one whose worker ended otherwise, or two slow ones taking turns past it, are, that the worker names each file it turns to, that one that cannot load is given up on (`tests/support/unloadable-highlight-worker.ts`), that a request the worker cannot read does not end it and that the built worker colours as the sources do; the other tests run the highlighter in their own thread. |
| `src/lib/core/settings.ts` | How the person likes diffs shown (code coloured, one column or side by side, tests with their section or apart, which says the view a page asks for (`viewShowing`), white-space changes hidden, the overall review's bar open or put away, the agent's notes shown or hidden, the way changed images are compared, Markdown files drawn as their source or rendered, the typeface code is drawn in and its letter spacing) and searched (match case, changed lines only, skip closed files), and whether a release asks for a newer release (`checkReleases`, on by default), with its defaults. Kept in the database's `settings` table (one row per setting changed), so it lasts across diffs and restarts of the daemon, and each journey, with its own data folder, starts from the defaults. |
| `src/lib/core/review/` | The reviewer's own state (DESIGN 5): reviewed marks per change unit, as line ranges per file and side (`reviewed-marks.ts`); marking a slice, a file or a group (`mark-reviewed.ts`); progress in units and slices per group, per file and overall, with Ignored beside the total (`progress.ts`); a draft comment or flag (`ThreadKind`: a flag is a draft comment of kind `flag`, in the same tables and routes, whose words may be none), what its words may be and its lines in words (`draft-comment.ts`); the draft's overall review, what its words may be, the teaser a bar shows of it and the draft's comments counted in words (`overall-review.ts`); where comments are drawn among a file's lines, a run of lines taken on one side, and what a comment says when its lines are in another version than the one shown (`comment-places.ts`); a comment's words as drawn, line by line (`comment-words.ts`); the agent's notes (`agent-note.ts`, DESIGN 5: a label, `possible bug`, `risk`, `question` or `info`, on one range of change lines on one side, checked against the diff and narrowed to the change lines in it, with the bounds on how many and how long, and the words of a note promoted into the draft, which quote the agent and say so; a note is never the reviewer's and never in a finished review unless promoted); the reviewer's requests to the agent (`agent-request.ts`, DESIGN 7.2: about lines on one side of a file by the diff's path, a whole file, or a section; waiting, delivered, answered or cancelled; the agent's answers with the excerpts of code they point at; the bounds; the two ready-made questions; the prompt "Copy as prompt" gives; and the words of a promoted request, which quote the question and the agent); threads (`threads.ts`, DESIGN 6.3: what a finished review's comment or flag becomes, the Delve's, with its messages, each with the review it was finished in, its lines in a version, and its status there, open, code changed since anything was last said or done on it, or resolved, by the last review that resolved or reopened it, with the words for each and the list's heading); a thread's change (`thread-change.ts`, DESIGN 6.5: its lines in the version it was last spoken to against what is at their place now, from git's diff between the two versions' trees of its side, cut to its lines and a few around them, a run git replaced drawn with what replaced its lines kept, in proportion, its unchanged lines between folded away; a thread on the old side drawn instead against what stands at its place in the head of the version shown, from the earlier base, with how many of its lines are no longer removed, changed or removed, or still removed (`threadChangeNow`, `LinesNow`), read from that version's own diff when the two bases do not differ in its file (`nowThroughVersionDiff`), and base against base, as the code before the change, only when the base changed under its lines and that version is not seen to stop removing any of them, saying why only when it is known: that version still removes at least one, or the main branch removed them all (`oldSideDrawnAgainst`, from the bases' diff alone where it can tell, `drawnAgainstByBases`, else from both versions' diffs, `drawnAgainstByDiffs`, `BeforeTheChange`)); and a finished review as text written for a language model, the same text the clipboard and `get_review` give, with the threads of earlier reviews still open under "Still open from earlier reviews", with this review's reply, and those it resolved under "Resolved in this review", the code each comment is on, and the flags under "Flagged for another look", and nothing of what was not reviewed (`review-export.ts`, DESIGN 8.6). A review's number is `review-number.tiny.ts`. |
| `src/lib/core/storage/` | The pure half of storing the assignment state and the reviewed marks: turning them into rows of unit runs and back, checked against the diff, so a damaged table is an error and not a wrong review, and finding the file-level units that rows written before files with lines had them lack (`pathsMissingFileUnit`). |
| `src/lib/server/db/` | The database (DESIGN 9): one SQLite file, `diff-delver.sqlite`, in the data directory, opened with `node:sqlite` (`Database.open`, from `index.ts`). Numbered, forward-only migrations in `migrations.ts`, each in a transaction and recorded in `schema_migrations`; `Database.open` takes the list, the real one by default, so tests can add a migration (`Database.openToRead` opens it read-only and changes nothing, for `newestMigrationIn`), and one that rebuilds a table to change its constraints runs with foreign keys off and is checked before it is recorded; a database a newer diff delver changed, a file that is not ours and a damaged file are each a typed error. All SQL runs inside `read` or `write`, one transaction each, synchronous, and a `write` whose work fails changes nothing. `tables/` has one module per table, the only code that sees raw rows, which it parses into domain types with Zod (`columns.ts`); a row that does not parse is `StoredRowInvalid`, naming the table. `data-version.ts` reads SQLite's `data_version`, which changes when another connection writes, the one row read outside `tables/`. Paths are BLOBs of git's exact bytes, because a TEXT column would merge paths that are not UTF-8. |
| `src/lib/server/reports/` | The report service, the one entry point the daemon's routes and the MCP tools call: start from `index.ts`, then `report-service.ts`, whose header says what it keeps where and which collaborators it is made of. The tests beside it each say what they hold; `fixtures/before-file-units/` is made by `pnpm fixtures:old-database`, never by hand. |
| `src/lib/server/git/` | Running git. `run-git.ts` runs one command, isolated from the machine's git config and from every `GIT_` variable it inherits, as from a rebase or a hook, and returns typed errors (with `stopWhen`, in a session of its own, stopped with all it started when the signal fires; with `readUpTo`, stopped once that much of its output has come; with `tooMuchPast`, stopped once more than that much has come, letting go of it and saying how much, as a diff past its limit is; with `enough`, stopped once it says so of the output so far, keeping none of it with `discardOutput`, and with `timeLimitMs`, once that long has passed, each giving what came, marked `stopped`; with `acceptExit`, the exit codes besides 0 that are an answer, as 1 is for `merge-tree` with conflicts, giving the output with the code; with `stderrNamesPaths`, its error output decoded by the rule for paths, `decodePathBytes`, as for the files `git add` refused); everything that calls git goes through it, its first run checks that git is new enough, and `gitProcessesStarted` counts the processes it has started, for tests that hold a read to a number of them. `alternates.ts` lets one command read another repository's objects read-only, as git's alternates, quoted so any path survives. `read-diff.ts` reads the diff between two trees with the one fixed diff command, run in an empty repository that borrows the reviewed one's objects, so none of its config or attributes apply; for a partial clone it carries over only the promisor remote's settings, so missing blobs are fetched on demand. It reads at most `MOST_DIFF_BYTES` (256 MiB, `core/diff/diff-too-large.ts`) of git's output, stopping git past it with `DiffTooLarge`, whose message says to review a smaller part, or, where it compared two versions of a Delve, for an update, the changes since or a thread's change, `ComparisonTooLarge`, whose message says so in that place and that the Delve's own diff can still be read; the report service takes a smaller limit as an option (`mostDiffBytes`, as the daemon does), for tests. |
| `src/lib/server/store/` | The snapshot store (DESIGN 3.2), imported from `#lib/server/store/index.ts`: one bare git repository per reviewed repository at `<data directory>/stores/<store id>.git`, made atomically on first use (`ensureStore`); the data directory is a parameter everywhere, and `machineDataDirectory` gives this machine's default from the pure rule in `src/lib/core/data-directory.ts`. A snapshot is a base and a head tree pinned by one ref, `refs/diff-delver/snapshots/<id>`, pointing at a tree that holds both. `takeSnapshot` takes the new snapshot's id from the caller's `IdSource`, lets a source write its trees into the store, copies in the objects it still lacks from the source's object directory (borrowed read-only, never visible while git writes, because git touches an existing object it is asked to write) and pins them. What its objects take on disk (`disk-usage.ts`: each Delve's own and shared figures (`delveDiskUsage`), from `git rev-list --objects --no-object-names --missing=allow-any` for each Delve's snapshots and one `git cat-file --batch-check` for every object listed, read as they come and held once with the Delves that reach each (`DelveReach` in `core/disk-usage/delve-sizes.ts`), or, for a Delve alone in its store, git's own sum, `git rev-list --disk-usage`; and the store's whole size, by `git count-objects`; each stopped when its signal fires), for each Delve's figures. Each read of a file, by its path in a tree or a blob by its id, is one `git cat-file --batch` call, its entry and as much of its bytes as the read wants, git stopped once those have come, so a file too large to read costs its header alone and a file's lines are counted (`snapshotLineCountWithin`, for a part's unchanged lines after its last hunk) without keeping it; and `openStore` keeps each store it read, given again with no git while its config file is the same, unchanged, as `openSnapshot` keeps the trees of each snapshot it opened in that store (`opened-snapshots.ts`) until `deleteSnapshot` deletes it or `collectGarbage` collects the store, so opening a Delve's snapshot again runs no git. Searching a tree for plain text with `git grep` (`grepSnapshot`, stopped at a count of lines, a size of output or a time limit, with what it found by then), reading the diff, files, the start of a file without the rest (`readSnapshotFileStart`), whether a file has a line, its lines counted as they come and only that far, none of them kept, so placing a comment, a flag or a question on lines of a file of any size is cheap and never refused for its size (`snapshotLinesReach`, by `LineTally` in `core/file-text.ts`, which counts as `linesOf` does however the bytes are chunked), the sizes of blobs in one call (`readBlobSizes`, for a diff's binary files), its start alone (`readBlobStart`, for an image's earlier side in the changes since), a blob by its id within a size, or that it is too large or gone (`readBlobWithin`, for the earlier side's colours in the changes since), lines, a tree's paths, the diff between any two trees of the store (`readTreeDiff`, limited, when given paths, to the files either of whose paths is one of them, by a pathspec for each, `grepPathspec`, or, past `MOST_DIFF_PATHSPEC_CHARACTERS`, by reading it whole and holding it to them; `readTreeDiffHeld` for a caller that holds the store; and `readTreeDiffAround`, which an update reads between two versions' heads and bases for the files of the two versions' diffs, and thread following for the threads' files, each file as the whole trees' diff has it, paired as it pairs them, whatever git would find among those files alone, as past its rename limit: the whole diff's listing alone, `--raw` with no patches, says how each changed, then each listed file's patch is read from the two sides it names, put under a name of its own in two trees made for the purpose and diffed with renames off (`readListedFilesDirect` in `git/read-diff.ts`, by `core/diff/listed-pairs.ts`), so the whole diff's patches are never read), one tree's change applied to another in the store (`mergeTrees`, in `merge-trees.ts`: `git merge-tree --write-tree --merge-base=<tree>`, which takes trees on git 2.45 too, with no attributes, writing the merged tree's objects into the store alone, which collection keeps for the grace period, with the paths that conflicted), whether one commit is in another's history, with a repository's objects borrowed read-only (`ancestryIn`) and the `linguist-generated` marks needs only the store. Every use holds the store shared and `collectGarbage` holds it exclusively (`store-lock.ts`), a lock within one process; `collectGarbage` first deletes every ref under `FETCHING_REFS`, which only a fetch stopped midway can have left, since one may point at a commit whose history was only borrowed and git could not walk it, and keeps unreferenced objects for an hour (`GRACE_PERIOD`), so a snapshot another process is taking keeps its objects, and git's atomic writes cover the rest. Folders a crash leaves behind (a store being made, a private index copy, a pull request's download under way, which tidying also sweeps) are removed after the same hour (`stale-folders.ts`). |
| `src/lib/server/sources/git/` | Local git sources (DESIGN 3.1), imported from `#lib/server/sources/git/index.ts`. `locateRepository` finds the repository a directory is in; its store is named by its common git directory with links resolved, and its object format, so subdirectories, symbolic links and linked worktrees share one store. `snapshotGitSource` turns a working tree, the index, a commit or a range into a snapshot without writing to the repository: commits are copied in read-only, and the working tree and index are written into the store with `git add --all` and `git write-tree` against a private copy of the index (`scratch-index.ts`), with the store as git's only object directory. `sourceIdentity` is the cheap check for change, `sourceHasChanges` the cheap check that a source can be read and has something to review, `commitsSince` tells which commits were made on top of the one uncommitted changes were made on, `readCommitRun` reads what a run of commits, or one commit, is made of for its title, or finds that two commit ids are not a run (`commit-run.ts`), and `suggestSource` decides what the no-argument start opens: uncommitted changes, else the branch compared with the main branch, else the start page's choice or the reason there is nothing, each candidate described in plain words with its size. Commands in the reviewed repository go through `gitIn`, which uses the reviewer's git config and never lets git fetch a missing object into a partial clone; tests pass their own config with `RepositoryOptions.gitEnv`. For the choose page, `history.ts` lists the branches (local ones, remote-tracking ones with no local branch of the same name, and the main branch itself, which alone is marked as the main branch, with how far each is from it, bounded to `BRANCHES_SHOWN` and found by name), a branch's first-parent commits a page of `COMMITS_PER_PAGE` at a time with each one's size from the same `git log`, the lines of files whose paths say they are tests counted apart, and its binary files with their sizes as a Delve counts them, from that `git log`'s blobs and one `cat-file --batch-check` for the whole page, with no attributes read (`ignoringAttributes`), so a file marked `-diff` counts by its lines as in a Delve, never downloading a blob a partial clone lacks, and leaving the binary files unsaid when a size cannot be read (every commit git lists is a row, one whose date cannot be read too; a page says whether the next starts on the main branch, and one that does is listed without walking the main branch down to it), the remote-tracking branches alone, the size of a run, and when the repository last fetched (`FETCH_HEAD`'s time, or a fetch or clone in a remote branch's reflog); `check-remote.ts` asks a remote what its branches are at with `git ls-remote`, only when a person asks, never prompting (no terminal, an askpass that refuses, ssh in batch mode) and stopped after `REMOTE_CHECK_SECONDS`. `history-scale.test.ts` measures what the choose page asks of the report service on 100,000 commits and 3,000 branches: only the list of branches measures every branch, and a page of commits finds the main branch alone. The source spec and its plain-words descriptions are pure, in `src/lib/core/sources/`, as is reading why `git add` left a file out (`git-add-refusal.ts`). |
| `tests/support/` | Shared test helpers, each saying in its header what it is for. Start from `journey.ts`, the journey helper (a journey gets only its `Journey`, never a Playwright page or locator, and lint keeps it so), `journey-world.ts`, a journey's daemon and repositories, and, for integration tests, `daemons.ts` and `fixture-repos.ts`; the stand-ins for GitHub, Tailscale and systemd are here too. The `*.spec.ts` files are browser tests that run with the journeys. |
| `tests/agent-trials/` | The agent trials (see [Agent trials](#agent-trials)), with their results in its README. `run.ts` is `pnpm trials:run`: it builds the fixture outside this repository, starts a daemon in the harness's own process (`trial-world.ts`: the fixtures, the trials' fixed clock and sequential ids, and every report's final sorting written out), gives the agent a home folder of its own, and runs it with our MCP server behind `proxy.ts`, which logs every message both ways; `agent-cli.ts` is what each CLI is given (its arguments, settings and login) and how it is run and stopped, tested without a session by `agent-cli.test.ts`, and `run.test.ts` runs the harness with stand-ins for the CLI and its login. `recording.ts` is a recording's schema, how temporary folders, the port, entry codes, the home folder and the user name become placeholders, and what the skill forbids that a recording can show. `replay.ts` sends a recording's calls again; `replay.test.ts` replays every recording in `recordings/` through the real shim and scans them for personal data, and `skill.test.ts` checks the skill and the plugin. The agent's own transcripts go to the ignored `transcripts/`. |
| `plugins/claude-code/` | The Claude Code plugin, not installable yet (no marketplace, and no release for its server address to find): its manifest, an `.mcp.json` that runs `diff-delver mcp` from the newest release, and the skill, `skills/diff-delver/SKILL.md` (DESIGN 7.3), the one copy of it, which `skills/diff-delver` links to. |
| `scripts/verify.ts` | The `pnpm verify` runner. |
| `scripts/push-check.ts`, `commit-identity.ts`, `.githooks/pre-push` | `pnpm push:check`: which commits about to be pushed were made by an address not on the allow-list in `issue-tracker-identity.ts`, the same list the beads scan uses, with any address in a subject hidden (`commit-identity.ts`), and the opt-in hook that runs it before `git push`. Tested by `commit-identity.test.ts`. |
| `src/app.css` | The design scale and the shared styles. See [Design scale](#design-scale). |
| `scripts/design-scale.test.ts` | Holds every style to the [design scale](#design-scale). |
| `scripts/documents.test.ts` | Holds the documents to what they point at: every link from `README.md`, `docs/` and `tests/agent-trials/README.md` to a file or a heading finds one, and every picture in the README is a journey screenshot with both themes. |
| `scripts/release-package.ts`, `release-check.ts`, `release-preflight.ts`, `third-party-notices.ts`, `bundled-packages.ts` | Releasing (see [Releasing](#releasing)): `pnpm release:package` and `pnpm release:check`, and the release workflow's checks of what the person typed, run first and again just before the release, against the tags and releases `release-names.sh` lists. `release.test.ts` packs the build `pnpm verify` made, twice, into the same bytes, checks that it carries the licence of every font file in it and the notices of the packages it bundles, every package a source map of the build names among them, and each grammar bundled with its source and the text of its licence, and checks it, offline, and `third-party-notices.test.ts` reads small samples of Shiki's grammar files and tm-grammars' NOTICE, which a change in either's form stops; `release-workflow.test.ts` holds the workflow to its rules and runs the checks. The release version (`src/lib/core/release-version.tiny.ts`) is three whole numbers with a `v` tag, and which of a running daemon and the command is newer, and what the command says when it replaced an older one or uses a newer one, with how to upgrade, is `src/lib/core/cli/replaced-daemon.ts`. |
| `scripts/test-environment.ts` | What every test runs with, set by the Vitest and Playwright configs in the process that starts the workers (`prepareTestEnvironment`): `DIFF_DELVER_NO_SERVICE`, so nothing a test runs starts a daemon as a systemd user service, none of diff delver's own variables that choose an instance or data folder or are a service's (`SELECTION_VARIABLES`), so a developer's shell runs the tests as CI does, and none of the variables git gives the commands a rebase's `--exec` or a hook runs that choose a repository, its index or its config (`git rev-parse --local-env-vars`, every `GIT_CONFIG…` but `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM` and `GIT_CONFIG_NOSYSTEM`, which keep git from the machine's settings, and a few more), so no git a test runs writes into the repository the tests were run from. `test-environment.test.ts` checks them, loading each config under such variables. |
| `scripts/test-time-limits.ts` | Each type of test's time guidance and its hang timeout, the only time limit that fails a test, and the hang timeouts of waits within a test: a journey's `expect` and an integration test's `expect.poll` (`VITEST_POLL_HANG_TIMEOUT`), whose own defaults, of a few seconds or one, a busy machine can reach with nothing wrong. The Vitest and Playwright configs and `pnpm verify` read it. |
| `scripts/journeys.ts` | `pnpm journeys:update`, `pnpm journeys:repeat`, and the check `pnpm verify` runs after the journeys for committed screenshots no step produces. `journey-screenshots.ts` names the images and finds stale ones; `png-pixels.ts` compares two images pixel for pixel; `woff-to-sfnt.ts` unpacks a WOFF font. |
| `scripts/test-timings.ts` | Reads the test reports and works out which tests went over their guidance, for `pnpm verify`; `test-notices.ts` reads the notices tests recorded. |
| `scripts/eslint-journey-rules.ts` | What lint forbids in journey files: Playwright's other fixtures, the methods that run code in the page or change it without input, direct input other than the helper's keys on `journey` and on another device's `device`, and dynamic property access. |
| `scripts/eslint-core-purity.ts` | The lint rule `core/purity`, for what core may not touch that the built-in rules cannot see: `Date` other than `Date.UTC` and `new Date(value)`, `Temporal.Now`, `Intl`, `Reflect.construct`, `import.meta` and locale- or timezone-dependent methods. Tested by `scripts/core-purity-rule.test.ts`. |
| `scripts/capture-diff-fixtures.ts` | The `pnpm fixtures:capture` script. `capture-old-database.ts` is `pnpm fixtures:old-database`'s, and `mcp-surface.ts` `pnpm mcp:surface`'s. |
| `scripts/bd.ts` | The `pnpm bd` wrapper. `bd-push.ts` decides which commands are checked first, when a push is tried again and what a finding says; `private-data-scan.ts` finds personal and sensitive data in the issue data; `issue-tracker-identity.ts` holds the agent identity and the email allow-list. |
| `scripts/ci-commits.sh`, `ci-install-jj.sh` | `ci-commits.sh` lists the commits a push must verify, for CI, and splits them into jobs, each with a time limit of 30 minutes a commit, there only so that a run that hangs fails. Tested by `scripts/ci-commits.test.ts`, in the `integration` project. `ci-install-jj.sh` installs one release of jj, checked by its SHA-256, before every CI job that runs `pnpm verify`, since GitHub's runners have none and the tests of the jj source need it; `scripts/release-workflow.test.ts` holds both workflows to that. |
| `.github/workflows/verify.yml` | CI: `pnpm verify` on every commit of every push to `main`, including every rewritten commit of a force push. |
| `.github/workflows/release.yml` | The release, started only by hand: checks, `pnpm verify`, packing and trying the package, then the GitHub release. See [Releasing](#releasing). |
| `.beads/` | The beads issue tracker's settings. The issue database itself is not in git; it syncs through `pnpm bd push` and `pnpm bd dolt pull`. After cloning, `pnpm bd bootstrap` fetches it. `private-terms.txt`, if you make one, is ignored by git. |

**Tiny-type files.** A tiny type and its parse function live in their own file
named `<name>.tiny.ts` under `src/lib/core/`, for example `line-number.tiny.ts`.
Those are the only files where lint allows a type assertion (`as`) or a type
predicate (`v is T`, `asserts v is T`), since either can forge a tiny type. The
`Tiny` brand itself is in `src/lib/core/tiny.ts` and `Result` in
`src/lib/core/result.ts`.
Comments cannot switch lint rules off (`noInlineConfig`); fix the code instead.

A reply to a thread of an earlier review is a draft comment that names its thread (`reply_to`), drawn with the thread and not among the lines; a thread the draft resolves or opens again is a row of `draft_resolutions`, and finishing records both with the review (`review_comments.reply_to`, `review_resolutions`) and starts a thread for each other comment and flag (`threads`).

Draft comments, and flags, which are draft comments of kind `flag` with words
that may be none, go through the viewer's `comments` HTTP routes and the report
service: the whole draft with the daemon's time, saving a comment, and, at
`comments/[comment]`, changing one's words or deleting it. Each row belongs to
the revision that supplied its snapshot, with the path bytes, side and line
range in that tree, when it was written and when its words last changed. Its
lines never change; its words can. A comment's id is never given to another
once it is deleted (the table's ids only count up), and each comment counts how
many times its words were changed. The service checks the current version
again in the transaction that saves the comment, and changes or deletes one
only from a page that shows the Delve's current version, whichever version the
comment's lines are in, and that sends the count it read, so a page that is
behind, or that another tab got ahead of, changes nothing, keeps what was
typed and says why. The draft's overall review is one row per Delve in
`draft_summaries`, its words exactly as typed (only white space is stored as
none), read with the comments and saved at `overall` on the count of changes
the page read; the count is never reset, so emptying it, as finishing does,
counts too. A finished review keeps the words it was finished with
(`reviews.summary`). Every comment route requires a review session cookie. The command's bearer token can issue
a review entry code. MCP uses a separate bearer token, and the addresses in its
answers carry entry codes that open the viewer with a separate cookie, which
cannot read or write drafts. A window the daemon opens itself carries a review
code of the daemon's own making (`openForReview` in `daemon.ts`): for an
agent's new report, where the tool names the page and is never given the
address, and when a page whose browser may only read asks for one
(`api/review-window`, `ReviewAccess.svelte`), which is told only whether a
browser could be asked. The page asks again whether its browser may write
whenever the person comes back to it (`app:review-access`, the layout's
load), so it turns comments on without a reload. The review cookie is named
by the data folder's id, not the port, and holds the data folder's token
(`browser-access.ts`), so it outlasts a daemon; the view cookie is one
daemon's. A cross-site link commits a local
page before opening the Delve, so the browser sends its Strict cookies on the
clean URL. The same review grant protects Delve deletion. The open Delve page
keeps unsaved comments across viewer replacement, and puts off a regroup
while the reviewer is taking lines or typing in a box among the lines, which
it would draw again under them. Gutter movement uses the logical rows of the
chosen layout and draws the destination chunk when needed. A comment's words
are kept exactly as typed and drawn as plain text with their line breaks and
tabs, never as markup, with each character that cannot be seen, or turns text
round, written as its escape, as in code and paths. The box sets no limit on
its field, which would cut a long paste short without a word: it says how far
over the words are, and will not save them. What is
typed and not saved stays in the tab's memory and is put in no storage. Only
loading the document again or closing the tab would lose it, and then the
browser asks first, on whichever of diff delver's pages the tab is.

## Running diff delver while developing it

Several diff delvers can run on one machine, each an instance with its own data
folder, daemon, port and cookies (DESIGN 3.3). A build made in a linked git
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
  a series of small commits on `main`.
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

1. On GitHub, open **Actions**, choose **Release**, then **Run workflow**. Leave
   **Use workflow from** on `main`: any other branch is refused.
2. Type the **version**, three whole numbers with no `v`, after the newest release
   (`0.2.0`), and the **commit** you mean to release: at least the first 7
   characters of its id, from `main`'s history. If `main` has moved on since you
   looked, the release stops.
3. It checks what you typed and that no tag or release of that version exists; runs
   `pnpm verify` on the commit; builds it with the version written in, packs it and
   installs and runs the packed package (`pnpm release:package`, `pnpm
   release:check`); checks what you typed again, in case another release was made
   meanwhile; and only then makes the release `v<version>` on that commit, with the
   tarball, its checksum and notes that say how to run it. A refusal, or a failure
   before the step **Create the release**, says what is wrong, and nothing is
   released. It takes around twenty minutes, most of it the tests; the run's page shows
   each job as it goes.
   If the last job fails once it has begun creating the release, the release or its
   tag may already exist, and the run says so: open the release's page, keep the
   release if it is whole (its notes and both files), and otherwise delete both the
   release and its tag on GitHub and start the workflow again.
4. Afterwards, open the release's page and check its notes and its two files; then, in
   a repository with changes, run the command under [Use it](../README.md#use-it) after deleting
   npx's copies (see [Upgrading](../README.md#upgrading)), and check `--version` shows the new
   version.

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

export type ReportId   = Tiny<string, "ReportId">;
export type ReviewNo   = Tiny<number, "ReviewNo">;     // 1, 2, 3 within a report
export type TreeId     = Tiny<string, "TreeId">;       // git tree hash
export type RepoPath   = Tiny<string, "RepoPath">;     // path inside a tree
export type LineNumber = Tiny<number, "LineNumber">;   // 1-based
export type ByteSize   = Tiny<number, "ByteSize">;
export type AgentMarkdown = Tiny<string, "AgentMarkdown">; // unsanitised
export type SafeHtml      = Tiny<string, "SafeHtml">;      // sanitised, renderable

export function parseLineNumber(n: number): Result<LineNumber, InvalidLineNumber>;
```

- A tiny type is made only by its parse function, which checks the value. Code
  that holds a `LineNumber` knows it is a positive integer.
- Parsing happens once, at the edge: MCP tool input, HTTP request, database row,
  git output, CLI argument.
- Compound values are small read-only objects built from tiny types: `LineRange`,
  `Anchor`, `SliceKey`, `SnapshotRef`.
- The types carry the safety rules. Agent text is `AgentMarkdown` and can only
  reach the page by passing through the sanitiser, which returns `SafeHtml`.
  A `Side` is `"old" | "new"`, never a boolean.
- `TextForAgent` and `ReviewerMessage` are labels, not checked values: any code
  may make one, and the type only records who the text is for. `GitStderr` is a
  label too, and lint lets only `run-git.ts` (and tests) make one.

Expected to exist from the start: ids for report, revision, snapshot, review,
section, thread, message and request; `TreeId`, `BlobId`, `CommitId`; `RepoPath`,
`Side`, `LineNumber`, `HunkId`; `Role`, `Bucket`; `ByteSize`, `Timestamp`;
`AgentMarkdown`, `HumanMarkdown`, `SafeHtml`; `DaemonToken`.

## Strong typing

- TypeScript `strict`, plus `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`. No `any`. No `!`. `as` is allowed only inside a
  tiny type's parse function.
- One schema per boundary, written once with Zod, and the static type is inferred
  from it. The same schema validates an MCP tool's input and produces
  the tool's published JSON schema.
- Variants are discriminated unions: `SourceSpec`, `Bucket`, `ThreadKind`,
  `RequestKind`, `ReportEvent`. Every `switch` over one is exhaustive, enforced
  with a `never` check.
- Expected failures are values, not exceptions: `Result<T, E>` with a typed error
  union such as `SourceNotFound | NotARepository | AuthRequired`.
- Every error variant must map to a message for the reviewer: what happened and
  what to do next. The mapping is an exhaustive `switch`, so adding an error
  without writing its message does not compile.
- Database rows are parsed into domain types by one module per table. Nothing else
  sees a raw row.
- The UI and the server share one typed API client. A route's response type is the
  type the page receives.

## Testing

**Journeys.** The design lists the
[user journeys](DESIGN.md#10-user-journeys). Each one has one end-to-end test
with the same name. A feature is done when its journey passes. New behaviour starts
with a new or changed journey.

**Real tests.** Tests use the real thing wherever it can run on a developer's
machine.

| Real | How |
|---|---|
| git and jj | Fixture builders run the actual commands to create repositories in temporary directories. |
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

The viewer takes the agent's overview and section summaries from the frame of
the version on screen. `src/lib/ui/viewer/agent-markdown.ts` renders Markdown
with raw HTML escaped and link and image destinations discarded, so agent prose
cannot make browser requests. The shop trial opens the report before sorting
and checks that the same page shows the agent's writing when it arrives.

The viewer checks a stamp for the pinned revision before fetching a frame.
Settings and writes to other Delves on the same connection leave the stamp alone.
An external SQLite write invalidates it conservatively. Slice and group ticks
compare the frame's sorting stamp inside the write transaction. Part reads and
search use a separate assignment stamp, checked in the same read transaction as
the rows they use. Editing a summary keeps loaded parts. Regrouping loads them
again, keeping the viewport and keyboard focus by their respective places.
The part the reader was in goes back to its offset once it and the open parts
near the screen have their lines, so their loading placeholders, shorter than
what replaces them, do not move it; if the reader was inside an open large
part, the viewport waits for its replacement's chunk placeholders. A regroup
that comes before that is done keeps the place still being restored. Reader
input or another handover cancels that restoration.

A Delve's page loaded again, by a reload, such as the one it offers when the
daemon was replaced, or by Back or Forward from another page, goes back to the
file and line the reader was on. The page records it by the bookmark's rule
(`placeOnScreen` in `place-keeping.svelte.ts`, `bookmark.ts`) with the tab's
history entry, through SvelteKit's `snapshot`, which keeps it in session
storage across a reload. It opens at its top and returns to that line as
Return to bookmark does (`returnTo`), waiting for the lines it needs, but
quietly and without taking the keyboard; the browser's return to the old
offset would land on parts still arriving. The reader's input stops it. A link opens the page at its top, and a
page given back its own place, as by Back from the file reader, stays where it
is. `tests/support/reading-place.spec.ts` checks it.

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
`label`, fields, dialogs, quiet links, the `chevron` and the focus ring. A component's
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
way: left automatic, letters 0.06em closer on a narrow window and as the typeface
draws them on a wide one. Paths, commands, keys and sizes keep the typeface's own
spacing.

`scripts/design-scale.test.ts` fails, naming the file and line, on a literal size,
weight, corner, space or colour outside the tokens; the few allowed, such as a
hairline, are listed at its top with why. It also checks that text keeps a contrast
of 4.5 to 1 in both themes on the grounds it lists.

## Checking the experience

**Open file** uses the pinned revision’s trees. The daemon matches names from
the head tree and includes deleted files from the base. The file route returns
at most 200 lines per request and the colours route can colour an exact path on
either side. The reader uses a shallow history entry so Back restores the Delve
and its current place. Forward reads the revision in the file address. A jump
from that reader opens the matching revision of the diff if it differs from
the one already on screen.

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
- **Speed has budgets**, measured on a large fixture diff: time to first readable
  content, and time to move to the next file. Like test times, they are guidance:
  going over one is reported as a warning in `pnpm verify`, not a failure, because
  a slow or busy machine must not fail a correct commit.
- **Each build step ends with a cold walkthrough.** Someone who has not used that
  step's features tries its journeys without help. Whatever they stumble on is
  fixed or cut before the next step starts.
- **Every journey step has a committed screenshot.** Each step of a journey saves
  a named screenshot into the repository, so the interface can be inspected
  without running it and a change to it shows up as a changed image in the
  commit. `pnpm verify` fails when a step no longer matches its image; a commit
  that changes the interface regenerates the images it affects.
- **Journeys are deterministic.** The same commit produces the same screenshots
  on every run and every machine of the reference platform. What could vary is
  fixed at its source, never masked or tolerated: fonts are bundled with the app,
  the viewport, locale, timezone and colour scheme are set, animations are off,
  and time, ids and fixture dates are supplied by the test.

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
