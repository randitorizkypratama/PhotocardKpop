import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  listPublishedRewritesInWindow,
  listRewriteImages,
  listRewriteSources,
} from '../server/utils/news/rewrite/store'
import { editionWindow, readEdition } from './hibiki-news/manifest'

const [start, end, ...extra] = process.argv.slice(2)
if (!start || extra.length) throw new Error('Usage: bun run scripts/run-hibiki-news.ts START [END]')
if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
  throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required')
}

const window = editionWindow(start, end)
const manifest = await readEdition(window, {
  load: listPublishedRewritesInWindow,
  images: listRewriteImages,
  sources: listRewriteSources,
})
const out = process.env.HIBIKI_NEWS_OUTPUT || 'hibiki-news-output'
await mkdir(out, { recursive: true })
const filename = join(out, `hibiki-news-${window.start}_${window.end}.json`)
const temporary = `${filename}.${randomUUID()}.tmp`
try {
  await writeFile(temporary, JSON.stringify(manifest, null, 2) + '\n')
  await rename(temporary, filename)
} finally {
  await rm(temporary, { force: true })
}
console.log(`${filename} (${manifest.stories.length} stories)`)
