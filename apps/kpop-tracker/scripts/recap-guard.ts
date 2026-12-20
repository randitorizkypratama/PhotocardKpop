/**
 * Guard for GitHub's fallback weekly schedule.
 *
 * The primary trigger is a repository_dispatch fired by the Vercel cron at
 * 13:00 UTC Sunday. GitHub's own `schedule` can arrive hours late — even after
 * midnight UTC, which shifts the rolling recap week key and would draft the
 * same news a second time. When a non-failed weekly recap was generated
 * recently (the dispatch run from earlier that day), tell the workflow to skip
 * the delayed duplicate. If no recent recap exists, the fallback proceeds.
 *
 * Writes `skip=true|false` to GITHUB_OUTPUT.
 */
import { appendFileSync } from 'node:fs'
import { ensureRewriteTables } from '../server/utils/news/rewrite/store'
import { getTursoClient } from '../server/utils/turso'

const RECENT_RECAP_MS = 3 * 24 * 60 * 60 * 1000

if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
  console.error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required.')
  process.exit(1)
}

await ensureRewriteTables()

const cutoff = new Date(Date.now() - RECENT_RECAP_MS).toISOString()
const result = await getTursoClient().execute({
  sql: `SELECT COUNT(*) AS count FROM news_rewrites
        WHERE category = 'recap'
          AND status IN ('draft', 'approved', 'published')
          AND generated_at >= ?`,
  args: [cutoff],
})

const recent = Number((result.rows[0] as { count?: unknown } | undefined)?.count) || 0
const skip = recent > 0

console.log(
  `Recent weekly recaps in the last ${RECENT_RECAP_MS / 3600000}h: ${recent} -> `
  + (skip ? 'skipping delayed schedule run' : 'running fallback'),
)

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `skip=${skip}\n`)
}
