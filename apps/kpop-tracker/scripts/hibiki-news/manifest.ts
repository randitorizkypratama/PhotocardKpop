import { isRenderableMediaUrl, validateExternalUrl } from '../../server/utils/news/url'
import type { NewsRewrite, RewriteImageInput, RewriteSourceInput } from '../../server/utils/news/rewrite/types'

const groups = new Map(Object.entries({ ive: 'IVE', aespa: 'aespa', hearts2hearts: 'Hearts2Hearts' }))
const dayMs = 86_400_000

function jakartaMidnight(date: string): number {
  const utc = new Date(`${date}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(utc.valueOf()) || utc.toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid edition date: ${date}`)
  }
  return Date.parse(`${date}T00:00:00+07:00`)
}

export function editionWindow(start: string, end = start) {
  const since = jakartaMidnight(start)
  const last = jakartaMidnight(end)
  if (last < since) throw new Error('Edition end precedes the start')
  return { start, end, since: new Date(since).toISOString(), until: new Date(last + dayMs).toISOString() }
}

type EditionWindow = ReturnType<typeof editionWindow>
type EditionRewrite = Pick<NewsRewrite, 'id' | 'status' | 'artistId' | 'title' | 'dek' | 'publishedAt'>

interface EditionStore {
  load(since: string, until: string): Promise<EditionRewrite[]>
  sources(id: string): Promise<RewriteSourceInput[]>
  images(id: string): Promise<RewriteImageInput[]>
}

interface Story {
  id: string
  group: string
  title: string
  publishedAt: string
  narration: string
  origin: 'tracker'
  sources: RewriteSourceInput[]
  visual: { kind: 'image', image: RewriteImageInput } | { kind: 'headline' }
}

export async function readEdition(window: EditionWindow, store: EditionStore) {
  const rows = await store.load(window.since, window.until)
  const stories = new Map<string, Story>()

  for (const row of rows) {
    const group = groups.get(row.artistId.toLowerCase())
    if (row.status !== 'published' || !group || !row.publishedAt || stories.has(row.id)) continue
    const published = Date.parse(row.publishedAt)
    if (!(published >= Date.parse(window.since) && published < Date.parse(window.until))) continue
    const [sources, images] = await Promise.all([store.sources(row.id), store.images(row.id)])
    const image = images.find(item => item.creditText?.trim() && isRenderableMediaUrl(item.imageUrl) && validateExternalUrl(item.sourceUrl).ok)
    const title = row.title.trim()
    const narration = [title, row.dek.trim()].filter(Boolean)
      .map(line => /[.!?…]$/.test(line) ? line : `${line}.`).join(' ')
    if (!title) throw new Error(`Missing headline for rewrite ${row.id}`)
    stories.set(row.id, {
      id: row.id, group, title, publishedAt: row.publishedAt, narration, origin: 'tracker',
      sources: sources.filter(source => validateExternalUrl(source.sourceUrl).ok),
      visual: image ? { kind: 'image', image } : { kind: 'headline' },
    })
  }

  return { version: 1, timezone: 'Asia/Jakarta', window, stories: [...stories.values()] }
}
