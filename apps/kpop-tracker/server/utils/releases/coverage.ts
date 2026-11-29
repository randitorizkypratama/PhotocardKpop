import { discographyKey } from './discography'

export function summarizeReleaseCoverage(
  labels: ReadonlyArray<{ release_name: string | null, total: number }>,
  releaseKeys: readonly string[],
) {
  const keys = new Set(releaseKeys.map(discographyKey).filter(Boolean))
  let total = 0
  let unlabeled = 0
  let unmatched = 0
  for (const label of labels) {
    const key = discographyKey(label.release_name)
    total += label.total
    if (!key) unlabeled += label.total
    else if (!keys.has(key)) unmatched += label.total
  }
  return { total, unlabeled, unmatched: keys.size ? unmatched : null }
}
