#!/usr/bin/env node
/**
 * Daily Pocamarket Sync script using Playwright headless browser
 * Bypasses Vercel Security Checkpoint / bot challenge and syncs IVE, aespa, Hearts2Hearts
 *
 * Usage:
 *   node scripts/sync-pocamarket.mjs
 *
 * Env required:
 *   TURSO_DATABASE_URL
 *   TURSO_AUTH_TOKEN
 */

import { createClient } from '@libsql/client'
import { chromium } from 'playwright-chromium'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appDir = join(__dirname, '..')

// Sync order: IVE → Hearts2Hearts → aespa, with a long cool-down between groups.
const GROUPS = ['IVE', 'Hearts2Hearts', 'aespa']
// Pocamarket (Vercel) challenges bursts of requests, so keep the pace low,
// retry with long backoff, rest after a random 50-80 page chunk, and leave a
// 30-minute gap between groups.
const BATCH_SIZE = 3
const BATCH_DELAY_MS = 2000
const CHUNK_MIN_PAGES = 50
const CHUNK_MAX_PAGES = 80
const CHUNK_PAUSE_MS = 10 * 60 * 1000
const INTER_GROUP_DELAY_MS = 30 * 60 * 1000
const MAX_FETCH_ATTEMPTS = 8
const RETRY_BASE_MS = 5000
const RETRY_MAX_MS = 120000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function randomChunkSize() {
  return CHUNK_MIN_PAGES + Math.floor(Math.random() * (CHUNK_MAX_PAGES - CHUNK_MIN_PAGES + 1))
}

let pagesSincePause = 0
let pagesUntilPause = randomChunkSize()

/** Load pocamarket.com in the browser page and wait for the bot checkpoint to clear. */
async function clearCheckpoint(page) {
  console.log('Navigating to pocamarket.com to clear security checkpoint...')
  await page.goto('https://pocamarket.com/', { waitUntil: 'domcontentloaded', timeout: 45000 })

  for (let i = 0; i < 15; i++) {
    const title = await page.title()
    if (!title.includes('Security Checkpoint')) {
      console.log(`Passed checkpoint: "${title}"`)
      return
    }
    await page.mouse.move(100 + i * 20, 150 + i * 10)
    await sleep(1000)
  }
  throw new Error('Still on Pocamarket Security Checkpoint')
}

/** Rest 10 minutes after a random 50-80 page chunk to let the rate window reset. */
async function pauseBetweenChunks(page) {
  if (pagesSincePause < pagesUntilPause) return
  const chunkFetched = pagesSincePause
  pagesSincePause = 0
  pagesUntilPause = randomChunkSize()
  console.log(`[pace] ${chunkFetched} pages fetched — pausing ${CHUNK_PAUSE_MS / 60000} min before continuing (next chunk: ${pagesUntilPause} pages)...`)
  await sleep(CHUNK_PAUSE_MS)
  console.log('[pace] Resuming after pause')
  // The security-checkpoint session may expire while idle.
  try {
    await clearCheckpoint(page)
  } catch (err) {
    console.warn(`[pace] Could not refresh checkpoint after pause: ${err.message}`)
  }
}

function parseRetryAfter(value) {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 120000)
  const when = Date.parse(value)
  if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), 120000)
  return null
}

/**
 * True when the response is Vercel's Security Checkpoint / bot challenge rather
 * than a real API response. Vercel serves that HTML page with HTTP 429 (or 403)
 * and an `x-vercel-mitigated: challenge` header when the session needs
 * re-verification — it is not an API rate limit that waits itself out.
 */
function isCheckpointResponse(item) {
  if (item.json) return false
  if (item.mitigated === 'challenge') return true
  if (typeof item.contentType === 'string' && item.contentType.includes('text/html')) return true
  return item.status === 403 || item.status === 429
}

function describeFetchFailure(item) {
  if (item.status === 0) return `network error${item.error ? `: ${item.error}` : ''}`
  if (isCheckpointResponse(item)) return `security checkpoint (HTTP ${item.status})`
  if (item.status === 429) return 'HTTP 429 (rate limited)'
  if (item.ok && !item.json) return 'non-JSON response'
  if (item.ok && item.json && item.json.success === false) return 'API success=false'
  return `HTTP ${item.status}`
}

