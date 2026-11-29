export async function dispatchHibikiRecap(slug: string) {
  const week = /^rekap-(?:aespa|hearts2hearts|ive)-(\d{4}-\d{2}-\d{2})$/.exec(slug)?.[1]
  if (!week) return

  const token = process.env.HIBIKI_NEWS_GITHUB_TOKEN
  if (!token) {
    console.warn('[hibiki-news] Dispatch skipped because HIBIKI_NEWS_GITHUB_TOKEN is missing')
    return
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
      body: JSON.stringify({ event_type: 'hibiki_news_published', client_payload: { week } }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) console.warn(`[hibiki-news] Dispatch failed for ${week} (HTTP ${response.status})`)
  } catch {
    console.warn(`[hibiki-news] Dispatch failed for ${week}`)
  }
}
