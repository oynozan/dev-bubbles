import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import micromatch from 'micromatch'
import { describe, expect, it } from 'vitest'
import type { ComponentDef, Manifest, TreeNode } from '../shared/schema.ts'
import { buildTree, checkManifest, flattenTree, globPrefix, listComponents, treeIds } from './components.ts'
import type { InventoryFile } from './inventory.ts'

function files(...paths: string[]): InventoryFile[] {
    return paths.map((path) => ({ path, loc: 10, mtimeMs: 0, size: 100 }))
}

function manifest(components: ComponentDef[], extra: Partial<Manifest> = {}): Manifest {
    return { version: 1, components, ...extra }
}

function ownerOf(root: TreeNode, filePath: string): string | undefined {
    return flattenTree(root).find((node) => node.files?.some((file) => file.path === filePath))?.id
}

function childIds(node: TreeNode | undefined): string[] {
    return node?.children?.map((child) => child.id) ?? []
}

function filePaths(node: TreeNode | undefined): string[] {
    return node?.files?.map((file) => file.path) ?? []
}

const authWithGoogle: ComponentDef = {
    id: 'auth', label: 'Auth', include: ['src/auth/**'], children: [
        { id: 'auth.google', label: 'Google', include: ['src/auth/oauth/google/**'] },
    ],
}

describe('buildTree without components', () => {
    it('groups files into directories sorted by name with the own files of a directory in a last leaf', () => {
        const root = buildTree('repo', files('src/b.ts', 'README.md', 'src/a.ts', 'src/lib/x.ts', 'a.txt'), undefined)
        expect(root).toMatchObject({ id: 'dir:', kind: 'dir', label: 'repo', path: '' })
        expect(childIds(root)).toEqual(['dir:src', 'own:dir:'])
        expect(root.children?.[1]).toEqual({
            id: 'own:dir:',
            kind: 'dir',
            label: 'repo',
            path: '',
            files: [{ path: 'README.md', loc: 10 }, { path: 'a.txt', loc: 10 }],
        })
        const src = root.children?.[0]
        expect(src).toMatchObject({ kind: 'dir', label: 'src', path: 'src' })
        expect(src?.files).toBeUndefined()
        expect(childIds(src)).toEqual(['dir:src/lib', 'own:dir:src'])
        expect(src?.children?.[0]).toEqual({
            id: 'dir:src/lib', kind: 'dir', label: 'lib', path: 'src/lib', files: [{ path: 'src/lib/x.ts', loc: 10 }],
        })
        expect(src?.children?.[1]).toMatchObject({ kind: 'dir', label: 'src', path: 'src' })
        expect(filePaths(src?.children?.[1])).toEqual(['src/a.ts', 'src/b.ts'])
    })

    it('keeps the root a group when every file sits at the top', () => {
        const root = buildTree('repo', files('b.ts', 'a.ts'), undefined)
        expect(childIds(root)).toEqual(['own:dir:'])
        expect(filePaths(root.children?.[0])).toEqual(['a.ts', 'b.ts'])
    })

    it('returns an empty root for an empty repo', () => {
        expect(buildTree('repo', [], undefined)).toEqual({ id: 'dir:', kind: 'dir', label: 'repo', path: '', children: [] })
    })

    it('treats a manifest with zero components like no manifest', () => {
        const input = files('src/a.ts')
        expect(buildTree('repo', input, manifest([]))).toEqual(buildTree('repo', input, undefined))
    })
})

describe('buildTree assignment', () => {
    it('gives a file to the deepest matching component', () => {
        const root = buildTree('repo', files('src/auth/session.ts', 'src/auth/oauth/google/client.ts'), manifest([authWithGoogle]))
        expect(ownerOf(root, 'src/auth/session.ts')).toBe('own:auth')
        expect(ownerOf(root, 'src/auth/oauth/google/client.ts')).toBe('auth.google')
    })

    it('breaks a tie at the same depth by document order', () => {
        const root = buildTree('repo', files('src/lib/url.ts'), manifest([
            { id: 'first', label: 'First', include: ['src/**'] },
            { id: 'second', label: 'Second', include: ['src/lib/**'] },
        ]))
        expect(ownerOf(root, 'src/lib/url.ts')).toBe('first')
    })

    it('skips components whose exclude matches the file', () => {
        const root = buildTree('repo', files('src/lib/url.ts', 'src/lib/url.test.ts'), manifest([
            { id: 'lib', label: 'lib', include: ['src/lib/**'], exclude: ['**/*.test.ts'] },
            { id: 'tests', label: 'Tests', include: ['**/*.test.ts'] },
        ]))
        expect(ownerOf(root, 'src/lib/url.ts')).toBe('lib')
        expect(ownerOf(root, 'src/lib/url.test.ts')).toBe('tests')
    })

    it('matches dot files', () => {
        const root = buildTree('repo', files('.github/workflows/ci.yml'), manifest([
            { id: 'ci', label: 'CI', include: ['.github/**'] },
        ]))
        expect(ownerOf(root, '.github/workflows/ci.yml')).toBe('ci')
    })

    it('keeps every file it is given, since ignore globs are applied by the inventory', () => {
        const root = buildTree('repo', files('package-lock.json'), manifest(
            [{ id: 'app', label: 'App', include: ['**'] }],
            { ignore: ['**/package-lock.json'] },
        ))
        expect(ownerOf(root, 'package-lock.json')).toBe('app')
    })
})

