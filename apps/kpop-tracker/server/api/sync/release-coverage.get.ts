export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const db = getTursoClient()
  const groups = DISCOGRAPHY_GROUPS
  const placeholders = groups.map(() => '?').join(', ')
  const [cards, releases] = await Promise.all([
    db.execute({
      sql: `SELECT group_name, release_name, COUNT(*) AS total
            FROM cards WHERE group_name IN (${placeholders})
            GROUP BY group_name, release_name`,
      args: [...groups],
    }),
    db.execute({
      sql: `SELECT group_name, release_key FROM discography WHERE group_name IN (${placeholders})`,
      args: [...groups],
    }).catch((error: unknown) => {
      if (/no such table: discography/i.test(String(error))) return null
      throw error
    }),
  ])

  return {
    data: groups.map((group) => {
      const labels = cards.rows.filter(row => row.group_name === group).map(row => ({
        release_name: row.release_name == null ? null : String(row.release_name),
        total: Number(row.total),
      }))
      const keys = releases?.rows.filter(row => row.group_name === group).map(row => String(row.release_key)) ?? []
      return { group, ...summarizeReleaseCoverage(labels, keys) }
    }),
  }
})
