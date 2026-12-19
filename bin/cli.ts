#!/usr/bin/env node
import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { buildTree, flattenTree, listComponents } from '../server/components.ts'
import { createEdgeIndex } from '../server/edges.ts'
import type { UnmatchedCall } from '../server/edges.ts'
import { startServer } from '../server/index.ts'
import { compareStrings, findRepoRoot } from '../server/inventory.ts'
import { configDir, errorMessage } from '../server/json-file.ts'
import type { JsonFileResult } from '../server/json-file.ts'
import { fileId, ownFilesId } from '../shared/schema.ts'
import type { Edge, FileRef, Manifest, TreeNode } from '../shared/schema.ts'
import { openInBrowser, recordServer, startBackgroundServer, stopBackgroundServer, stopWhenBuildChanges } from './background.ts'
import { bugUsage, runBugCommand } from './bugs.ts'
import { hooksEnabled, runHook } from './hooks.ts'
import { init } from './init.ts'
import { findErrors, loadRepo, unmappedPaths } from './repo.ts'

const defaultPort = 4747
const listLimit = 200
const importPairLimit = 30
// ponytail: a fixed list of languages the edge detector does not read, a type missing here just goes unlisted
const otherCodeFile = /\.(?:py|rb|go|rs|java|kt|kts|scala|swift|m|mm|c|h|cc|cpp|hpp|cs|fs|php|dart|ex|exs|erl|hs|lua|jl|zig|clj|elm|vue|svelte|astro|html)$/i
const commands = new Set(['serve', 'up', 'down', 'init', 'summary', 'components', 'validate', 'bug', 'hook'])

const usage = `Usage: dev-bubbles [command] [repo] [options]

Commands:
    serve           Serve the live map in the foreground (default)
    up              Start the map server in the background unless it already runs, and print its URL
    down            Stop the background map server
    init            Set up ${configDir}/, the Claude Code commands and hooks and the CLAUDE.md section in the repo
    summary         Print a compact overview of the repo for a coding agent
    components      List the component ids, labels and file counts, narrowed by --find or --depth
    validate        Check components.json and bugs.json, exit 1 on any error
    bug             Record a bug on the map, see below
    hook <event>    Run the Claude Code hook for session, prompt or stop, with the hook input on stdin. Silent with
                    DEV_BUBBLES_HOOKS=0 and in Claude Code child sessions, which no person watches

${bugUsage}

Options:
    --repo <path>   Repository when [repo] is not given (default: $DEV_BUBBLES_REPO or the current directory)
    --port <n>      Port for serve, 0 picks a free one (default: ${defaultPort}, or a free one when it is busy)
    --open          Open the map in the browser (up)
    --check         List the files init would change and exit 1 if there are any, without writing (init)
    --tracked-only  Leave out files git does not track (serve, summary, components, validate)
    --find <words>  List only the components whose id or label holds one of the words, quoted as one argument
                    (components)
    --depth <n>     List the components down to this level, 0 is the top (components)
    -h, --help      Show this help`

function fail(message: string): never {
    console.error(message)
    process.exit(1)
}

function readArgs() {
    try {
        return parseArgs({
            allowPositionals: true,
            options: {
                repo: { type: 'string' },
                port: { type: 'string' },
                open: { type: 'boolean', default: false },
                'tracked-only': { type: 'boolean', default: false },
                'text-file': { type: 'string' },
                check: { type: 'boolean', default: false },
                find: { type: 'string' },
                depth: { type: 'string' },
                help: { type: 'boolean', short: 'h' },
            },
        })
    } catch (error) {
        fail(`${errorMessage(error)}\n\n${usage}`)
    }
}

/* Serve */

function parsePort(value: string): number {
    const port = Number(value)
    if (!/^\d+$/.test(value) || port > 65535) fail(`Invalid port: ${value}`)
    return port
}

function isAddressInUse(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
}

async function serve(repo: string, port: number | undefined, trackedOnly: boolean): Promise<void> {
    try {
        const repoRoot = await findRepoRoot(repo)
        const server = await startServer({ repo: repoRoot, port: port ?? defaultPort, trackedOnly }).catch((error: unknown) => {
            if (port !== undefined || !isAddressInUse(error)) throw error
            return startServer({ repo: repoRoot, port: 0, trackedOnly })
        })
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
        recordServer(repoRoot, url)
        stopWhenBuildChanges(process.argv[1])
        console.log(`Dev Bubbles serving ${repo} at ${url}`)
    } catch (error) {
        fail(isAddressInUse(error) ? `Port ${port} is already in use, pick another with --port <n>` : errorMessage(error))
    }
}

async function up(repoRoot: string, open: boolean): Promise<void> {
    const url = await startBackgroundServer(repoRoot)
    console.log(url)
    if (open) openInBrowser(url)
}

/* Summary */

