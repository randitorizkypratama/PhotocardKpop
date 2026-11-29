export function effectiveCardPrice(price: unknown, discountedPrice: unknown): number {
  const discounted = Number(discountedPrice)
  return discounted > 0 ? discounted : Number(price) || 0
}
