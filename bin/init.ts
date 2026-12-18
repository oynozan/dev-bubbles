import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { configDir, formatJson } from '../server/json-file.ts'
import { findPackageRoot } from '../server/package-root.ts'
import { cliCommand, cliPath } from './repo.ts'

type Settings = z.infer<typeof settingsSchema>

const blockStart = '<!-- dev-bubbles:start -->'
const blockEnd = '<!-- dev-bubbles:end -->'
const hookEvents = { SessionStart: 'session', UserPromptSubmit: 'prompt', Stop: 'stop' }
// The temp files are what an interrupted atomic write leaves behind
const localFiles = ['dev-bubbles/', 'bugs.json', 'layout.json', 'server.json', 'server.log', 'bug-text.txt', '*.tmp']
const settingsPath = path.join('.claude', 'settings.json')

// Loose, so every key and hook the user has comes back out unchanged
const settingsSchema = z.looseObject({
    hooks: z.record(z.string(), z.array(z.looseObject({ hooks: z.array(z.looseObject({})) }))).optional(),
})

// In check mode nothing is written, and the files init would change are collected instead
let checked: string[] | undefined

function log(message: string): void {
    if (!checked) console.log(message)
}

// Returns the exit code, 1 when a check finds files that init would change
export function init(repoRoot: string, check = false): number {
    checked = check ? [] : undefined
    const packageRoot = findPackageRoot(import.meta.dirname)
    const cli = cliCommand(repoRoot)
    const fillCli = (text: string) => text.replaceAll('{{cli}}', cli).replaceAll('{{cliFile}}', cliPath(repoRoot))
    log(`Setting up Dev Bubbles in ${repoRoot}`)
    createFileOnce(repoRoot, path.join(configDir, 'components.json'), formatJson({ version: 1, components: [] }))
    // Each developer's own file, so a check leaves it out
    if (!check) createFileOnce(repoRoot, path.join(configDir, 'bugs.json'), formatJson({ version: 1, bugs: [] }))
    addToGitignore(repoRoot, localFiles.map((name) => `${configDir}/${name}`))
    copyTemplates(path.join(packageRoot, 'templates', 'commands'), repoRoot, path.join('.claude', 'commands'), fillCli)
    copyTemplates(path.join(packageRoot, 'skills', 'dev-bubbles'), repoRoot, path.join('.claude', 'skills', 'dev-bubbles'))
    const snippet = fillCli(fs.readFileSync(path.join(packageRoot, 'templates', 'claude-snippet.md'), 'utf8'))
    updateFile(repoRoot, 'CLAUDE.md', (current) => withClaudeSection(current, snippet))
    updateFile(repoRoot, settingsPath, (current) => withHooks(repoRoot, current))
    if (checked) {
        console.log(checked.length === 0
            ? 'The Dev Bubbles files are up to date'
            : checked.map((relativePath) => `init would change ${relativePath.replaceAll('\\', '/')}`).join('\n'))
        return checked.length === 0 ? 0 : 1
    }
    log([
        '',
        'Next steps:',
        `  1. ${cli} up --open`,
        '  2. Ask the agent to map the repo (or /map)',
    ].join('\n'))
    return 0
}

function createFileOnce(repoRoot: string, relativePath: string, content: string): void {
    const filePath = path.join(repoRoot, relativePath)
    if (fs.existsSync(filePath)) {
        log(`  skipped ${relativePath}, it already exists`)
        return
    }
    if (checked) {
        checked.push(relativePath)
        return
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, content)
    log(`  created ${relativePath}`)
}

// The update returns undefined to leave the file as it is
function updateFile(repoRoot: string, relativePath: string, update: (current: string | undefined) => string | undefined): void {
    const filePath = path.join(repoRoot, relativePath)
    const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined
    const next = update(current)
    if (checked) {
        if (next !== undefined && !isSameContent(relativePath, current, next)) checked.push(relativePath)
        return
    }
    if (next === undefined) return
    if (next === current) {
        console.log(`  ${relativePath} is up to date`)
        return
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, next)
    log(`  ${current === undefined ? 'created' : 'updated'} ${relativePath}`)
}

// settings.json may be laid out by the project's own formatter, so only its parsed value counts
function isSameContent(relativePath: string, current: string | undefined, next: string): boolean {
    if (current === next) return true
    if (relativePath !== settingsPath || current === undefined) return false
    const parsed = parseSettings(current)
    return parsed !== undefined && JSON.stringify(sortKeys(parsed)) === JSON.stringify(sortKeys(JSON.parse(next)))
}