async function summarize(repoRoot: string, trackedOnly: boolean): Promise<string> {
    const { manifestResult, manifest, files, root } = await loadRepo(repoRoot, trackedOnly)
    const { edges, unmatchedCalls } = await createEdgeIndex(repoRoot).update(files, manifest)
    return [
        `${path.basename(repoRoot)}: ${countOf(files.length, 'file')}, ${sumLoc(files)} LOC`,
        section('Directories:', fitByDepth(describeDirectories(buildTree('', files, undefined)), 'deeper folders are left out')),
        section('Top cross-directory imports (importing dir -> imported dir: count):', describeImportPairs(edges)),
        section('Components (id, label: files):', listComponentLines(manifestResult, root, {})),
        section(
            'Components with both sub-components and own files (own files show as an extra leaf named after the component, move them into a sub-component):',
            capList(describeOwnFiles(root)),
        ),
        section('Unmapped files:', manifest?.components.length ? capList(unmappedPaths(root)) : ['all files, components.json has no valid components yet']),
        section('Unmatched HTTP calls:', capList(unmatchedCalls.map(describeCall))),
        section(
            'Code the detector cannot read, so the map has no lines for its imports and calls until you add them to "edges":',
            capList(describeUnreadCode(files)),
        ),
    ].join('\n\n')
}

function section(title: string, lines: string[]): string {
    const body = lines.length > 0 ? lines : ['(none)']
    return [title, ...body.map((line) => `  ${line}`)].join('\n')
}

function capList(lines: string[], narrow?: string): string[] {
    if (lines.length <= listLimit) return lines
    return [...lines.slice(0, listLimit), `... and ${lines.length - listLimit} more${narrow ? `, ${narrow}` : ''}`]
}

type TreeLine = { depth: number, text: string }

// The deepest levels that fit, so a big tree still shows every top-level entry
function fitByDepth(lines: TreeLine[], note: string): string[] {
    const texts = (maxDepth: number) => lines.filter(({ depth }) => depth <= maxDepth).map(({ text }) => text)
    if (lines.length <= listLimit) return texts(Infinity)
    let maxDepth = -1
    while (texts(maxDepth + 1).length <= listLimit) maxDepth++
    if (maxDepth === -1) return capList(texts(0), note)
    const kept = texts(maxDepth)
    return [...kept, `... and ${lines.length - kept.length} more below level ${maxDepth}, ${note}`]
}

function describeDirectories(node: TreeNode, depth = 0): TreeLine[] {
    return (node.children ?? []).filter((child) => child.id !== ownFilesId(node.id)).flatMap((dir) => {
        const dirFiles = fileRefs(dir)
        const text = `${'  '.repeat(depth)}${dir.label}/  ${countOf(dirFiles.length, 'file')}, ${sumLoc(dirFiles)} LOC`
        return [{ depth, text }, ...describeDirectories(dir, depth + 1)]
    })
}

function describeImportPairs(edges: Edge[]): string[] {
    const counts = new Map<string, number>()
    for (const edge of edges) {
        if (edge.kind !== 'import' || !edge.from.startsWith(fileId(''))) continue
        const from = directoryOf(edge.from)
        const to = directoryOf(edge.to)
        const pair = `${from} -> ${to}`
        if (from !== to) counts.set(pair, (counts.get(pair) ?? 0) + 1)
    }
    return [...counts]
        .sort(([pairA, countA], [pairB, countB]) => countB - countA || compareStrings(pairA, pairB))
        .slice(0, importPairLimit)
        .map(([pair, count]) => `${pair}: ${count}`)
}

type ComponentFilter = { find?: string, depth?: number }

function listComponentLines(manifestResult: JsonFileResult<Manifest>, root: TreeNode, filter: ComponentFilter): string[] {
    if (manifestResult.status === 'invalid') return ['components.json is invalid, run dev-bubbles validate']
    if (manifestResult.status === 'missing' || manifestResult.value.components.length === 0) {
        return [`No components yet, write ${configDir}/components.json`]
    }
    const nodes = new Map(flattenTree(root).map((node) => [node.id, node]))
    const entries = listComponents(manifestResult.value.components).map(({ def, depth }) => {
        const node = nodes.get(def.id)
        return { def, depth, line: `${def.id}, ${def.label}: ${node ? fileRefs(node).length : 0}` }
    })
    const narrow = "narrow it with components --find '<words>' or components --depth <n>"
    if (filter.find !== undefined) {
        const words = filter.find.toLowerCase().split(/\s+/).filter(Boolean)
        const found = entries.filter(({ def }) => words.some((word) => `${def.id} ${def.label}`.toLowerCase().includes(word)))
        return found.length > 0 ? capList(found.map(({ line }) => line), narrow) : [`No component matches ${filter.find}`]
    }
    const lines = entries.map(({ depth, line }) => ({ depth, text: `${'  '.repeat(depth)}${line}` }))
    if (filter.depth !== undefined) return capList(lines.filter(({ depth }) => depth <= filter.depth!).map(({ text }) => text), narrow)
    return fitByDepth(lines, narrow)
}