/**
 * Fetch one batch of search pages from inside the authenticated browser page.
 * Retries rate-limited / transient failures with exponential backoff (honoring
 * Retry-After), and throws when a page still cannot be fetched so the group is
 * reported as failed instead of silently truncated.
 */
async function fetchBatchWithRetry(page, group, pages) {
  let pending = [...pages]
  const dataByPage = new Map()

  for (let attempt = 1; pending.length > 0; attempt++) {
    const fetched = await page.evaluate(async ({ g, pageNumbers }) => {
      return Promise.all(pageNumbers.map(async (p) => {
        try {
          const res = await fetch(`https://pocamarket.com/apis/card/gb/v2/search?q=${encodeURIComponent(g)}&page=${p}`)
          let json = null
          try { json = await res.json() } catch { json = null }
          return {
            page: p,
            ok: res.ok,
            status: res.status,
            retryAfter: res.headers.get('retry-after'),
            contentType: res.headers.get('content-type'),
            mitigated: res.headers.get('x-vercel-mitigated'),
            json,
          }
        } catch (err) {
          return {
            page: p,
            ok: false,
            status: 0,
            retryAfter: null,
            json: null,
            error: String(err?.message || err),
          }
        }
      }))
    }, { g: group, pageNumbers: pending })

    const retryPages = []
    let retryReason = ''
    let waitFromHeader = 0
    let hitCheckpoint = false
    let hitRateLimit = false

    for (const item of fetched) {
      if (item.ok && item.json?.success && Array.isArray(item.json?.data?.results)) {
        dataByPage.set(item.page, item.json.data)
        continue
      }
      if (isCheckpointResponse(item)) hitCheckpoint = true
      else if (item.status === 429) hitRateLimit = true
      const reason = describeFetchFailure(item)
      const retryable = item.status === 0 ||
        item.status === 403 ||
        item.status === 408 ||
        item.status === 429 ||
        item.status >= 500 ||
        item.ok
      if (!retryable) {
        throw new Error(`Failed to fetch page ${item.page}: ${reason}`)
      }
      if (!retryReason) retryReason = reason
      retryPages.push(item.page)
      const headerWait = parseRetryAfter(item.retryAfter)
      if (headerWait != null) waitFromHeader = Math.max(waitFromHeader, headerWait)
    }

    if (retryPages.length === 0) break

    if (attempt >= MAX_FETCH_ATTEMPTS) {
      const listed = retryPages.slice(0, 5).join(', ') + (retryPages.length > 5 ? ', ...' : '')
      throw new Error(`Failed to fetch page(s) ${listed} after ${attempt} attempts: ${retryReason}`)
    }

    const backoff = Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS)
    const wait = Math.max(backoff, waitFromHeader) + Math.round(Math.random() * 1000)

    if (hitCheckpoint) {
      // The Vercel challenge cannot be waited out with the same cookies: the
      // page has to be reloaded so a fresh session cookie is issued. Do that
      // first, then retry quickly instead of burning the full backoff.
      console.warn(`[${group}] page(s) ${retryPages.join(', ')} hit security checkpoint (${retryReason}); refreshing browser session (attempt ${attempt + 1}/${MAX_FETCH_ATTEMPTS})`)
      try {
        await clearCheckpoint(page)
        await sleep(1500)
      } catch (err) {
        console.warn(`[${group}] Checkpoint refresh failed: ${err.message}; backing off ${(wait / 1000).toFixed(1)}s`)
        await sleep(wait)
      }
    } else {
      if (hitRateLimit) {
        // Real rate limit: be gentler from here on so the challenge is not
        // triggered again after the session recovers.
        pagesSincePause = Math.max(pagesSincePause, pagesUntilPause - BATCH_SIZE)
      }
      console.warn(`[${group}] page(s) ${retryPages.join(', ')} failed (${retryReason}); retrying in ${(wait / 1000).toFixed(1)}s (attempt ${attempt + 1}/${MAX_FETCH_ATTEMPTS})`)
      await sleep(wait)
    }
    pending = retryPages
  }

  return dataByPage
}

