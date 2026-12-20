import { requireCronSecret } from '../../utils/auth'

/**
 * Vercel cron entry point (Sunday 13:00 UTC = Sunday 20:00 WIB).
 *
 * GitHub's own `schedule` event can be delayed by hours, so this route
 * dispatches the Weekly News Recaps workflow (`news.yml`) through
 * `repository_dispatch` instead. Auth: `Authorization: Bearer <CRON_SECRET>`
 * (Vercel sends it automatically for cron jobs when the env var is set).
 * Uses the same fine-grained token as the Hibiki dispatch (Contents: write).
 */
export default defineEventHandler(async (event) => {
  requireCronSecret(event)

  const token = process.env.HIBIKI_NEWS_GITHUB_TOKEN
  if (!token) {
    console.error('[news-dispatch] HIBIKI_NEWS_GITHUB_TOKEN is not set')
    throw createError({ statusCode: 500, statusMessage: 'GitHub dispatch token is not configured' })
  }

  try {
    const response = await fetch('https://api.github.com/repos/randitorizkypratama/PhotocardKpop/dispatches', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ event_type: 'news_weekly' }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      console.error(`[news-dispatch] GitHub dispatch failed (HTTP ${response.status}) ${detail.slice(0, 200)}`)
      throw createError({ statusCode: 502, statusMessage: `GitHub dispatch failed (HTTP ${response.status})` })
    }
    return { ok: true, dispatched: true, event: 'news_weekly' }
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) throw error
    console.error('[news-dispatch] GitHub dispatch error', error)
    throw createError({ statusCode: 502, statusMessage: 'GitHub dispatch failed' })
  }
})
