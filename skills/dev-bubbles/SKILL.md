---
name: dev-bubbles
description: Set up and keep current Dev Bubbles, a live bubble map of a git repo with agent-named components and live bug marks. Load on any request to set up, install, update or open it ("set up dev bubbles", "install dev bubbles", "show the code map"), to map or regroup the repo into components (/map), and for the format before editing .dev/components.json or .dev/bugs.json by hand. Where it is set up, the project's CLAUDE.md section and hooks already carry the bug steps, so a bug report alone needs no skill.
---

# Dev Bubbles

Dev Bubbles is a local web app that draws a git repo as live nested bubbles. Every bubble is a component you define in `.dev/components.json` and shows the label you gave it, never a file or folder name. Components hold sub-components, leaf components hold files, and bubbles are sized by lines of code. Files are not bubbles: clicking a bubble opens a details window that lists its files with their imports, importers and HTTP calls. Solid lines are imports, dashed lines are HTTP calls. You also mark the code involved in a bug with the `bug` commands, which write `.dev/bugs.json`. The server watches the files, the git index and HEAD, and both JSON files, so every file change, commit, component edit and bug mark shows up in the user's browser within half a second. Dev Bubbles never calls an LLM and needs no API key.

In this skill, `dev-bubbles` means the command the Dev Bubbles section of the project's CLAUDE.md uses, by default `node .dev/dev-bubbles/dist/bin/cli.js` run from the project root.

## Where Dev Bubbles is not set up

Dev Bubbles is set up on this machine only when the CLI file that the Dev Bubbles section of the project's CLAUDE.md names exists, by default `.dev/dev-bubbles/dist/bin/cli.js`. A global `dev-bubbles` command does not count, since the project may pin another version. A project can commit its map, commands and hooks for a whole team while only some developers set the tool up. Where it is not set up, follow these rules.

- Never clone, install or set up Dev Bubbles on your own. Run the setup procedure only when the user asks for it.
- Skip the `bug` commands, `up`, `summary` and `validate` without mentioning them, and investigate bug reports as usual.
- Leave `.dev/components.json` alone when you add, move or delete files, unless the user asks or the project's CLAUDE.md asks you to keep the map current without the tool. Then edit it by hand with small edits, following the format below. A project rule that says to leave the map alone always wins.

## Setup procedure

Run this only when the user asks to set up Dev Bubbles. When the project's CLAUDE.md names its own Dev Bubbles setup command, run only that command, and never the steps below or `init`, because that project commits what `init` writes and pins the version it reviewed. Otherwise the steps need Node.js 22.12 or newer and git, and run from the root of the project's git repo.

1. `git clone https://github.com/oynozan/dev-bubbles.git .dev/dev-bubbles`. If the clone already exists, run `git -C .dev/dev-bubbles pull` instead.
2. `npm install --prefix .dev/dev-bubbles`. This also builds `dist/` and takes about a minute.
3. `node .dev/dev-bubbles/dist/bin/cli.js init .`
4. `node .dev/dev-bubbles/dist/bin/cli.js up --open`
5. Run the map procedure.
6. Tell the user the map URL, and that from now on bug reports, file changes, commits and design changes show up there live, with the server starting by itself in each Claude Code session.

## CLI

`[repo]` defaults to the current directory, so pass nothing or `.` from the project root. The `bug` commands take no `[repo]` and act on the repo you run them in.

