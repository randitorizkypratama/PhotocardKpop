import { ARTISTS } from '../server/utils/news/artists'
import { ARTIST_IDS } from '../server/utils/news/types'
import { recapSlug } from '../server/utils/news/rewrite/digest'
import { runWeeklyRecaps } from '../server/utils/news/rewrite/recap'
import * as store from '../server/utils/news/rewrite/store'
import type { RecapArticle } from '../server/utils/news/rewrite/types'

const window = {
  weekKey: '2026-12-07',
  startIso: new Date('2026-12-07T00:00:00+07:00').toISOString(),
  endIso: new Date('2026-12-15T00:00:00+07:00').toISOString(),
}
const periodLabel = '7–14 Desember 2026'

function article(
  id: string, title: string, publisherName: string, url: string,
  publishedDay: string, category: string, summary: string,
): RecapArticle {
  return {
    id, title, publisherName, url, category, summary,
    publishedAt: `2026-12-${publishedDay}T12:00:00+09:00`,
    publisherDomain: new URL(url).hostname,
    bodyText: null, language: null, imageUrl: null, imageCaption: null,
  }
}

const festival = 'https://www.music-bank.jp/'
const ranking = 'https://www.soompi.com/article/1896650wpp/december-girl-group-brand-reputation-rankings-announced-9'
const extraArticles = {
  aespa: [
    article('karina-mbc', 'Karina jadi MC MBC Gayo Daejejeon 2026', 'Chosun Biz',
      'https://biz.chosun.com/entertainment/enter_general/2026/12/07/MQ3TMNTFMUZGKNRUGU2TIZDFMM/?outputType=amp',
      '07', 'schedule', 'MBC mengumumkan Karina menjadi MC edisi 31 Desember bersama Minho SHINee dan Dohoon TWS.'),
    article('aespa-tokyo', 'aespa di Music Bank Global Festival Tokyo', 'Music Bank Japan', festival,
      '12', 'performance', 'aespa masuk lineup hari pertama di MUFG Stadium pada 12 Desember.'),
    article('aespa-ranking', 'aespa di posisi kelima peringkat reputasi merek Desember', 'Soompi', ranking,
      '13', 'chart', 'aespa menempati posisi kelima dalam peringkat reputasi merek girl group Desember.'),
  ],
  hearts2hearts: [
    article('h2h-tokyo', 'Hearts2Hearts di Music Bank Global Festival Tokyo', 'Music Bank Japan', festival,
      '12', 'performance', 'Hearts2Hearts masuk lineup hari pertama di MUFG Stadium pada 12 Desember.'),
    article('yeon-parade', 'Ye-on menyapa S2U seusai Lemon Tang (Parade Ver.)', 'Weverse',
      'https://weverse.io/hearts2hearts/artist/3-244846367', '12', 'performance',
      'Ye-on membahas Lemon Tang (Parade Ver.) dan lightstick S2U yang terlihat dari panggung Tokyo.'),
  ],
  ive: [
    article('ive-tokyo', 'IVE tampil di Tokyo dan Wonyoung jadi MC', 'Music Bank Japan', festival,
      '13', 'performance', 'IVE masuk lineup hari kedua pada 13 Desember. Wonyoung menjadi MC bersama Kim Jae-won.'),
    article('ive-ranking', 'IVE bertahan di posisi kedua peringkat reputasi merek Desember', 'Soompi', ranking,
      '13', 'chart', 'IVE mempertahankan posisi kedua dalam peringkat reputasi merek girl group Desember.'),
  ],
}

const summary = await runWeeklyRecaps({ window, periodLabel, extraArticles, includeAllSources: true, dryRun: true })
for (const message of summary.messages) console.log(message)

const coverage = new Map<string, Set<string>>()
for (const artistId of ARTIST_IDS) {
  const articles = await store.listRecapArticles(artistId, window.startIso, window.endIso)
  const urls = new Set([...articles, ...extraArticles[artistId]].map(item => item.url.trim()))
  coverage.set(artistId, urls)
  const draft = summary.previews.find(item => item.artistId === artistId)
  const existing = await store.getRewriteBySlug(recapSlug(artistId, window.weekKey))
  if (!draft && existing?.status !== 'draft') throw new Error(`Missing draft for ${artistId}`)
  if (draft && existing) throw new Error(`An existing row must be preserved for ${artistId}`)
  const sources = draft?.sources ?? await store.listRewriteSources(existing!.id)
  if (urls.size !== sources.length || sources.some(source => !urls.has(source.sourceUrl.trim()))) {
    throw new Error(`Incomplete source coverage for ${artistId}`)
  }
}

for (const draft of summary.previews) {
  const artistId = ARTIST_IDS.find(id => id === draft.artistId)!
  const entries = draft.sources.map((source, index) => {
    const title = (source.originalTitle || source.publisherName || source.sourceUrl).replace(/[\r\n]+/g, ' ')
    return `${index + 1}. ${title} — ${source.publisherName || source.publisherDomain || 'Sumber'}`
  })
  await store.insertRewrite({
    ...draft,
    title: `Rekap ${ARTISTS[artistId].displayName} | ${periodLabel}`,
    bodyMarkdown: `${draft.bodyMarkdown}\n\n## Daftar berita dan sumber\n\n${entries.join('\n')}`,
    status: 'draft',
  })
}

for (const artistId of ARTIST_IDS) {
  const rewrite = await store.getRewriteBySlug(recapSlug(artistId, window.weekKey))
  if (rewrite?.status !== 'draft') throw new Error(`Could not verify draft for ${artistId}`)
  const sources = await store.listRewriteSources(rewrite.id)
  const expected = coverage.get(artistId)!
  if (sources.length !== expected.size || sources.some(source => !expected.has(source.sourceUrl.trim()))) {
    throw new Error(`Could not verify saved sources for ${artistId}`)
  }
  console.log(`Verified draft: ${rewrite.title} | ${rewrite.slug} | ${sources.length} sources`)
}
