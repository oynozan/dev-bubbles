import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { findGitPath } from '../server/inventory.ts'
import { configDir, readJsonFile, writeJsonFile } from '../server/json-file.ts'

type ServerInfo = z.infer<typeof serverFileSchema>

const serverFileSchema = z.object({ pid: z.number().int().positive(), url: z.string() })
const answerTimeoutMs = 1000
const startTimeoutMs = 10_000
const pollMs = 200
// Past the longest a holder can wait for its server, so a reused pid cannot keep a dead lock alive
const lockStaleMs = startTimeoutMs + 5000
const buildCheckMs = 1000

export function serverLogPath(repoRoot: string): string {
    return path.join(repoRoot, configDir, 'server.log')
}

function serverFilePath(repoRoot: string): string {
    return path.join(repoRoot, configDir, 'server.json')
}

function readServerFile(repoRoot: string): ServerInfo | undefined {
    const result = readJsonFile(serverFilePath(repoRoot), serverFileSchema)
    return result.status === 'ok' ? result.value : undefined
}

export function recordServer(repoRoot: string, url: string): void {
    writeJsonFile(serverFilePath(repoRoot), { pid: process.pid, url })
    process.on('exit', () => {
        // A server started later for the same repo may own the file by now
        if (readServerFile(repoRoot)?.pid === process.pid) fs.rmSync(serverFilePath(repoRoot), { force: true })
    })
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit())
}

// The CLI file stands for the build. A server must outlive neither a rebuild, which would mix its old API with the new
// web app, nor a deleted clone, which leaves no command to stop it, so the next session or up starts the current one.
export function stopWhenBuildChanges(cliFile: string | undefined): void {
    if (!cliFile) return
    const stamp = () => {
        const stats = fs.statSync(cliFile, { throwIfNoEntry: false })
        return stats ? `${stats.mtimeMs}:${stats.size}` : undefined
    }
    const started = stamp()
    if (started === undefined) return
    setInterval(() => {
        if (stamp() === started) return
        console.log(`Dev Bubbles stopped because ${cliFile} changed or was removed`)
        process.exit(0)
    }, buildCheckMs).unref()
}

// The URL check catches a stale file whose pid the system has since given to another process
async function findRunningServer(repoRoot: string): Promise<ServerInfo | undefined> {
    const server = readServerFile(repoRoot)
    return server && isAlive(server.pid) && await answers(server.url) ? server : undefined
}

// Two sessions starting together would each spawn a server, and the one that loses server.json would run on unseen
export async function startBackgroundServer(repoRoot: string): Promise<string> {
    const running = await findRunningServer(repoRoot)
    if (running) return running.url
    // In the git dir, so the lock is per worktree and needs no gitignore entry
    const lockPath = await findGitPath(repoRoot, 'dev-bubbles/server.lock').catch(() => undefined)
    const deadline = Date.now() + startTimeoutMs
    let lock = lockPath ? takeLock(lockPath) : 'unavailable'
    while (lock === 'busy') {
        await delay(pollMs)
        const server = await findRunningServer(repoRoot)
        if (server) return server.url
        if (Date.now() > deadline) throw new Error(`Another process is starting the Dev Bubbles server, see ${serverLogPath(repoRoot)}`)
        lock = takeLock(lockPath!)
    }
    try {
        // The holder before us may have started it while this waited
        const server = await findRunningServer(repoRoot)
        return server ? server.url : await spawnServer(repoRoot)
    } finally {
        if (lock === 'held') fs.rmSync(lockPath!, { force: true })
    }
}

// Exclusive create, so only one process at a time spawns. A lock whose holder died is taken over, and a git dir
// that cannot hold a lock leaves the start unlocked as before.
function takeLock(lockPath: string): 'held' | 'busy' | 'unavailable' {
    try {
        fs.mkdirSync(path.dirname(lockPath), { recursive: true })
        fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' })
        return 'held'
    } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) return 'unavailable'
    }
    try {
        // An empty file is a lock still being written, so only a dead holder or a lock past its time is stale
        const holder = Number(fs.readFileSync(lockPath, 'utf8').trim())
        const age = Date.now() - fs.statSync(lockPath).mtimeMs
        if (age >= lockStaleMs || (Number.isInteger(holder) && holder > 0 && !isAlive(holder))) fs.rmSync(lockPath, { force: true })
    } catch {
        // Released between the create and the read, the next try takes it
    }
    return 'busy'
}

async function spawnServer(repoRoot: string): Promise<string> {
    fs.rmSync(serverFilePath(repoRoot), { force: true })
    fs.mkdirSync(path.join(repoRoot, configDir), { recursive: true })
    const log = fs.openSync(serverLogPath(repoRoot), 'a')
    // The exec arguments keep the tsx loader when the CLI runs from source
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1], 'serve', repoRoot], {
        detached: true,
        windowsHide: true,
        stdio: ['ignore', log, log],
    })
    fs.closeSync(log)
    child.unref()
    const deadline = Date.now() + startTimeoutMs
    while (Date.now() < deadline && child.exitCode === null) {
        await delay(pollMs)
        const server = await findRunningServer(repoRoot)
        if (server) return server.url
    }
    throw new Error(`The Dev Bubbles server did not start, see ${serverLogPath(repoRoot)}`)
}

export async function stopBackgroundServer(repoRoot: string): Promise<string> {
    const recorded = readServerFile(repoRoot)
    const running = await findRunningServer(repoRoot)
    if (running) process.kill(running.pid)
    fs.rmSync(serverFilePath(repoRoot), { force: true })
    if (running) return `Stopped the Dev Bubbles server at ${running.url} (pid ${running.pid})`
    if (recorded) return `The Dev Bubbles server in ${configDir}/server.json was no longer running, removed the file`
    return 'No Dev Bubbles server is running for this repo'
}

export function openInBrowser(url: string): void {
    const [command, ...args] = process.platform === 'win32'
        ? ['cmd', '/c', 'start', '', url]
        : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
    spawn(command, args, { stdio: 'ignore', windowsHide: true })
        .on('error', () => console.error(`Could not open a browser, open ${url} by hand`))
        .unref()
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        return error instanceof Error && 'code' in error && error.code === 'EPERM'
    }
}

async function answers(url: string): Promise<boolean> {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(answerTimeoutMs) })
        await response.body?.cancel()
        return true
    } catch {
        return false
    }
}
