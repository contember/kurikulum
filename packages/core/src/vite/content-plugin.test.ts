import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build, resolveConfig } from 'vite'
import { CONTENT_BUNDLE_ALIAS } from './content-bundle-alias.ts'
import { contentPlugin } from './content-plugin.ts'

describe('contentPlugin outFile', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = realpathSync(mkdtempSync(join(tmpdir(), 'kurikulum-content-')))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const outFileOf = (root: string) => join(root, 'node_modules/.kurikulum/content.mjs')

  function createCourse(root: string) {
    for (const locale of ['cs', 'en']) {
      mkdirSync(join(root, 'src/content', locale), { recursive: true })
      writeFileSync(join(root, 'src/content', locale, 'index.ts'), `export const title: string = 'title-${locale}'\n`)
    }
    writeFileSync(
      join(root, 'main.js'),
      `import { bundles } from '${CONTENT_BUNDLE_ALIAS}'\nconsole.log(bundles.cs.title, bundles.en.title)\n`,
    )
  }

  /** Runs only the plugin's config phase, which writes the file. */
  async function generate(root: string, preserveSymlinks = false): Promise<string> {
    await resolveConfig({
      root,
      configFile: false,
      logLevel: 'silent',
      resolve: { preserveSymlinks },
      plugins: [contentPlugin({ locale: 'auto', outFile: outFileOf(root) })],
    }, 'build')
    return readFileSync(outFileOf(root), 'utf-8')
  }

  /** Bundles the course from the file already on disk; rejects when an import does not resolve. */
  async function expectResolves(root: string, preserveSymlinks = false) {
    const result = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: { [CONTENT_BUNDLE_ALIAS]: outFileOf(root) }, preserveSymlinks },
      build: { write: false, rolldownOptions: { input: join(root, 'main.js') } },
    })
    const code = JSON.stringify(result)
    expect(code).toContain('title-cs')
    expect(code).toContain('title-en')
  }

  /** Makes `from` reachable only under `to`, as a second mount of it would be. */
  function remount(from: string, to: string) {
    mkdirSync(dirname(to), { recursive: true })
    renameSync(from, to)
  }

  it('resolves under a second path to the same project', async () => {
    const first = join(tmpDir, 'first')
    const second = join(tmpDir, 'other/depth/second')
    createCourse(first)

    const written = await generate(first)
    expect(written).toContain('from "../../src/content/cs/index.ts"')
    await expectResolves(first)

    remount(first, second)
    await expectResolves(second)
    expect(await generate(second)).toBe(written)
  })

  it('resolves under the real path when generated through a symlink to the project', async () => {
    const real = join(tmpDir, 'real/course')
    const link = join(tmpDir, 'link')
    createCourse(real)
    symlinkSync(real, link)

    await generate(link)
    await expectResolves(link)

    rmSync(link)
    await expectResolves(real)
  })

  for (const preserveSymlinks of [false, true]) {
    it(`resolves under both paths with a symlinked node_modules (preserveSymlinks: ${preserveSymlinks})`, async () => {
      const first = join(tmpDir, 'first')
      const second = join(tmpDir, 'other/depth/second')
      createCourse(join(first, 'course'))
      mkdirSync(join(first, 'store/deps/node_modules'), { recursive: true })
      symlinkSync('../store/deps/node_modules', join(first, 'course/node_modules'))

      await generate(join(first, 'course'), preserveSymlinks)
      await expectResolves(join(first, 'course'), preserveSymlinks)

      remount(first, second)
      await expectResolves(join(second, 'course'), preserveSymlinks)
    })
  }

  it('resolves under a second path when the content directory is a symlink out of the project', async () => {
    const first = join(tmpDir, 'first')
    const second = join(tmpDir, 'other/depth/second')
    createCourse(first)
    renameSync(join(first, 'src/content'), join(tmpDir, 'shared'))
    symlinkSync(join(tmpDir, 'shared'), join(first, 'src/content'))

    await generate(first)
    await expectResolves(first)

    remount(first, second)
    await expectResolves(second)
  })

  it('writes a ./ prefix when the content lies beside the file', async () => {
    createCourse(tmpDir)
    const outFile = join(tmpDir, 'src/content.mjs')
    await resolveConfig({
      root: tmpDir,
      configFile: false,
      logLevel: 'silent',
      plugins: [contentPlugin({ locale: 'cs', outFile })],
    }, 'build')
    expect(readFileSync(outFile, 'utf-8')).toContain('from "./content/cs/index.ts"')
  })
})