- `dev-bubbles serve [repo] [--port <n>]`: serve the live map in the foreground. The default port is 4747; when it is busy and no `--port` was given, the server takes a free port. It writes `.dev/server.json` while it runs.
- `dev-bubbles up [repo] [--open]`: start the map server in the background unless one already runs for this repo, and print its URL. `--open` also opens the browser. Logs go to `.dev/server.log`.
- `dev-bubbles down [repo]`: stop the background server.
- `dev-bubbles init [repo]`: create `.dev/components.json` and `.dev/bugs.json` if missing, add the gitignore entries from the table below, copy the `/map` and `/bug` commands to `.claude/commands/` and this skill to `.claude/skills/dev-bubbles/`, write a Dev Bubbles section into `CLAUDE.md` between `<!-- dev-bubbles:start -->` and `<!-- dev-bubbles:end -->`, and merge the three hooks into `.claude/settings.json`. Safe to re-run. `init --check` writes nothing and lists the files `init` would change, exiting 1 when there are any, so a project that commits these files can see when its copies fall behind its version.
- `dev-bubbles summary [repo]`: compact text made for you. Directory tree with file counts and LOC, top cross-directory import counts, current components with their file counts, components that have both own files and sub-components, unmapped files, unmatched HTTP calls, and the code the detector cannot read. A long tree or component list is cut to the levels that fit.
- `dev-bubbles components [repo] [--find '<word>'] [--depth <n>]`: list component ids, labels and file counts. `--find` keeps the components whose id or label holds the word, given in single quotes, and `--depth 0` lists only the top level. Search once per word and never with a phrase, because a project's command guards can read a phrase such as git push as the command itself. Use it instead of reading a large `components.json` whole.
- `dev-bubbles validate [repo]`: check both JSON files and print each error with its JSON path, plus components that match no file, files that match no component and files that sit on a component with sub-components. Prints OK and exits 0 when clean, exits 1 otherwise.
- `dev-bubbles bug open --text-file .dev/bug-text.txt`: add an open bug titled with the text of that file and print its new id, such as `b3`. Without `--text-file`, the words after `open` are the title.
- `dev-bubbles bug mark --text-file .dev/bug-text.txt -- <id> '<target>' <suspected|confirmed>`: mark a component id from `components.json` or a repo file path, with the text of the file as the reason. Without `--text-file`, the words after the state are the reason. Marking a target again changes its state and reason. A target that is neither is refused, with the closest component ids.
- `dev-bubbles bug clear -- <id> '<target>'`: remove the mark on a target.
- `dev-bubbles bug fix <id>`: set the bug to fixed.
- `dev-bubbles bug list`: print the open bugs with their marks.
- `dev-bubbles hook <session|prompt|stop>`: run by the Claude Code hooks, never by hand. It acts on the repo of `$CLAUDE_PROJECT_DIR` when set, and does nothing in Claude Code child sessions, such as workflow agents, or when `DEV_BUBBLES_HOOKS=0`.
- `--text-file <path>`: read the title of `bug open` or the reason of `bug mark` from a file, or from stdin for `-`. The shell never sees the text, and neither do command guards that read the whole command line. `.dev/bug-text.txt` is removed once the command succeeds, so a refused command can be run again as it is, and each new text is written fresh.
- `--`: everything after it is an argument, so a title, reason or file name that starts with `-` is never read as an option.
- `--tracked-only`: map git-tracked files only. By default the file set is `git ls-files --cached --others --exclude-standard`, so new untracked files show up right away and gitignored files never do.

Every `bug` command validates, sets `updatedAt` and writes `bugs.json` atomically, and the open map follows within half a second. The background server stops by itself when its CLI file is rebuilt or removed, so the next session or `up` starts the current version.

The hooks that `init` installs in `.claude/settings.json`:

- SessionStart starts the map server if it is not running and gives you the map URL and the standing rules. It also records the problems the map already has, such as untracked files of the user's own, and lists them for you.
- UserPromptSubmit reminds you to record the bug when the user's message reads like a problem report.
- Stop blocks the end of your turn once for each problem that was not there when the session started, such as a file that matches no component, a component with no files, invalid JSON or a bad mark. A problem it blocked on, and the problems recorded at session start, never block again.

Each hook command runs only when the CLI file exists, so the hooks stay quiet on a clone of the project where Dev Bubbles is not set up.

## The .dev/ folder

| Path | Written by | Git |
| --- | --- | --- |
| `dev-bubbles/` | the setup procedure, a clone of Dev Bubbles | gitignored |
| `components.json` | you | committed |
| `bugs.json` | you, through the `bug` commands | gitignored |
| `bug-text.txt` | you, the title or reason for the next `bug` command, which removes it | gitignored |
| `layout.json` | the UI, when the user drags a bubble | gitignored, never edit it |
| `server.json` | the running map server, its pid and URL | gitignored |
| `server.log` | the background server that `up` starts | gitignored |

- Write each JSON file as complete, valid JSON with 4-space indentation, like the examples below.
- Every object is strict: an unknown key is an error.
- A bad file never crashes the server. The map keeps the last valid version and shows the error in a banner until you fix it.

### components.json

