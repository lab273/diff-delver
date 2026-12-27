# diff delver

Review code changes faster, and miss less. diff delver shows a git diff in your
browser sorted into sections, each with one purpose, in the order they
are best read. A coding agent does the sorting and explains each section. You do
the reviewing: read, tick off what you have reviewed, comment, and hand the review
back to your agent.

Everything you do is saved in a **Delve**: the diff, its sections and how far you
got, kept on your machine.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/trial-shop-codex.01.sections-in-reading-order.dark.png">
  <img src="tests/journeys/screenshots/trial-shop-codex.01.sections-in-reading-order.light.png" alt="A Delve sorted by an agent: its overview, then named sections in reading order, each with a summary, its files' changes and a tick box to mark each reviewed" width="800">
</picture>

> **Status: early build.** It runs on Linux, with experimental macOS support. See
> [What works today](#what-works-today).

The pictures on this page are taken by the project's own tests, so they show the
current build. The website, <https://lab273.github.io/diff-delver/>, says in one page
what diff delver is and how it differs from other review tools.

## Quick start

You need Linux or macOS, [Node](https://nodejs.org) 26 or newer, and git.

1. In a git repository with changes, run:

   ```
   npx https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz
   ```

   npx asks once whether to install it (about 2 MB). Your changes open in your
   browser.

2. Connect your coding agents, once:

   ```
   npx --yes https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz setup
   ```

   This finds Claude Code and Codex and gives each diff delver's MCP server and its
   skill.

3. Start your agent in the repository and ask, in your own words:

   ```
   Sort my changes for review with diff delver.
   ```

   The sections appear on the page as the agent makes them.

## Why diff delver

A large diff is hard to review well. Files come in alphabetical order, unrelated
changes sit side by side, and it is easy to lose your place or skim past a line.
diff delver is built so that you can review properly in less time.

**One change at a time, even inside a file.** A file often holds more than one
change: a new feature and a fix, say. The agent can split a file's changes across
sections, line by line, so a section can hold all of one change, from every file it touches. You review one idea
at a time instead of one file at a time, and tick each part off on its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/trial-shop-codex.02.a-section-with-part-of-a-file.dark.png">
  <img src="tests/journeys/screenshots/trial-shop-codex.02.a-section-with-part-of-a-file.light.png" alt="A section, Apply a percentage discount to the cart subtotal, holding the changes to cart.ts and part 2 of 2 of pricing.ts; pricing.ts says it is also in the section Round item prices up to five cents, where its other changed lines are shown" width="800">
</picture>

**The agent sorts; git owns the diff.** diff delver reads the diff from git
itself. The agent sorts and explains, but never sends code: it names sections and
says which lines go in each, so it cannot change, hide or invent the code you are
shown.

**Every changed line is accounted for.** Each one is in a section, set aside as
not needing review with the reason (a lockfile, say), or listed under **Not sorted
yet**. Nothing slips through because the agent skipped it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/trial-shop-codex.03.what-was-ignored.dark.png">
  <img src="tests/journeys/screenshots/trial-shop-codex.03.what-was-ignored.light.png" alt="The end of a sorted Delve: the last sections with their agent summaries, then Ignored, holding package-lock.json marked Lockfile and not counted" width="800">
</picture>

**Your ticks survive updates.** When the code changes, the page offers **Update** (running the
command again does too) and keeps your sections and ticks. A tick comes off only where its lines,
or lines close to them, changed, and the page says why. You do not re-read what has not changed, and you can see what is left.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j8-the-diff-changes-mid-review.03.updated-new-lines-marked-and-a-tick-taken-off.dark.png">
  <img src="tests/journeys/screenshots/j8-the-diff-changes-mid-review.03.updated-new-lines-marked-and-a-tick-taken-off.light.png" alt="A Delve updated to version 2: 7 of 9 ticked changes are still ticked, a file's new lines are marked new, and a note says two ticks were taken off because lines close to them changed" width="800">
</picture>

**See only what changed since your last review.** After new commits or a rebase,
press `C` to see just what the author changed since then, with the rebase's own
changes folded away. Your earlier comments follow their lines into each new version,
as open, changed since, or resolved, and you can reply to or resolve them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j25-what-changed-since-my-review.02.the-changes-since-review-1-the-comment-beside-its-answer.dark.png">
  <img src="tests/journeys/screenshots/j25-what-changed-since-my-review.02.the-changes-since-review-1-the-comment-beside-its-answer.light.png" alt="Changes since review 1, after a rebase onto main: one changed line, with the comment from review 1 beside it marked Code changed since, and Reply and Resolve buttons" width="800">
</picture>

**Ask the agent about the code, from the page.** Press a line's number and
choose **Ask** (or press `q` on it) to ask about those lines, their file or their section. The answer
appears beside them, with the code it points at.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j7-ask-for-more-context.03.the-agent-s-answer-with-its-code.dark.png">
  <img src="tests/journeys/screenshots/j7-ask-for-more-context.03.the-agent-s-answer-with-its-code.light.png" alt="A question for the agent under a line of a Delve, answered, with the two excerpts of code the agent pointed at" width="800">
</picture>

**Agent notes, kept apart from your review.** The agent can point at lines it
thinks you should look at: a possible bug, a risk, a question. A note goes in your
review only if you promote it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j14-agent-notes.01.agent-notes-at-their-lines.dark.png">
  <img src="tests/journeys/screenshots/j14-agent-notes.01.agent-notes-at-their-lines.light.png" alt="An agent note labelled Question under changed lines of cart.ts, asking whether the discount applies before rounding, with Promote to review and Dismiss" width="800">
</picture>

**Review GitHub pull requests.** Open a pull request from a clone of its
repository. New pushes become the Delve's next version, and finishing posts your
review to GitHub as one review: a comment, an approval, a request for changes or a
draft.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j11-review-a-github-pr.05.finishing-offers-to-post-to-github.dark.png">
  <img src="tests/journeys/screenshots/j11-review-a-github-pr.05.finishing-offers-to-post-to-github.light.png" alt="Finishing the review of pull request 7: an overall review and one comment, with a choice to post as Comment, Approve or Request changes, a box to post as a draft, and Finish and post to GitHub" width="800">
</picture>

**Markdown rendered, as GitHub shows it.** Press `m` to read a changed Markdown
file rendered, with the repository's pictures, added blocks marked, the words a
block changed marked, and removed ones struck through. Each block leads back to its
source lines, and says when a comment or a note is on them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j32-rendered-markdown.02.the-readme-rendered.dark.png">
  <img src="tests/journeys/screenshots/j32-rendered-markdown.02.the-readme-rendered.light.png" alt="A changed README drawn rendered: headings, a picture from the repository, a link and a list, with green bars beside added blocks, the words a heading, a paragraph and a list item changed marked, and a removed section struck through on red" width="800">
</picture>

**Changed images as pictures.** Compare PNG, JPEG, GIF, WebP, SVG and static
Android or Compose vector drawables
side by side, with a slider, in onion skin, or with the changed pixels marked
(`i` switches).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j13-visual-changes.04.comparing-pixel-by-pixel.dark.png">
  <img src="tests/journeys/screenshots/j13-visual-changes.04.comparing-pixel-by-pixel.light.png" alt="Two changed PNG images compared by pixel difference: each with its size before and after, how many pixels changed, and the changed pixels in magenta" width="800">
</picture>

**Review on your phone, or another computer.** The page works at phone width. With
`--tailscale`, your other devices on your [Tailscale](https://tailscale.com)
network can open your Delves too. On macOS, sign in with the standalone
Tailscale app in Applications. diff delver uses the app’s built-in command
if there’s no `tailscale` on your path.

**Install as an app.** Open the local or Tailscale address and choose **Install app**
in your browser, or **Share → Add to Home Screen** in Safari on iPhone or iPad.
The app opens your list of Delves. Keep diff delver running and reachable.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j23-review-on-a-phone.01.the-diff-on-a-phone.dark.png">
  <img src="tests/journeys/screenshots/j23-review-on-a-phone.01.the-diff-on-a-phone.light.png" alt="A Delve at a phone's width: the bar, Sections and progress, Your review with Start reviewing, and two files' changes" width="320">
</picture>

**Local, and hands off your repository.** Your Delves are kept on your machine. diff
delver never writes to the repository you review.

**Keyboard first.** Every action has a button and most have a key. `?` lists them.

## Use it

The examples below write `diff-delver` for short. Use the `npx` command from the
[quick start](#quick-start) in its place, or [install it](#upgrading) to get a real
`diff-delver` command.

### Review your changes

Run `diff-delver` in a git repository. It opens your uncommitted changes; if there
are none, your branch compared with the main branch; and if more than one choice is
likely, it asks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="tests/journeys/screenshots/j0-first-run.02.the-uncommitted-changes.dark.png">
  <img src="tests/journeys/screenshots/j0-first-run.02.the-uncommitted-changes.light.png" alt="Uncommitted changes opened in diff delver before any agent has sorted them: the files to review are listed under Not sorted yet, and the lockfile is set aside as Ignored" width="800">
</picture>

On the page:

| To | Do this |
|---|---|
| Move to the next thing you have not read | `n`, or the green button |
| Tick a file as reviewed and move on | `r` ticks it and moves on; its **Reviewed** box only ticks it; a section's **All reviewed** ticks it all |
| Comment on lines, or flag them to look at again | Click `+` to start typing or choose **Flag** or **Ask**. Use `c` or `f` on a line; drag or hold Shift for several lines |
| Go to the next flag, or the next earlier comment still open | `F`, `p` |
| Show one column or side by side | `s` |
| Hide changes that only change white space | `w` |
| Put tests apart, after the sections | `T` |
| Search the diff, or the whole repository | `/` |
| Open any file of this version, before or after the change | `t` |
| Write your overall review | `v`, or **Your review** at the foot of the page |
| See every key | `?` |

Line comments autosave privately as you type. **Save comment** adds the words to
your review. If the connection drops, keep the tab open. The bar at the bottom
counts pending actions and lets you retry before the next automatic attempt.

Comments and flags are private drafts until you finish. **Finish and copy** puts
the review on the clipboard, written for an agent, with the code each comment is
on. Paste it to your agent, or ask your agent to act on your review in diff delver:
it reads the same text.

**diff delver**, at the top of every page, goes to **Your Delves**: every Delve
you have opened, with how far you got. Delete the ones you are done with there. On
a Delve, its title (`d`) lists the others, and offers **Choose commits or a
branch** to open something new in the same repository.

### Choose what to review

| Command | Opens |
|---|---|
| `diff-delver` | The changes you most likely want: uncommitted changes, or your branch compared with the main branch |
| `diff-delver open working-tree` | Your uncommitted changes |
| `diff-delver open staged` | Only what you have staged |
| `diff-delver open HEAD` | One commit; a commit id such as `abc1234` works too |
| `diff-delver open main...feature-x` | One branch compared with another |
| `diff-delver open https://github.com/owner/repo/pull/123` | A pull request on GitHub, run in a clone of its repository |
| `diff-delver choose` | A page of your branches, your commits and, for a repository on GitHub, its open pull requests |

On the choose page, pick a branch, then tick two commits to review them and every
commit between, or review the whole branch. Each commit shows its size and when it
was made. You can see when your copy last fetched, and check whether the remote has
new commits.

### Have a coding agent sort the diff

diff delver includes an MCP server that a coding agent starts, and a skill: one
file of advice on sorting a diff for a reviewer. `setup`, in the
[quick start](#quick-start), connects Claude Code and Codex to both and says what it
did. `setup --undo` takes them out again.

For another agent, add an MCP server that runs
`npx --yes https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz mcp`,
and give it [`SKILL.md`](plugins/claude-code/skills/diff-delver/SKILL.md) as a
file.

A Delve that is not sorted yet shows these steps too: press **Have an agent sort
this** for the commands and a sentence to paste that names that Delve.

- The MCP server uses the same data folder as the command. Add `--no-open` after
  `mcp` to have the agent give you the page's address instead of opening a browser.
- To have your questions from the page answered as you ask them, tell the agent to
  listen, for example "listen for my questions in diff delver". With no agent
  listening, a question offers **Copy as prompt** instead.
- If the agent stops connecting after an upgrade, run `setup` again and restart the
  agent.

### Review a pull request

In a clone of a repository on GitHub, the choose page offers **Show open pull
requests**. Pick one, or run `diff-delver open` with its address. diff delver
downloads its commits into its own folder, never into your clone. New pushes are
offered as the Delve's next version, with your ticks kept.

Already reviewing locally? Choose **More → Link pull request…** and paste the
pull request address. If the files before and after match, the same Delve follows
the pull request, keeping your progress, drafts and history.

- **Signing in.** Private repositories need a sign-in: diff delver uses the GitHub
  command's (`gh auth login`), or else a token in `GITHUB_TOKEN`. Posting a review
  needs a token that can write pull requests.
- **PR comments** names Codex and Claude when they have commented. Open it to read
  the formatted discussion or jump to a line. Expand **GitHub** below a line to
  read a posted comment in context. Comments load when you open a version or
  press **Refresh**.
- **Checking for new commits.** Besides opening the list or opening or updating a
  pull request, its page checks GitHub at most once a minute, or once every five
  minutes when you are not signed in.
- **Posting.** Finishing posts one review from your account, as a comment, an
  approval or a request for changes, or, with **Post as a draft on GitHub** ticked,
  as a draft only you see until you submit it there. Comments on lines GitHub does
  not show, and flags, go in the review's text, so nothing is left out. **Show what
  will be posted** shows it all first; **Finish and copy only** does not post.

### Other commands and options

| | |
|---|---|
| `--no-open` | Print the page's address instead of opening a browser. |
| `diff-delver stop` | Stop diff delver, which otherwise keeps running in the background so pages stay open. It stops the diff delver of its own instance, whichever copy started it. |
| `diff-delver serve` | Run it in this terminal until Ctrl+C, instead of in the background. |
| `diff-delver upgrade` | Move to the newest release (see [Upgrading](#upgrading)). |
| `--tailscale` | Also serve diff delver on your Tailscale network, until `diff-delver tailscale off`. Anyone who can reach this computer on your tailnet can then read and review your Delves. **Open on another device**, in the list of Delves and a Delve's **More** menu, gives the address to open there. |
| `--instance <name>` | Run a separate diff delver, with its own data, port and pages, beside your usual one, which is `--instance default`. `DIFF_DELVER_INSTANCE` does the same. |
| `diff-delver instances` | List the instances, whether each is running and what it takes on disk. `diff-delver instances remove <name>` stops one and deletes its data. |
| `--data-directory <folder>` | Keep its data in this folder. `DIFF_DELVER_DATA_DIRECTORY` does the same. |
| `--help`, `--version` | Show the help, or which version this is. |

### Where it keeps things

- **Data**: one folder of its own, `~/.local/share/diff-delver` on Linux.
- **Address**: `http://127.0.0.1:12321`, reached only from your own machine (and your tailnet, with `--tailscale`),
  with no code or sign-in, so a link or a page left open still works after diff delver restarts. If another program has that
  port, it takes another and says which.
- **Running**: on Linux with systemd, it runs as a user service, `diff-delver`, so
  it keeps running when the terminal or agent that started it ends.

### What works today

- **Sources**: uncommitted changes, staged changes, a commit, two branches compared,
  or commits and branches chosen on a page, from a local git repository; and GitHub
  pull requests from a clone of their repository, followed as commits are pushed,
  with a finished review posted to them, published or as a draft.
- **Reading**: code coloured by language, one column or side by side, white-space
  changes hidden, the words a rewritten line changed marked, unchanged lines opened, search of the diff or the whole repository,
  any file opened as of the Delve, and a bookmark that survives a reload.
- Tests read with the section they cover, or apart after the sections (`T`).
- A diff's size with the lines of tests counted apart (`+40 −12 tests +20 −4`), and
  its binary files with their sizes.
- Changed images (PNG, JPEG, GIF, WebP and SVG) as pictures: side by side, with a
  slider, in onion skin, or with the changed pixels marked. SVG and static Android and
  Compose vector drawables show the source diff too. Vectors that need an app
  theme or custom resources show the XML with an explanation.
- Changed Markdown files rendered as GitHub shows them (`m`), with the repository's
  pictures, added blocks marked, the words a changed block added and removed,
  removed ones struck through, footnotes and fenced code coloured by its language,
  each block leading to its source, with a marker for what is on its lines.
- For Go, Kotlin, Java, Python, Rust, TypeScript and JavaScript, the declarations each
  section changes, listed above its files, and where a name is defined: click it,
  press `g` on its line, or tap it on a phone, and open the definition in the file
  reader, along a trail back to the review; and where a definition is used, the
  lines the Delve changes first.
- **View → Structural review · Beta** adds a package outline above the diff.
  Review a package with its tests in the current section. **Compare packages**
  shows new types and functions alongside edits and removals. Expand several
  packages and choose **Only expanded** to focus on them. The browser remembers
  whether the beta is on.
- Ticking files and sections as reviewed, with progress, across restarts.
- Private draft comments and flags on either side of a diff, unchanged lines
  included, or on any line of any file in the file reader, and an overall review, finished as a numbered review that is copied for
  an agent and that an agent can read through the MCP server.
- Updating a Delve when the code changes, keeping sections and ticks.
- Comments of earlier reviews followed to their lines in later versions, as open,
  with their code changed since, or resolved; replied to and resolved in the next
  review.
- The changes since a review: a line under the bar says what happened since your
  last review ("rebased onto main, then changed"), and `C` shows only what the
  author changed since. **Compare with** starts from any earlier version or review.
- A Delve's history: every version with what it brought, and every review with how
  it was handed over and where its comments stand today. A past review opens
  read-only, and the Delve can be seen as it stood then.
- An agent sorting a diff into sections through the MCP server. Claude Code and
  Codex have both done it in the project's
  [recorded trials](tests/agent-trials/README.md).
- The agent's overview and section summaries, with what to look for in a section
  that is hard to judge, unread until you move on from them.
- A reading order within a section: steps, such as a definition before its use,
  each with a short note and ticked on its own.
- Agent notes at their lines (possible bug, risk, question, info): hidden with `a`,
  dismissed, or promoted into your review.
- Asking the agent about lines, a file or a section from the page, answered beside
  the question with excerpts of the code, or copied as a prompt.
- Reviewing from another device on your Tailscale network.
- What each Delve takes on disk, on the list of Delves and in the question before
  deleting one, and a Storage page.

Not built yet:

- The agent's cross-references between sections.
- Saving a review to a file.
- A pull request with no clone of its repository on this machine, and GitHub
  Enterprise.
- Snapshot-test images shown beside their tests.
- Each version's size on disk in a Delve's history.
- An installable Claude Code plugin. `diff-delver setup` gives Claude Code the MCP
  server and the skill instead.
- Windows.

The plan is in [docs/DESIGN.md](docs/DESIGN.md).

### Upgrading

Versions such as `2026.12.001` count releases within each UTC month. Versions
through `0.0.5` cannot show an update notice for this format. Upgrade manually once.

npx keeps running the copy it downloaded first, even after a newer release. To move
to the newest release, run:

```
npx https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz upgrade
```

It removes the copy npx keeps, has npx download the newest release, and says which
version that is. Your agent's MCP server uses it the next time the agent starts it.
If it does not know `upgrade`, your copy is older than that command: delete npx's
copies with `rm -rf ~/.npm/_npx` and run it again.

- **Being told.** A release asks GitHub once a day whether a newer one is out, with
  nothing about you. When one is, the top right of every page says so, as does the
  command. To stop it asking, untick **Check for new releases** in what that opens;
  **Your Delves** offers to turn it on again.
- **pnpm.** `pnpm dlx` works with the same address, but `upgrade` leaves its copies
  alone: delete them, in `~/.cache/pnpm/dlx`, to move to the newest release.
- **Installed.** To have a real `diff-delver` command, install it, and run the same
  install again to upgrade:

  ```
  npm install --global https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz
  ```

- **Which one is running.** The top right of every page shows the release, the
  commit it was built from and how long ago that commit was made. A newer diff
  delver replaces an older one still running, and pages left open offer to reload.
  An older copy never replaces a newer one: it uses it, and says how to upgrade.

diff delver is not published to npm, and never will be under this name. Releases are
files on [GitHub](https://github.com/lab273/diff-delver/releases).

## Build it

You need Node 26 or newer, [pnpm](https://pnpm.io) and git 2.45 or newer.

```
git clone https://github.com/lab273/diff-delver.git
cd diff-delver
pnpm install
```

`pnpm install` also builds it. Then, in the repository you want to review, run the
build in place of `diff-delver`, and connect your agents to it rather than to the
newest release:

```
node <clone>/bin/diff-delver.js
node <clone>/bin/diff-delver.js setup
```

After pulling changes, run `pnpm install` and then `pnpm build`; without the build
you keep running the old code.

To work on diff delver itself:

| Command | What it does |
|---|---|
| `pnpm exec playwright install chromium` | Once after cloning: the browser the tests use |
| `pnpm fast` | Quick local checks for formatting, types and core tests |
| `pnpm check` | Incremental TypeScript and Svelte checks, including templates |
| `pnpm verify` | Everything a commit must pass: formatting, lint, types, a build and every test |
| `pnpm dev` | The pages with live reload |
| `pnpm build` | A production build, which `node bin/diff-delver.js` runs |

With [Bun](https://bun.com/) 1.5.x on your `PATH`, `pnpm fast` uses Bun for all
three checks. Run `pnpm check` after editing Svelte components, as Bun skips
their templates. Without a compatible Bun, or with `pnpm fast --node`, the
command uses Prettier, Svelte Check and Vitest. Bun is optional. Always run
`pnpm verify` before committing.

Before you change anything, read [docs/DEVELOPING.md](docs/DEVELOPING.md): how the
code is laid out, written, tested, committed and released. What the tool does and
why is in [docs/DESIGN.md](docs/DESIGN.md).

### Optional Kotlin analysis for the beta

For **trusted Gradle projects** only. Analysis runs the saved version’s build
scripts in a temporary directory and can download dependencies.

1. On the machine running diff delver, [build diff delver](#build-it) and install
   the [JetBrains Kotlin language server](https://github.com/Kotlin/kotlin-lsp/releases).
   Put `intellij-server` on your `PATH` or set `KOTLIN_LSP` to its full path.
2. In the full diff, choose **View → Structural review · Beta → Set up Kotlin LSP**.
   Copy the command and run it from the diff delver checkout. It reads this
   version’s saved snapshot, including any uncommitted changes captured in it.
3. Choose **Refresh analysis**. Keep reviewing while indexing runs. Repeat
   for each new version where you want Kotlin links.

Connections cover changed Kotlin files in the new version. Missing links are
possible, especially for generated code and unresolved dependencies.

## Licence

[GNU Affero General Public License v3](LICENSE).