describe('buildTree grouping', () => {
    it('makes a component without sub-components a leaf with its files sorted by path', () => {
        const root = buildTree('repo', files('src/lib/url.ts', 'src/lib/a/b.ts', 'src/lib/http.ts'), manifest([
            { id: 'lib', label: 'Helpers', include: ['src/lib/**'] },
        ]))
        expect(root.children).toEqual([{
            id: 'lib',
            kind: 'component',
            label: 'Helpers',
            files: [{ path: 'src/lib/a/b.ts', loc: 10 }, { path: 'src/lib/http.ts', loc: 10 }, { path: 'src/lib/url.ts', loc: 10 }],
        }])
    })

    it('puts the own files of a component with sub-components in a last leaf named after it', () => {
        const root = buildTree('repo', files('src/auth/session.ts', 'src/auth/oauth/google/client.ts'), manifest([authWithGoogle]))
        const auth = root.children?.[0]
        expect(auth?.files).toBeUndefined()
        expect(childIds(auth)).toEqual(['auth.google', 'own:auth'])
        expect(auth?.children?.[1]).toEqual({
            id: 'own:auth', kind: 'component', label: 'Auth', files: [{ path: 'src/auth/session.ts', loc: 10 }],
        })
    })

    it('puts files that match no component in one Unmapped leaf', () => {
        const root = buildTree('repo', files('src/lib/url.ts', 'web/src/App.tsx', 'web/main.tsx', 'README.md'), manifest([
            { id: 'lib', label: 'lib', include: ['src/lib/**'] },
        ]))
        expect(childIds(root)).toEqual(['lib', 'unmapped'])
        expect(root.children?.[1]).toEqual({
            id: 'unmapped',
            kind: 'component',
            label: 'Unmapped',
            files: [{ path: 'README.md', loc: 10 }, { path: 'web/main.tsx', loc: 10 }, { path: 'web/src/App.tsx', loc: 10 }],
        })
    })

    it('leaves out Unmapped when every file is mapped', () => {
        const root = buildTree('repo', files('src/a.ts'), manifest([{ id: 'src', label: 'src', include: ['src/**'] }]))
        expect(childIds(root)).toEqual(['src'])
    })

    it('drops components with no files in their subtree', () => {
        const root = buildTree('repo', files('src/auth/session.ts'), manifest([
            {
                id: 'auth', label: 'Auth', include: ['src/auth/**'], children: [
                    { id: 'auth.apple', label: 'Apple', include: ['src/auth/oauth/apple/**'] },
                ],
            },
            { id: 'billing', label: 'Billing', include: ['src/billing/**'] },
        ]))
        expect(childIds(root)).toEqual(['auth'])
        expect(root.children?.[0].children).toBeUndefined()
        expect(filePaths(root.children?.[0])).toEqual(['src/auth/session.ts'])
    })

    it('keeps a parent whose files all belong to its children', () => {
        const root = buildTree('repo', files('src/auth/oauth/google/client.ts'), manifest([authWithGoogle]))
        expect(childIds(root)).toEqual(['auth'])
        expect(childIds(root.children?.[0])).toEqual(['auth.google'])
        expect(root.children?.[0].files).toBeUndefined()
    })
})

describe('treeIds', () => {
    it('lists every bubble id and the file id of every file reference', () => {
        const input = files('src/auth/session.ts', 'src/auth/oauth/google/client.ts', 'README.md')
        const ids = treeIds(buildTree('repo', input, manifest([authWithGoogle])))
        expect([...ids].sort()).toEqual([
            'auth',
            'auth.google',
            'dir:',
            'file:README.md',
            'file:src/auth/oauth/google/client.ts',
            'file:src/auth/session.ts',
            'own:auth',
            'unmapped',
        ])
    })
})

describe('checkManifest', () => {
    it('accepts unique ids and known http edge ends', () => {
        const valid = manifest(
            [{ id: 'web', label: 'Web', include: ['web/**'] }, { id: 'api', label: 'API', include: ['src/api/**'] }],
            { httpEdges: [{ from: 'web', to: 'api' }] },
        )
        expect(checkManifest(valid)).toEqual([])
    })

    it('reports duplicate ids with their JSON path', () => {
        const errors = checkManifest(manifest([
            { id: 'auth', label: 'Auth', include: [], children: [{ id: 'auth', label: 'Again', include: [] }] },
        ]))
        expect(errors).toEqual(['components.json: components[0].children[0].id: duplicate component id auth'])
    })

    it('reports http edges that point at unknown components', () => {
        const errors = checkManifest(manifest(
            [{ id: 'web', label: 'Web', include: [] }],
            { httpEdges: [{ from: 'web', to: 'api.billing' }] },
        ))
        expect(errors).toEqual(['components.json: httpEdges[0].to: unknown component id api.billing'])
    })
})

