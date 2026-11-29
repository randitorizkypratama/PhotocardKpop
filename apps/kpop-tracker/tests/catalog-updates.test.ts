import { describe, expect, it } from 'vitest'
import { createClient } from '@libsql/client'
import { cardSortSql } from '../server/utils/card-sort'
import { buildCardFilter } from '../server/utils/cardfilter'
import { effectiveCardPrice } from '../shared/utils/effective-card-price'
import { buildCollectionCsv } from '../app/lib/collectionCsv'
import { summarizeReleaseCoverage } from '../server/utils/releases/coverage'

describe('catalog updates', () => {
  it('uses regular prices for zero or missing discounts', () => {
    expect(effectiveCardPrice(12, 0)).toBe(12)
    expect(effectiveCardPrice(12, null)).toBe(12)
    expect(effectiveCardPrice(12, 8)).toBe(8)
  })

  it('uses the same price rule and a stable secondary sort in SQL', () => {
    expect(cardSortSql('price_asc')).toMatch(/CASE WHEN last_discounted_price > 0.*ASC, id DESC/)
    for (const sort of ['price_desc', 'name', 'stock', 'popular', 'unknown']) {
      expect(cardSortSql(sort)).toMatch(/, id DESC$/)
    }
    expect(cardSortSql('newest')).toBe('ORDER BY id DESC')
  })

  it('filters and paginates tied prices with zero, missing and positive discounts', async () => {
    const db = createClient({ url: 'file::memory:' })
    try {
      await db.execute('CREATE TABLE cards (id INTEGER PRIMARY KEY, last_price REAL, last_discounted_price REAL)')
      await db.execute('INSERT INTO cards VALUES (1, 12, 0), (2, 12, NULL), (3, 15, 12), (4, 15, 8)')
      const { where, args } = buildCardFilter({ minPrice: 12, maxPrice: 12 })
      const firstPage = await db.execute({
        sql: `SELECT id FROM cards ${where} ${cardSortSql('price_asc')} LIMIT 2 OFFSET 0`,
        args,
      })
      const secondPage = await db.execute({
        sql: `SELECT id FROM cards ${where} ${cardSortSql('price_asc')} LIMIT 2 OFFSET 2`,
        args,
      })
      expect(firstPage.rows.map(row => row.id)).toEqual([3, 2])
      expect(secondPage.rows.map(row => row.id)).toEqual([1])
    } finally {
      db.close()
    }
  })

  it('separates missing labels from labels absent in the discography', () => {
    expect(summarizeReleaseCoverage(
      [{ release_name: null, total: 2 }, { release_name: 'Album A', total: 3 }, { release_name: 'Other', total: 4 }],
      ['album a'],
    )).toEqual({ total: 9, unlabeled: 2, unmatched: 4 })
    expect(summarizeReleaseCoverage([{ release_name: 'Album A', total: 3 }], [])).toEqual({
      total: 3, unlabeled: 0, unmatched: null,
    })
  })

  it('exports market prices and escapes spreadsheet formulas and CSV quotes', () => {
    const csv = buildCollectionCsv([{
      card_id: 1, status: 'wishlist', name: '=HYPERLINK("x")', group_name: 'IVE',
      member_name: 'Yujin', release_name: 'Album, A', card_type: 'Album',
      last_price: 12, last_discounted_price: 0,
    }], 16000)
    expect(csv).toContain('market_price_usd,market_price_idr')
    expect(csv).toContain(`1,wishlist,"'=HYPERLINK(""x"")",IVE,Yujin,"Album, A",Album,12,192000`)
  })
})
