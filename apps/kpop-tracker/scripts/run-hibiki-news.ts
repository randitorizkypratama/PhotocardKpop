import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  getRewriteBySlug,
  listPublishedRewritesInWindow,
  listRewriteImages,
  listRewriteSources,
} from '../server/utils/news/rewrite/store'
import { editionWindow, readEdition } from './hibiki-news/manifest'
import { recapSlug } from '../server/utils/news/rewrite/digest'

const [start, end, ...extra] = process.argv.slice(2)
if (!start || extra.length) throw new Error('Usage: bun run scripts/run-hibiki-news.ts START [END]')
if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
  throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required')
}

const window = editionWindow(start, end)
const recapWeek = process.env.HIBIKI_NEWS_RECAP_WEEK
if (recapWeek) editionWindow(recapWeek)
const manifest = await readEdition(window, {
  load: recapWeek
    ? async () => (await Promise.all(['aespa', 'hearts2hearts', 'ive'].map(group =>
        getRewriteBySlug(recapSlug(group, recapWeek)),
      ))).filter(rewrite => rewrite !== null)
    : listPublishedRewritesInWindow,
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
