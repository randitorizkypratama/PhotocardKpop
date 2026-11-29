import { describe, expect, it, vi } from 'vitest'
import { readEdition, editionWindow } from '../scripts/hibiki-news/manifest'

function article(id: string) {
  return {
    id, status: 'published' as const, artistId: 'ive', title: 'IVE di Seoul',
    dek: 'IVE tampil di Seoul pada 29 November.', publishedAt: '2026-11-29T01:00:00Z',
  }
}

describe('Hibiki News', () => {
  it('uses inclusive Jakarta dates with an exclusive upper bound', () => {
    expect(editionWindow('2026-11-29')).toEqual({
      start: '2026-11-29', end: '2026-11-29',
      since: '2026-11-28T17:00:00.000Z', until: '2026-11-29T17:00:00.000Z',
    })
    expect(editionWindow('2026-11-23', '2026-11-29').until).toBe('2026-11-29T17:00:00.000Z')
    expect(() => editionWindow('2026-02-30')).toThrow()
    expect(() => editionWindow('2026-11-29', '2026-11-28')).toThrow()
  })

  it('covers all unique rewrite IDs without merging shared headlines', async () => {
    const load = vi.fn().mockResolvedValue([
      article('1'), article('1'), { ...article('2'), artistId: 'hearts2hearts' },
    ])
    const sources = vi.fn().mockResolvedValue([])
    const images = vi.fn().mockResolvedValue([])
    const window = editionWindow('2026-11-29')
    const result = await readEdition(window, { load, sources, images })
    expect(load).toHaveBeenCalledWith(window.since, window.until)
    expect(result.stories.map(story => [story.id, story.group, story.visual.kind])).toEqual([
      ['1', 'IVE', 'headline'], ['2', 'Hearts2Hearts', 'headline'],
    ])
    expect(result.stories[0]?.narration).toContain('Seoul pada 29 November')
    expect(sources).toHaveBeenCalledTimes(2)
  })

  it('reports empty editions and propagates read failures', async () => {
    const load = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'))
    const store = { load, sources: vi.fn(), images: vi.fn() }
    const window = editionWindow('2026-11-29')
    expect((await readEdition(window, store)).stories).toEqual([])
    await expect(readEdition(window, store)).rejects.toThrow('offline')
  })
})