```json
{
    "version": 1,
    "ignore": ["**/pnpm-lock.yaml", "**/*.snap", "**/*.generated.ts"],
    "components": [
        {
            "id": "storefront",
            "label": "Storefront",
            "include": ["apps/storefront/**"],
            "children": [
                { "id": "storefront.checkout", "label": "Checkout", "include": ["apps/storefront/src/checkout/**"] },
                { "id": "storefront.catalog", "label": "Product Catalog", "include": ["apps/storefront/src/products/**", "apps/storefront/src/search/**"] },
                { "id": "storefront.shell", "label": "Storefront Shell", "include": ["apps/storefront/**"] }
            ]
        },
        {
            "id": "billing",
            "label": "Billing Service",
            "include": ["packages/billing/**"],
            "children": [
                { "id": "billing.api", "label": "Billing API", "include": ["packages/billing/src/routes/**"] },
                {
                    "id": "billing.providers",
                    "label": "Payment Providers",
                    "include": ["packages/billing/src/providers/**"],
                    "children": [
                        { "id": "billing.providers.stripe", "label": "Stripe Connector", "include": ["packages/billing/src/providers/stripe/**"] },
                        { "id": "billing.providers.paypal", "label": "PayPal Connector", "include": ["packages/billing/src/providers/paypal/**"] },
                        { "id": "billing.providers.registry", "label": "Provider Registry", "include": ["packages/billing/src/providers/*"] }
                    ]
                },
                { "id": "billing.invoices", "label": "Invoicing", "include": ["packages/billing/**"] }
            ]
        },
        { "id": "notifications", "label": "Notifications", "include": ["packages/notifications/**", "packages/email-templates/**"] },
        { "id": "ui", "label": "Design System", "include": ["packages/ui/**"] },
        { "id": "tooling", "label": "Build Tooling", "include": ["package.json", "pnpm-workspace.yaml", "turbo.json"] }
    ],
    "edges": [
        { "from": "storefront.checkout", "to": "billing.api", "kind": "http", "note": "calls BILLING_API_URL from env" },
        { "from": "billing.invoices", "to": "notifications", "kind": "import", "note": "from notifications import send_invoice" }
    ]
}
```

