import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'

export const configDir = '.dev'

export type JsonFileResult<T> =
    | { status: 'missing' }
    | { status: 'ok', value: T }
    | { status: 'invalid', errors: string[] }

export function readJsonFile<T>(filePath: string, schema: z.ZodType<T>): JsonFileResult<T> {
    const fileName = path.basename(filePath)
    let data: unknown
    try {
        // Some Windows editors save JSON with a byte order mark that JSON.parse rejects
        data = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
        if (isMissingFile(error)) return { status: 'missing' }
        return { status: 'invalid', errors: [`${fileName}: ${errorMessage(error)}`] }
    }
    const result = schema.safeParse(data)
    if (result.success) return { status: 'ok', value: result.data }
    const errors = result.error.issues.map((issue) => formatError(fileName, formatJsonPath(issue.path), issue.message))
    return { status: 'invalid', errors }
}

// Four spaces as the skill asks, so the agent and the tool never reindent each other's files
export function formatJson(value: unknown): string {
    return `${JSON.stringify(value, null, 4)}\n`
}

// Through a temp file and a rename, so the watcher never reads a half-written file
export function writeJsonFile(filePath: string, value: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const tempPath = `${filePath}.${process.pid}.tmp`
    try {
        fs.writeFileSync(tempPath, formatJson(value))
        fs.renameSync(tempPath, filePath)
    } catch (error) {
        fs.rmSync(tempPath, { force: true })
        throw error
    }
}

function formatJsonPath(keys: readonly PropertyKey[]): string {
    return keys.map((key, index) => {
        if (typeof key === 'number') return `[${key}]`
        const name = String(key)
        if (!/^[A-Za-z_$][\w$]*$/.test(name)) return `[${JSON.stringify(name)}]`
        return index === 0 ? name : `.${name}`
    }).join('')
}

function formatError(fileName: string, jsonPath: string, message: string): string {
    return jsonPath ? `${fileName}: ${jsonPath}: ${message}` : `${fileName}: ${message}`
}

function isMissingFile(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