function loadEnv() {
  const env = {}
  const envPath = join(appDir, '.env')
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      if (!line.includes('=') || line.startsWith('#')) continue
      const i = line.indexOf('=')
      env[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
  }
  for (const key of ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN) {
    console.error('Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN')
    process.exit(1)
  }
  return env
}

const env = loadEnv()
const db = createClient({
  url: env.TURSO_DATABASE_URL,
  authToken: env.TURSO_AUTH_TOKEN,
})

function inferCardType(name) {
  const n = (name || '').toUpperCase()
  if (n.includes('LUCKY DRAW')) return 'Lucky Draw'
  if (n.includes('MD VER') || n.includes(' MD ') || n.includes('MD SET')) return 'MD'
  if (n.includes('DIGIPACK')) return 'Album'
  if (n.includes('FANMEETING') || n.includes('FAN MEETING') || n.includes('FAN CERT')) return 'Fan Meeting'
  if (n.includes('WITHMUU') || n.includes('APPLEMUSIC') || n.includes('MAKESTAR') ||
      n.includes('INTERASIA') || n.includes('SOUNDWAVE') || n.includes('KTOWN4U') ||
      n.includes('EVERLINE') || n.includes('MINIRECORD') || n.includes('MUSICART')) return 'POB'
  if (n.includes('SEASON')) return "Season's Greetings"
  if (n.includes('CONCERT') || n.includes('WORLD TOUR') || n.includes('LIVE')) return 'Concert'
  if (n.includes('RANDOM TRADING CARD') || n.includes('TRADING CARD SET')) return 'Trading Card'
  if (n.includes('POP-UP') || n.includes('POP UP')) return 'Pop-up'
  if (n.includes('FANCLUB') || n.includes('FAN CLUB') || n.includes('FAN KIT')) return 'Fan Club'
  if (n.includes('T-SHIRT') || n.includes('SHIRT')) return 'MD'
  return 'Album'
}