// Every file used to run every glob, which took half a second per hook on a repo with 500 components
describe('glob index', () => {
    const tricky = [
        'src/**', 'src/*', 'package.json', '*', '**', '**/*.snap', './src/**', 'src/', 'src/**/', '!src/**',
        'src/server/{auth,billing}/**', '{src,web}/**', 'src/app/(app)/**', 'src/app/[id]/route.ts', 'src/\\(app\\)/**',
        'src/@(auth|web)/**', 'migrations/*task*.sql', 'a/b?c/**', '.claude/**', 'src/**/*.test.ts', 'src/./a.ts', 'src/../web/**',
    ]
    const paths = [
        'src', 'src/a.ts', 'src/server/auth/x.ts', 'src/server/billing/y.ts', 'srcx/a.ts', 'web/src/App.tsx',
        'package.json', 'package.json.bak', 'a.snap', 'deep/x.snap', 'src/app/(app)/page.tsx', 'src/app/app/page.tsx',
        'src/app/[id]/route.ts', 'src/app/i/route.ts', 'src/(app)/x.ts', 'src/auth/x.ts', 'migrations/012_task_links.sql',
        'migrations/x/task.sql', 'a/bxc/d.ts', '.claude/settings.json', 'src/x/y.test.ts', '.dev/components.json', 'web/x.ts',
    ]

    function matchesOutsidePrefix(glob: string, filePaths: string[]): string[] {
        const prefix = globPrefix(glob)
        return filePaths.filter((filePath) => micromatch.isMatch(filePath, glob, { dot: true })
            && !(prefix === '' || filePath === prefix || filePath.startsWith(`${prefix}/`)))
    }

    it('never puts a path a glob matches outside the glob\'s literal folders', () => {
        for (const glob of tricky) expect([glob, matchesOutsidePrefix(glob, paths)]).toEqual([glob, []])
        expect(globPrefix('src/server/{auth,billing}/**')).toBe('src/server')
        expect(globPrefix('package.json')).toBe('package.json')
        expect(globPrefix('!src/**')).toBe('')
        expect(globPrefix('**/*.snap')).toBe('')
        expect(globPrefix('src/app/\\(app\\)/**')).toBe('src/app')
    })

    it('holds for every glob of this repo\'s own map and every file it tracks', () => {
        const ownMap = JSON.parse(fs.readFileSync(new URL('../.dev/components.json', import.meta.url), 'utf8')) as Manifest
        const repoFiles = execFileSync('git', ['ls-files'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).split('\n').filter(Boolean)
        const globs = listComponents(ownMap.components).flatMap(({ def }) => [...def.include, ...(def.exclude ?? [])])
        expect(globs.length).toBeGreaterThan(10)
        for (const glob of globs) expect([glob, matchesOutsidePrefix(glob, repoFiles)]).toEqual([glob, []])
    })

    it('assigns every file to the same component as checking every glob would', () => {
        const defs: ComponentDef[] = [
            { id: 'root', label: 'Root', include: ['*', 'package.json'] },
            {
                id: 'src', label: 'Src', include: ['src/**', './src/**'], children: [
                    { id: 'src.server', label: 'Server', include: ['src/server/{auth,billing}/**'], exclude: ['src/server/auth/skip.ts'] },
                    { id: 'src.tests', label: 'Tests', include: ['**/*.test.ts'] },
                    { id: 'src.app', label: 'App', include: ['src/app/(app)/**', 'src/app/[id]/route.ts', 'src/@(auth|web)/**'] },
                    { id: 'src.rest', label: 'Rest', include: ['src/**', '!src/server/**'] },
                ],
            },
            { id: 'snaps', label: 'Snapshots', include: ['**/*.snap'] },
            { id: 'odd', label: 'Odd', include: ['src/\\(app\\)/**', 'src/./a.ts', 'a/b?c/**', 'migrations/*task*.sql'] },
        ]
        const filePaths = [...paths, 'src/server/auth/skip.ts', 'src/server/auth/a.test.ts', 'src/server/other/x.ts', 'src/web/y.ts']
        const compiled = listComponents(defs).map(({ def, depth }) => ({
            def, depth,
            matches: (filePath: string) => def.include.some((glob) => micromatch.isMatch(filePath, glob, { dot: true }))
                && !(def.exclude ?? []).some((glob) => micromatch.isMatch(filePath, glob, { dot: true })),
        }))
        const naiveOwner = (filePath: string) => {
            let owner: (typeof compiled)[number] | undefined
            for (const component of compiled) if ((!owner || component.depth > owner.depth) && component.matches(filePath)) owner = component
            return owner?.def.id ?? 'unmapped'
        }
        const root = buildTree('repo', files(...filePaths), manifest(defs))
        for (const filePath of filePaths) {
            expect([filePath, ownerOf(root, filePath)?.replace(/^own:/, '')]).toEqual([filePath, naiveOwner(filePath)])
        }
    })
})
