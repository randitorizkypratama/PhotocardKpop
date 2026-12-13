import { getTursoClient } from '../server/utils/turso'
import { ARTIST_IDS } from '../server/utils/news/types'
import { recapSlug } from '../server/utils/news/rewrite/digest'

const db = getTursoClient()
const transaction = await db.transaction('write')
const draftFilter = "status = 'draft' AND provider = 'gemini' AND published_at IS NULL"
const matchingDraftIds = `SELECT id FROM news_rewrites WHERE ${draftFilter}`

try {
  for (const artistId of ARTIST_IDS) {
    const slug = recapSlug(artistId, '2026-12-07')
    const result = await transaction.execute({
      sql: "SELECT id FROM news_rewrites WHERE slug = ? AND status = 'published' AND published_at IS NOT NULL",
      args: [slug],
    })
    if (result.rows.length !== 1) throw new Error(`Required published recap missing: ${slug}`)
  }

  await transaction.execute(`DELETE FROM news_rewrite_sources WHERE rewrite_id IN (${matchingDraftIds})`)
  await transaction.execute(`DELETE FROM news_rewrite_images WHERE rewrite_id IN (${matchingDraftIds})`)
  const deleted = await transaction.execute(`DELETE FROM news_rewrites WHERE ${draftFilter}`)
  const remaining = await transaction.execute(matchingDraftIds)
  if (remaining.rows.length) throw new Error('Some unpublished AI drafts remain')

  await transaction.commit()
  console.log(`Deleted ${deleted.rowsAffected} unpublished AI drafts. Verified all three published recaps before deletion.`)
} catch (error) {
  await transaction.rollback()
  throw error
} finally {
  transaction.close()
  db.close()
}