function describeOwnFiles(root: TreeNode): string[] {
    return flattenTree(root).flatMap((node) => {
        const ownFiles = node.children?.find((child) => child.id === ownFilesId(node.id))?.files
        if (node.kind !== 'component' || !ownFiles) return []
        return [`${node.id}, ${node.label}: ${countOf(ownFiles.length, 'file')}`, ...ownFiles.map((file) => `  ${file.path}`)]
    })
}

function describeUnreadCode(files: { path: string }[]): string[] {
    const dirs = new Map<string, { count: number, extensions: Set<string> }>()
    for (const file of files) {
        if (!otherCodeFile.test(file.path)) continue
        const dir = path.posix.dirname(file.path)
        const entry = dirs.get(dir) ?? { count: 0, extensions: new Set<string>() }
        entry.count++
        entry.extensions.add(path.posix.extname(file.path))
        dirs.set(dir, entry)
    }
    return [...dirs]
        .sort(([dirA], [dirB]) => compareStrings(dirA, dirB))
        .map(([dir, { count, extensions }]) => `${dir}/  ${countOf(count, 'file')} (${[...extensions].join(', ')})`)
}

function describeCall(call: UnmatchedCall): string {
    return `${call.file}  ${call.method} ${call.path}`
}

function fileRefs(node: TreeNode): FileRef[] {
    return flattenTree(node).flatMap((child) => child.files ?? [])
}

function countOf(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function sumLoc(items: FileRef[]): number {
    return items.reduce((total, item) => total + item.loc, 0)
}

function directoryOf(nodeId: string): string {
    return path.posix.dirname(nodeId.slice(fileId('').length))
}

async function components(repoRoot: string, trackedOnly: boolean, find: string | undefined, depth: string | undefined): Promise<string> {
    if (depth !== undefined && !/^\d+$/.test(depth)) fail(`Invalid depth: ${depth}`)
    const { manifestResult, root } = await loadRepo(repoRoot, trackedOnly)
    return listComponentLines(manifestResult, root, { find, depth: depth === undefined ? undefined : Number(depth) }).join('\n')
}

/* Validate */

async function validate(repoRoot: string, trackedOnly: boolean): Promise<number> {
    const errors = await findErrors(repoRoot, trackedOnly)
    const verdict = errors.length === 0 ? 'OK' : countOf(errors.length, 'error')
    console.log([...capList(errors), verdict].join('\n'))
    return errors.length === 0 ? 0 : 1
}

/* Main */

const { values, positionals } = readArgs()

if (values.help) {
    console.log(usage)
    process.exit(0)
}

const [command = 'serve', ...args] = positionals
if (!commands.has(command)) fail(`Unknown command: ${command}\n\n${usage}`)

if (command === 'hook') {
    // A failing hook must never get in the way of the user's Claude Code session
    process.on('uncaughtException', () => process.exit(0))
    // Claude Code names the project, while the working directory follows the session's cd
    if (hooksEnabled(process.env)) await runHook(args[0], process.env.CLAUDE_PROJECT_DIR || process.cwd())
} else {
    const repoArg = command === 'bug' ? undefined : args[0]
    if (command !== 'bug' && args.length > 1) fail(`Unexpected arguments: ${args.slice(1).join(' ')}\n\n${usage}`)
    if (values['text-file'] !== undefined && !(command === 'bug' && ['open', 'mark'].includes(args[0]))) {
        fail('--text-file only works with bug open and bug mark')
    }
    if (values.check && command !== 'init') fail('--check only works with init')

    const repo = path.resolve(repoArg ?? values.repo ?? process.env.DEV_BUBBLES_REPO ?? process.cwd())
    if (!fs.statSync(repo, { throwIfNoEntry: false })?.isDirectory()) {
        fail(`Not a directory: ${repo}`)
    }

    const trackedOnly = values['tracked-only']

    if (command === 'serve') {
        await serve(repo, values.port === undefined ? undefined : parsePort(values.port), trackedOnly)
    } else {
        try {
            const repoRoot = await findRepoRoot(repo)
            if (command === 'init') process.exitCode = init(repoRoot, values.check)
            else if (command === 'up') await up(repoRoot, values.open)
            else if (command === 'down') console.log(await stopBackgroundServer(repoRoot))
            else if (command === 'bug') console.log(await runBugCommand(repoRoot, args, values['text-file']))
            else if (command === 'summary') console.log(await summarize(repoRoot, trackedOnly))
            else if (command === 'components') console.log(await components(repoRoot, trackedOnly, values.find, values.depth))
            else process.exitCode = await validate(repoRoot, trackedOnly)
        } catch (error) {
            fail(errorMessage(error))
        }
    }
}