- `version` is always `1`.
- `id`: letters, digits, `_` and `-`, joined by dots, unique in the file. A child's id is its parent's id plus one segment (`billing.providers.stripe` under `billing.providers`). `unmapped` is reserved.
- Ids are stable. Never rename or reuse an existing id, because bug marks and pinned positions are keyed by it. Change the `label` instead.
- `label`: the name the user sees, one to three words in title case that say what the code does for the product ("Google Connector", "Billing API", "Payment Providers"). Never a raw folder or file name: `packages/ui` becomes Design System, `lib` becomes Shared Utilities. A folder that already names a feature, such as `checkout`, simply becomes Checkout.
- `include` (required) and `exclude` (optional): micromatch globs relative to the repo root, with forward slashes. `packages/ui/**` is everything under `packages/ui`. One component may span several folders, like `notifications` above. Use `exclude` to leave files to another component, for example `"exclude": ["apps/storefront/src/api-client.ts"]`.
- A file belongs to the deepest component whose globs match it. At equal depth the first in document order wins. So a parent can include its whole folder and its children take their subfolders. To leave the rest to a named leaf rather than the parent, end the children with a catch-all such as `storefront.shell` (the parent's folder, listed last) or a glob for the loose files such as `billing.providers.registry` (`providers/*`).
- `children` nest components, at most 4 levels in total.
- Files that match no component land in an `Unmapped` bubble. Aim for none.
- `ignore` (optional): globs for files to drop from the map entirely, such as lockfiles, generated code, committed build output and snapshots. Never ignore real source.
- `edges` (optional): the lines you draw between component ids, for connections the detector cannot see. `kind` is `import` (solid line) or `http` (dashed line), and `note` says what the connection is.
    - The detector only reads JavaScript and TypeScript. It resolves their imports, and links `fetch` and `axios` calls whose URL is a literal path starting with `/` to Express, Fastify, Hono and Next.js routes. Never add an edge it already draws.
    - Everything else is yours to draw: imports between components in any other language (`summary` lists that code under "Code the detector cannot read"), and calls that cross components through an API client, a base URL from env, IPC (such as Tauri `invoke` to a Rust command), a queue or an event bus. Unmatched HTTP calls from `summary` belong here too when you can tell which component handles them.
    - One edge per pair of components and direction is enough. Draw it between the most specific components on both ends.
- `httpEdges` (optional): the older form of `edges` with `kind` left out, always drawn as HTTP calls. Still read, but write `edges`.

### How the map shows components

- Every bubble is a component and shows its label. The top level of the map is your top-level components, with no bubble for the repo around them, and no bubble ever shows a file or folder name.
- Files are not bubbles. A leaf component holds its files, and clicking a bubble opens a details window that lists its files with their imports, importers, HTTP calls and bug marks.
- So choose leaf components small enough to mean something: a feature or module you could name in conversation (Google Connector, Invoice PDFs, Session Store), roughly a handful to a few dozen files. Split a bigger area into children, 2 to 8 per parent.
- Avoid a component that has both its own files and sub-components. Its own files then show as an extra leaf with the parent's name beside its children. Give them a child of their own, and check `dev-bubbles summary`, which lists every component that still has both.
- Without components the map shows the bare directory tree with no names and asks the user to run `/map`.

### bugs.json

The `bug` commands write this file for you. Its format:

```json
{
    "version": 1,
    "bugs": [
        {
            "id": "b1",
            "title": "Invoice emails go out without a total",
            "status": "fixed",
            "marks": [
                { "file": "packages/email-templates/src/invoice.tsx", "state": "confirmed", "reason": "read the total from a renamed field" }
            ],
            "updatedAt": "2026-11-09T16:20:00Z"
        },
        {
            "id": "b2",
            "title": "Checkout charges the card twice",
            "status": "open",
            "marks": [
                { "component": "billing.providers.stripe", "state": "confirmed", "reason": "retries the charge without an idempotency key" },
                { "file": "apps/storefront/src/checkout/submit.ts", "state": "suspected", "reason": "may submit the form twice" }
            ],
            "updatedAt": "2026-11-11T10:00:00Z"
        }
    ]
}
```

- `id`: `b1`, `b2` and so on, one more than the highest existing number. Never reuse an id.
- `title`: one line describing the symptom, in the user's words.
- `status`: `open` or `fixed`. Fixed bugs stay in the file but are not drawn.
- `marks`: each mark has exactly one of `component` (an id from components.json) or `file` (a repo-relative path with forward slashes, as `git ls-files` prints it), a `state` of `suspected` or `confirmed`, and a short `reason`.
- A mark on an unknown component id or file path is skipped and reported in the banner.
- `updatedAt`: ISO 8601 timestamp such as `2026-11-11T10:00:00Z`, the time of the last edit.
- On the map, suspected is striped red and confirmed is solid red. A file mark shows on the bubble that holds the file and next to the file in its details window. A mark hidden inside a closed bubble gives that bubble a red ring and a count badge.

### layout.json

```json
{ "version": 1, "pins": { "billing.providers": [120, -40], "billing.providers.stripe": [10, 5] } }
```

Pinned positions in parent-local coordinates, keyed by node id: a component id, or `dir:<path>` before the repo is mapped. The UI owns this file, so read it if useful but never write it.

## Bug procedure

Follow this whenever a message from the user reports something broken or behaving wrong in a repo where Dev Bubbles is set up, however casual ("this part doesn't work", "the export is broken", "why does login fail") and even in the middle of another task. No `/bug` is needed. Where it is not set up, investigate as usual and skip these commands. The user watches the investigation live. Striped red bubbles are suspects and solid red is the confirmed cause. Each step shows up on the map at once, so run them as you go, never all at the end.

Never put the user's words or your reasons in a command line, because the shell expands `$(...)` and backticks and the project's own command guards may refuse a command that merely mentions something like `git push` or `.env`. Write the text to `.dev/bug-text.txt` with your file-writing tool, and the next bug command reads it and removes it on success. Put each target and search word in single quotes and write a single quote inside it as `'\''`, since file names and words can hold brackets, parentheses and spaces.

1. Run `dev-bubbles bug list`. If an open bug already describes this symptom, keep working on its id instead of opening a new one.
2. Write the symptom as the user put it to `.dev/bug-text.txt`, run `dev-bubbles bug open --text-file .dev/bug-text.txt` and note the id it prints.
3. Before reading any code, find the likely components with `dev-bubbles components --find '<word>'`, run once per word for a word or two from the symptom and never with a phrase, or with `dev-bubbles components --depth 1` for the main areas. Never read the whole `.dev/components.json`. For each likely component, write why to `.dev/bug-text.txt` and run `dev-bubbles bug mark --text-file .dev/bug-text.txt -- <id> '<component>' suspected`. Tell the user the suspects are now striped red on the map.
4. While you investigate, narrow the marks. Mark the sub-component or file that holds the problem the same way, add suspects you discover, and run `dev-bubbles bug clear -- <id> '<target>'` for each suspect you rule out.
5. When you find the root cause, write it to `.dev/bug-text.txt` and run `dev-bubbles bug mark --text-file .dev/bug-text.txt -- <id> '<target>' confirmed` on the deepest matching component or the exact file. Clear the suspects that turned out uninvolved.
6. After the fix is in and verified, run `dev-bubbles bug fix <id>`. Leave the marks as they are.

- Touch only the bug you are working on. Other open bugs keep their marks.
- When there are no components yet, mark files instead.
- Record every step with the commands. Edit `.dev/bugs.json` by hand only to repair a file the commands refuse as invalid, following the format above, then set `updatedAt` and run `dev-bubbles validate .`.

## Map procedure

1. If Dev Bubbles is not set up, ask the user whether to set it up, and run the setup procedure only once they agree. It comes back here. If they decline, write `.dev/components.json` by hand with the rules above and skip the `summary` and `validate` steps. If only `.dev/components.json` is missing, run `dev-bubbles init .`, except in a project whose CLAUDE.md names its own setup command, where you restore the file with `git checkout -- .dev/components.json` instead.
2. Run `dev-bubbles summary .`. Read the tree, the cross-directory imports, the unmatched HTTP calls and the code the detector cannot read.
3. Open entry points (package.json scripts, server or app bootstrap, route registration, top-level pages) and other key files only where a folder's purpose is unclear. Do not read every file.
4. When `.dev/components.json` has no components yet, write it by the rules above and the points below. Once it has components, change it with small edits, never by rewriting the whole file, and list its ids with `dev-bubbles components` instead of reading it whole.
   - Group by what the code does in the product (Auth, Billing API, Web App), not by file type.
   - Make every bubble a meaningful unit, as described in "How the map shows components": leaves of roughly a handful to a few dozen files, no component with both own files and sub-components, at most 4 levels.
   - Labels say what the code does, never a raw folder or file name.
   - Dot-path ids under the parent.
   - Cover every source file, root config files included. Put lockfiles and generated noise in `ignore`.
   - Add `edges` for every connection between components that the map cannot detect. For code the detector cannot read, check its imports (`use`, `import`, `mod`, `require`, `#include`) and calls between components, so that the map has the same lines a JavaScript project would get.
5. Run `dev-bubbles validate .`. Fix every error, cover every unmapped file, and fix or drop components that match no file. Repeat until the only problems left are files of the user's own that will not be committed, such as a scratch note. Those stay unmapped and never go into `components.json`. Once the files you added are staged, `dev-bubbles validate --tracked-only .` leaves the untracked ones out and prints OK when the map is clean.
6. Run `dev-bubbles summary .` again. For every component it lists with both sub-components and own files, move those files into a child, then validate again.
7. Tell the user the top-level components in a few lines. An open map renames its bubbles live and keeps their positions.

When `components.json` already has components:

- Keep every existing id exactly, even when you move a component under a new parent. A stable id beats the dot-path convention.
- Add components, regroup, relabel and adjust globs as needed.
- Delete a component only when its code was deleted from the repo.

## Keep the map current

Where Dev Bubbles is set up, whenever you add, move or delete files or features, update `.dev/components.json` in the same turn with a new component for a new feature, or wider globs on an existing one. Change it with small edits, never by rewriting the whole file. Then run `dev-bubbles validate .`. Where it is not set up, follow "Where Dev Bubbles is not set up" above instead. The Stop hook blocks the end of your turn once for each new problem, such as a file you added that matches no component. Never rename ids.

Update the lines in the same turn as the bubbles. Whenever code you write adds, moves or removes a connection the detector cannot see (see `edges` above), add, re-point or delete the matching edge. A new component with no lines to the rest of the map usually means a missing edge. Also re-point edges when you split a component, so that they end on its new children.