function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortKeys)
    if (value === null || typeof value !== 'object') return value
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]))
}

function addToGitignore(repoRoot: string, entries: string[]): void {
    const gitignorePath = path.join(repoRoot, '.gitignore')
    const current = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : ''
    const lines = new Set(current.split(/\r?\n/).map((line) => line.trim()))
    const missing = entries.filter((entry) => !lines.has(entry))
    if (missing.length === 0) return
    if (checked) {
        checked.push('.gitignore')
        return
    }
    const eol = current.includes('\r\n') ? '\r\n' : '\n'
    const separator = current === '' || current.endsWith('\n') ? '' : eol
    fs.appendFileSync(gitignorePath, separator + missing.map((entry) => entry + eol).join(''))
    log(`  added ${missing.join(', ')} to .gitignore`)
}

// Refreshed on every run so an update reaches them, unless a file of the same name is the user's own
function copyTemplates(sourceDir: string, repoRoot: string, targetDir: string, fill = (text: string) => text): void {
    const sourceFiles = fs.readdirSync(sourceDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(sourceDir, path.join(entry.parentPath, entry.name)))
    for (const sourceFile of sourceFiles) {
        const targetPath = path.join(targetDir, sourceFile)
        updateFile(repoRoot, targetPath, (current) => {
            if (current === undefined || current.includes('Dev Bubbles')) return fill(fs.readFileSync(path.join(sourceDir, sourceFile), 'utf8'))
            log(`  skipped ${targetPath}, it is not a Dev Bubbles file`)
            return undefined
        })
    }
}

function withClaudeSection(current: string | undefined, snippet: string): string {
    const eol = current?.includes('\r\n') ? '\r\n' : '\n'
    const block = [blockStart, snippet.replaceAll('\r\n', '\n').trim(), blockEnd].join('\n').replaceAll('\n', eol)
    if (current === undefined || current === '') return block + eol
    const end = current.indexOf(blockEnd)
    const start = end === -1 ? -1 : current.lastIndexOf(blockStart, end)
    if (start !== -1) return current.slice(0, start) + block + current.slice(end + blockEnd.length)
    return current + (current.endsWith('\n') ? eol : eol + eol) + block + eol
}

function withHooks(repoRoot: string, current: string | undefined): string | undefined {
    const settings = parseSettings(current)
    if (!settings) {
        log(`  warning: ${settingsPath} is not valid JSON, left it untouched, add the Dev Bubbles hooks by hand`)
        checked?.push(settingsPath)
        return undefined
    }
    const hooks = { ...settings.hooks }
    for (const [event, name] of Object.entries(hookEvents)) {
        const ownCommands = [`cli.js" hook ${name}`, `cli.js hook ${name}`]
        const isDevBubbles = ({ command }: Record<string, unknown>) => (
            typeof command === 'string' && ownCommands.some((part) => command.includes(part))
        )
        const groups = (hooks[event] ?? []).flatMap((group) => {
            const kept = group.hooks.filter((hook) => !isDevBubbles(hook))
            return kept.length === 0 && group.hooks.length > 0 ? [] : [{ ...group, hooks: kept }]
        })
        hooks[event] = [...groups, { hooks: [{ type: 'command', command: hookCommand(repoRoot, name) }] }]
    }
    return `${JSON.stringify({ ...settings, hooks }, null, indentOf(current))}\n`
}

// Checked against the schema but returned as parsed, since the zod output moves unknown keys after known ones
function parseSettings(text: string | undefined): Settings | undefined {
    if (text === undefined) return {}
    try {
        const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
        return settingsSchema.safeParse(value).success ? value as Settings : undefined
    } catch {
        return undefined
    }
}

// The file's own indentation, so a project that formats settings.json its own way sees only the hook lines change
function indentOf(text: string | undefined): string {
    return text?.match(/^([ \t]+)"/m)?.[1] ?? '    '
}

// Does nothing when the CLI is missing, so a committed settings.json stays quiet on clones without Dev Bubbles
function hookCommand(repoRoot: string, name: string): string {
    const cli = cliPath(repoRoot)
    const file = `"${path.isAbsolute(cli) ? cli : `$CLAUDE_PROJECT_DIR/${cli}`}"`
    return `[ -f ${file} ] && node ${file} hook ${name} || true`
}
