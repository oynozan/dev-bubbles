---
description: Investigate a bug while marking suspects live on the Dev Bubbles map
argument-hint: "<bug description>"
---

The user reports this bug: $ARGUMENTS

If no description was given, ask for one first. If `{{cliFile}}` does not exist, Dev Bubbles is not set up on this machine. Then investigate the bug as usual without the steps below, and do not install Dev Bubbles unless the user asks.

Otherwise load the dev-bubbles skill (or read `.claude/skills/dev-bubbles/SKILL.md`) and follow its **Bug procedure**. Record every step with the bug commands, never by editing `.dev/bugs.json` by hand. Never put the user's words or your reasons in a command line, because the shell and the project's guards read it. Write the text to `.dev/bug-text.txt` with your file-writing tool, and the next bug command reads it and removes it on success. Put each target and search word in single quotes and write a single quote inside it as `'\''`. In short, follow these steps.

1. Run `{{cli}} bug list` and reuse an open bug that matches. Otherwise write the symptom as the user put it to `.dev/bug-text.txt` and run `{{cli}} bug open --text-file .dev/bug-text.txt`, which prints the new id.
2. Find the likely components with `{{cli}} components --find '<word>'`, run once per word for a word or two from the symptom and never with a phrase, or with `{{cli}} components --depth 1` for the main areas. Never read the whole `.dev/components.json`. Before reading any code, mark each likely component. Write why to `.dev/bug-text.txt`, then run `{{cli}} bug mark --text-file .dev/bug-text.txt -- <id> '<component>' suspected`.
3. Investigate. Narrow the marks as evidence comes in. Mark deeper components or files (repo paths such as `src/auth/session.ts`) suspected the same way, and drop ruled-out suspects with `{{cli}} bug clear -- <id> '<target>'`.
4. When you find the root cause, write it to `.dev/bug-text.txt` and mark the deepest matching component or file with `{{cli}} bug mark --text-file .dev/bug-text.txt -- <id> '<target>' confirmed`.
5. After the fix, run `{{cli}} bug fix <id>`.

The user watches the map update live. Striped red is suspected and solid red is confirmed.
