## Dev Bubbles

Dev Bubbles draws a live bubble map of this repo in the browser. It is set up on this machine only when `{{cliFile}}` exists. When it does not exist, skip the commands below without mentioning them, leave `.dev/components.json` alone unless the user asks, and never clone or install Dev Bubbles unless the user asks.

Where it is set up, the user watches the map. `{{cli}} up` prints its URL and starts it when it is not running.

- Record every problem report the moment it comes in, however casual ("this part doesn't work"), before you investigate. The user watches the marks live. Never put the user's words or your reasons in a command line, because the shell and the project's guards read it. Write the text to `.dev/bug-text.txt` with your file-writing tool, and the next bug command reads it and removes it on success. Put each target and search word in single quotes and write a single quote inside it as `'\''`.
    1. Write the symptom as the user put it to `.dev/bug-text.txt`, then `{{cli}} bug open --text-file .dev/bug-text.txt` prints the bug id (`bug list` shows the open ones, so reuse a match)
    2. For each likely component, write why to `.dev/bug-text.txt`, then run `{{cli}} bug mark --text-file .dev/bug-text.txt -- <id> '<component>' suspected`. `{{cli}} components --find '<word>'` lists the component ids that match a word from the symptom. Run it once per word, never with a phrase, and never read the whole `.dev/components.json`
    3. Narrow the marks as you investigate, `{{cli}} bug clear -- <id> '<target>'` drops a ruled-out suspect
    4. Write the root cause to `.dev/bug-text.txt`, then run `{{cli}} bug mark --text-file .dev/bug-text.txt -- <id> '<component or file>' confirmed`
    5. `{{cli}} bug fix <id>` after the fix
- Where Dev Bubbles is set up, update `.dev/components.json` in the same turn when you add, move or delete files or features, with small edits, never by rewriting the whole file, and run `{{cli}} validate`. The Stop hook blocks once for each new problem in the session.
- Where Dev Bubbles is set up, keep `edges` in `.dev/components.json` current too. The map only detects JavaScript and TypeScript imports and `fetch` or `axios` calls to literal paths. Every other connection between components (other languages, API clients, IPC, events) is a line only once you add it, and `{{cli}} summary` lists the code it cannot read.
- Never rename a component id.
- Load the dev-bubbles skill for the file formats and the map procedure.