const RELEASE_PATTERNS = {
  AESPA: [
    [/KISS\s*N\s*TELL/, 'KISS N TELL'],
    [/LEMONADE/, 'Lemonade'],
    [/DIRTY\s*WORK/, 'Dirty Work'],
    [/RICH\s*MAN/, 'Rich Man'],
    [/ARMAGEDDON/, 'Armageddon'],
    [/WHIPLASH/, 'Whiplash'],
    [/HOT MESS/, 'Hot Mess'],
    [/BETTER THINGS/, 'Better Things'],
    [/SUPERNOVA/, 'Supernova'],
    [/MY WORLD/, 'MY WORLD'],
    [/NEXT\s*LEVEL/, 'Next Level'],
    [/LIFE['\u2019\u02bc]S?\s*TOO\s*SHORT/, "Life's Too Short"],
    [/BLACK\s*MAMBA/, 'Black Mamba'],
    [/DRAMA/, 'Drama'],
    [/GIRLS/, 'Girls'],
    [/SAVAGE/, 'Savage'],
  ],
  HEARTS2HEARTS: [
    [/ICONIC\s*HEART/, 'ICONIC HEART'],
    [/THE\s*CHASE/, 'The Chase'],
    [/FOCUS/, 'FOCUS'],
    [/LEMON\s*TANG/, 'Lemon Tang'],
    [/STYLE/, 'STYLE'],
  ],
  IVE: [
    [/IVE\s*SWITCH/, 'IVE SWITCH'],
    [/BE\s*ALRIGHT/, 'Be Alright'],
    [/LUCID\s*DREAM/, 'LUCID DREAM'],
    [/\bALIVE\b/, 'ALIVE'],
    [/EMPATHY/, 'EMPATHY'],
    [/REVIVE\+/, 'REVIVE+'],
    [/SECRET(?:\s|\.|$)/, 'SECRET'],
    [/I['\u2019\u02bc]\s*VE\s*MINE/, "I'VE MINE"],
    [/LOVED(?:\s|\.|$)/, 'LOVED'],
    [/HEAVEN/, 'HEAVEN'],
    [/BADDIE/, 'BADDIE'],
    [/ALL\s*NIGHT/, 'ALL NIGHT'],
    [/I\s*AM(?:\s|\.|$)/, 'I AM'],
    [/I['\u2019\u02bc]\s*VE\s*IVE/, "I'VE IVE"],
    [/AFTER\s*LIKE/, 'AFTER LIKE'],
    [/LOVE\s*DIVE/, 'LOVE DIVE'],
    [/ELEVEN/, 'ELEVEN'],
  ],
}

function extractReleaseName(name, groupName) {
  const n = (name || '').toUpperCase()
  const g = (groupName || '').toUpperCase()
  const patterns =
    g.includes('HEARTS') ? RELEASE_PATTERNS.HEARTS2HEARTS ?? []
    : g.includes('AESPA') ? RELEASE_PATTERNS.AESPA ?? []
    : RELEASE_PATTERNS.IVE ?? []

  for (const [pattern, label] of patterns) {
    if (pattern.test(n)) return label
  }
  return null
}

function mapCards(results, group) {
  return results.map(card => ({
    id: card.id,
    name: card.name_en,
    image: card.image,
    group_name: card.group_name_en || group,
    member_name: card.member_name_en,
    group_image: card.group_image,
    member_image: card.member_image,
    card_type: inferCardType(card.name_en),
    release_name: extractReleaseName(card.name_en, card.group_name_en || group),
    price: parseFloat(card.price) || 0,
    discounted_price: parseFloat(card.discounted_price) || 0,
    wish_count: card.wish_count || 0,
    sales_volume: card.sales_volume || 0,
    stocked_count: card.stocked_count || 0,
  }))
}

async function batchUpsert(cards, now) {
  const stmts = cards.map(card => ({
    sql: `
      INSERT INTO cards (id, name, image, group_name, member_name, group_image, member_image,
                       card_type, release_name, last_price, last_discounted_price, last_wish_count,
                       last_sales_volume, last_stocked_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, image = excluded.image, member_name = excluded.member_name,
        group_image = excluded.group_image, member_image = excluded.member_image,
        card_type = excluded.card_type, release_name = excluded.release_name,
        last_price = excluded.last_price,
        last_discounted_price = excluded.last_discounted_price, last_wish_count = excluded.last_wish_count,
        last_sales_volume = excluded.last_sales_volume, last_stocked_count = excluded.last_stocked_count,
        updated_at = excluded.updated_at
    `,
    args: [
      card.id, card.name, card.image, card.group_name, card.member_name,
      card.group_image, card.member_image, card.card_type, card.release_name,
      card.price, card.discounted_price,
      card.wish_count, card.sales_volume, card.stocked_count, now,
    ],
  }))

  for (let i = 0; i < stmts.length; i += 50) {
    const chunk = stmts.slice(i, i + 50)
    await db.batch(chunk)
  }

  const historyStmts = cards.map(card => ({
    sql: `
      INSERT INTO price_history (card_id, price, discounted_price, wish_count, sales_volume, stocked_count, recorded_at)
      SELECT ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM price_history
        WHERE card_id = ?
          AND price IS ?
          AND COALESCE(discounted_price, -1) IS COALESCE(?, -1)
        ORDER BY recorded_at DESC
        LIMIT 1
      )
    `,
    args: [
      card.id,
      card.price,
      card.discounted_price,
      card.wish_count,
      card.sales_volume,
      card.stocked_count,
      now,
      card.id,
      card.price,
      card.discounted_price,
    ],
  }))

  for (let i = 0; i < historyStmts.length; i += 50) {
    const chunk = historyStmts.slice(i, i + 50)
    try {
      await db.batch(chunk)
    } catch (e) {
      console.error('Failed to write price_history chunk:', e.message)
    }
  }
}

async function run() {
  const startedAt = new Date().toISOString()
  console.log(`[${startedAt}] Starting Pocamarket sync for: ${GROUPS.join(', ')}`)

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL,
      total_synced INTEGER,
      results TEXT,
      error TEXT
    )
  `)

  const logResult = await db.execute({
    sql: 'INSERT INTO sync_log (started_at, status) VALUES (?, ?)',
    args: [startedAt, 'running'],
  })
  const logId = Number(logResult.lastInsertRowid) || 0

  let browser
  const results = []

  try {
    // Launch Chromium headless
    const launchOptions = {
      headless: true,
      args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
    }
    // On Windows locally, if standard Chrome path exists, use it as fallback
    if (process.platform === 'win32' && existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')) {
      launchOptions.executablePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    }

    browser = await chromium.launch(launchOptions)
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 720 },
    })

    const page = await context.newPage()
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    })

    await clearCheckpoint(page)

    const now = new Date().toISOString()

    for (const [groupIndex, group] of GROUPS.entries()) {
      if (groupIndex > 0) {
        console.log(`[pace] Pausing ${INTER_GROUP_DELAY_MS / 60000} min before fetching ${group}...`)
        await sleep(INTER_GROUP_DELAY_MS)
        console.log(`[pace] Resuming with ${group}`)
        // Never carry a challenged session from the previous group over.
        try {
          await clearCheckpoint(page)
        } catch (err) {
          console.warn(`[${group}] Checkpoint refresh before group failed: ${err.message}`)
        }
      }
      console.log(`\nFetching ${group}...`)
      let totalSynced = 0
      try {
        await pauseBetweenChunks(page)
        const firstPage = await fetchBatchWithRetry(page, group, [1])
        pagesSincePause += 1
        const firstData = firstPage.get(1)
        if (!firstData) throw new Error('Failed to fetch first page')

        const totalCards = Number(firstData.count) || 0
        const totalPages = Math.max(1, Math.ceil(totalCards / 20))

        const firstMapped = mapCards(firstData.results || [], group)
        await batchUpsert(firstMapped, now)
        totalSynced += firstMapped.length
        console.log(`[${group}] Page 1/${totalPages} synced (${firstMapped.length} cards)`)

        for (let startPage = 2; startPage <= totalPages; startPage += BATCH_SIZE) {
          const endPage = Math.min(startPage + BATCH_SIZE - 1, totalPages)
          const pagesToFetch = []
          for (let p = startPage; p <= endPage; p++) pagesToFetch.push(p)

          await pauseBetweenChunks(page)
          const pageData = await fetchBatchWithRetry(page, group, pagesToFetch)
          pagesSincePause += pagesToFetch.length
          const allCards = []
          for (let p = startPage; p <= endPage; p++) {
            const data = pageData.get(p)
            if (data?.results) allCards.push(...data.results)
          }
          if (allCards.length > 0) {
            const mapped = mapCards(allCards, group)
            await batchUpsert(mapped, now)
            totalSynced += mapped.length
          }

          console.log(`[${group}] Pages ${startPage}-${endPage}/${totalPages} synced. Total so far: ${totalSynced}`)
          // Polite delay
          await sleep(BATCH_DELAY_MS)
        }

        if (totalCards > 0 && totalSynced < totalCards) {
          console.warn(`[${group}] Warning: synced ${totalSynced} of ${totalCards} reported cards`)
        }

        results.push({ group, success: true, totalSynced, totalCards, pages: totalPages })
      } catch (err) {
        console.error(`[${group}] Error: ${err.message}`)
        results.push({ group, success: false, error: err.message, totalSynced })
      }
    }

    const totalSynced = results.reduce((sum, r) => sum + (Number(r.totalSynced) || 0), 0)
    const failed = results.filter(r => !r.success)
    const finalStatus = failed.length === 0 ? 'ok' : failed.length === results.length ? 'error' : 'partial'

    await db.execute({
      sql: `UPDATE sync_log SET finished_at = ?, status = ?, total_synced = ?, results = ? WHERE id = ?`,
      args: [new Date().toISOString(), finalStatus, totalSynced, JSON.stringify(results), logId],
    })

    console.log(`\nSync finished with status: ${finalStatus}. Total synced: ${totalSynced}`)
    if (finalStatus !== 'ok') process.exitCode = 1
  } catch (error) {
    console.error('Fatal sync error:', error)
    await db.execute({
      sql: `UPDATE sync_log SET finished_at = ?, status = 'error', error = ? WHERE id = ?`,
      args: [new Date().toISOString(), error?.message || String(error), logId],
    })
    process.exitCode = 1
  } finally {
    if (browser) await browser.close()
  }
}

run()
