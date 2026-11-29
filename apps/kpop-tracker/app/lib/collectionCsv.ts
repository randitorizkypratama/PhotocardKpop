import { effectiveCardPrice } from '../../shared/utils/effective-card-price'

interface CollectionCsvItem {
  card_id: number
  status: 'owned' | 'wishlist'
  name: string
  group_name: string
  member_name: string
  release_name: string | null
  card_type: string
  last_price: number
  last_discounted_price: number | null
}

function csvCell(value: string | number | null): string {
  let cell = String(value ?? '')
  if (typeof value === 'string' && /^(?:\s*[=+\-@]|[\t\r\n])/.test(cell)) cell = "'" + cell
  return /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell
}

export function buildCollectionCsv(items: readonly CollectionCsvItem[], rate: number): string {
  const header = 'card_id,status,name,group,member,release,card_type,market_price_usd,market_price_idr'
  const rows = items.map((item) => {
    const price = effectiveCardPrice(item.last_price, item.last_discounted_price)
    return [
      item.card_id, item.status, item.name, item.group_name, item.member_name, item.release_name,
      item.card_type, price > 0 ? price : null, price > 0 ? Math.round(price * rate) : null,
    ].map(csvCell).join(',')
  })
  return [header, ...rows].join('\r\n') + '\r\n'
}
