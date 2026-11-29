export function effectiveCardPriceSql(price: string, discounted: string): string {
  return `CASE WHEN ${discounted} > 0 THEN ${discounted} ELSE ${price} END`
}

export const lastCardPriceSql = effectiveCardPriceSql('last_price', 'last_discounted_price')

export function cardSortSql(sort: string): string {
  switch (sort) {
    case 'price_asc': return `ORDER BY ${lastCardPriceSql} ASC, id DESC`
    case 'price_desc': return `ORDER BY ${lastCardPriceSql} DESC, id DESC`
    case 'name': return 'ORDER BY name ASC, id DESC'
    case 'stock': return 'ORDER BY last_stocked_count DESC, id DESC'
    // Pocamarket IDs increase with listing time. Sync timestamps are shared across cards.
    case 'newest': return 'ORDER BY id DESC'
    default: return 'ORDER BY last_wish_count DESC, id DESC'
  }
}
