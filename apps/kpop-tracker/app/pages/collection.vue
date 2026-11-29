<script setup lang="ts">
import { Trash2, BookOpen, Heart, LockKeyhole, Download } from 'lucide-vue-next'
import { GROUPS, groupDot, formatUSD } from '@/lib/catalog'
import { cardTypeLabel } from '@/lib/cardTypes'
import { buildCollectionCsv } from '@/lib/collectionCsv'

useHead({ title: 'My Collection — HIBIKISHOP PC' })
useSeoMeta({
  ogTitle: 'My Collection — HIBIKISHOP PC',
  ogDescription: 'Track your owned photocards and wishlist against current market values.',
  ogUrl: 'https://kpop-tracker-six.vercel.app/collection',
})

const route = useRoute()
const router = useRouter()
const { t, fmt } = useLocale()
const { user, checked: authChecked, refresh: refreshAuth } = useAuth()

const {
  items, stats, loading, error, fetchCollection, removeFromCollection,
} = useCollection()

const activeTab = ref<'all' | 'owned' | 'wishlist'>(
  route.query.tab === 'wishlist' || route.query.tab === 'owned' ? route.query.tab : 'all',
)
const selectedType = ref<string | null>(null)
const showRemoveDialog = ref(false)
const removeTarget = ref<number | null>(null)
const removeTargetStatus = ref<'owned' | 'wishlist' | null>(null)
const removeTargetName = ref('')
const removing = ref(false)
const exchangeRates = ref<any>(null)
const groupTotals = ref<Record<string, number>>({})
/** Total card count per release, keyed as "GroupName::ReleaseName". */
const releaseTotals = ref<Record<string, number>>({})

onMounted(async () => {
  await refreshAuth()
  if (user.value) {
    await fetchCollection(true)
    loadReleaseTotals()
    loadTrend()
  }
  loadExchangeRates()
  loadGroupTotals()
})

watch(
  () => route.query.tab,
  (value) => {
    const next = value === 'wishlist' || value === 'owned' ? value : 'all'
    if (next !== activeTab.value) activeTab.value = next
  },
)

async function loadGroupTotals() {
  try {
    const results = await Promise.all(
      GROUPS.map(async (group) => {
        const res = await $fetch<any>(`/api/cards?group=${encodeURIComponent(group)}&page=1&limit=1`)
        return [group, res?.pagination?.total ?? 0] as const
      }),
    )
    const next: Record<string, number> = {}
    for (const [group, total] of results) next[group] = total
    groupTotals.value = next
  } catch (e) {
    console.error('Failed to load group totals:', e)
  }
}

/** Load total card count per release for owned releases in the collection. */
async function loadReleaseTotals() {
  try {
    // Collect unique group+release combos from owned items only.
    const releaseSet = new Set<string>()
    for (const item of items.value) {
      if (item.status === 'owned' && item.release_name) {
        releaseSet.add(`${item.group_name}::${item.release_name}`)
      }
    }
    if (releaseSet.size === 0) return

    const results = await Promise.all(
      [...releaseSet].map(async (key) => {
        const [group, release] = key.split('::')
        const res = await $fetch<any>(
          `/api/cards?group=${encodeURIComponent(group!)}&release=${encodeURIComponent(release!)}&page=1&limit=1`,
        )
        return [key, res?.pagination?.total ?? 0] as const
      }),
    )
    const next: Record<string, number> = { ...releaseTotals.value }
    for (const [key, total] of results) next[key] = total
    releaseTotals.value = next
  } catch (e) {
    console.error('Failed to load release totals:', e)
  }
}

watch(activeTab, (value) => {
  selectedType.value = null
  router.replace({ query: { ...route.query, tab: value === 'all' ? undefined : value } })
})

async function loadExchangeRates() {
  try {
    const response = await $fetch<any>('/api/exchangerate')
    if (response.success) exchangeRates.value = response.data
  } catch (e) {
    console.error('Failed to load exchange rates:', e)
  }
}

const rate = computed(() => exchangeRates.value?.usd?.rate || 17800)

function exportCollection() {
  const csv = buildCollectionCsv(items.value, Number(rate.value))
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'hibikishop-collection.csv'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Unrealised gain: market value minus what was actually paid.
//
// Deliberately null when any owned card has no recorded price. Cost basis is a
// partial sum in that case, so subtracting it from market value would show a
// shortfall as if it were a real loss on a book that was never fully written
// down. The missing-price note below the summary carries that caveat instead.
const gain = computed(() => {
  const s = stats.value
  // `!(x > 0)` rather than `x <= 0`: an absent or malformed total must read as
  // unknown, not as 0, or the subtraction below renders NaN on screen.
  if (s.ownedWithoutCost > 0 || !(s.totalOwnedCost > 0)) return null
  return s.totalOwnedValue - s.totalOwnedCost
})

const tabItems = computed(() => {
  if (activeTab.value === 'all') return items.value
  return items.value.filter(item => item.status === activeTab.value)
})

const filteredItems = computed(() => {
  if (!selectedType.value) return tabItems.value
  return tabItems.value.filter(item => (item.card_type || 'Other') === selectedType.value)
})

const typeTabs = computed(() => {
  const counts = new Map<string, number>()
  for (const item of tabItems.value) {
    const key = item.card_type || 'Other'
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const rows = [{ key: '', label: t('collection.all'), count: tabItems.value.length }]
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  for (const [key, count] of sorted) rows.push({ key, label: cardTypeLabel(key), count })
  return rows
})

const groupedItems = computed(() => {
  return GROUPS.map((group) => {
    const groupItems = filteredItems.value.filter(item => item.group_name === group)
    const ownedCount = items.value.filter(i => i.group_name === group && i.status === 'owned').length
    const total = groupTotals.value[group] ?? 0
    const memberNames: string[] = []
    for (const item of groupItems) {
      const name = item.member_name || '—'
      if (!memberNames.includes(name)) memberNames.push(name)
    }

    // Per-release progress: unique releases from owned items in this group.
    const releaseNames: string[] = []
    for (const item of items.value) {
      if (item.group_name === group && item.status === 'owned' && item.release_name) {
        if (!releaseNames.includes(item.release_name)) releaseNames.push(item.release_name)
      }
    }
    const releases = releaseNames.map((release) => {
      const key = `${group}::${release}`
      const ownedInRelease = items.value.filter(
        i => i.group_name === group && i.status === 'owned' && i.release_name === release,
      ).length
      const totalInRelease = releaseTotals.value[key] ?? 0
      return { release, owned: ownedInRelease, total: totalInRelease }
    }).filter(r => r.owned > 0)

    return {
      group,
      count: groupItems.length,
      ownedCount,
      total,
      hasProgress: total > 0,
      releases,
      members: memberNames.map(member => ({
        member,
        items: groupItems.filter(item => (item.member_name || '—') === member),
      })),
    }
  }).filter(section => section.count > 0)
})

const orphans = computed(() => {
  const known = new Set(GROUPS as unknown as string[])
  return filteredItems.value.filter(item => !known.has(item.group_name))
})

async function confirmRemove() {
  const id = removeTarget.value
  if (id == null || removing.value) return
  removing.value = true
  try {
    await removeFromCollection(id)
    showRemoveDialog.value = false
    removeTarget.value = null
    removeTargetStatus.value = null
    removeTargetName.value = ''
  } finally {
    removing.value = false
  }
}

function mapForCard(item: any) {
  return {
    id: item.card_id,
    name: item.name,
    image: item.image,
    member_name: item.member_name,
    group_name: item.group_name,
    card_type: item.card_type,
    release_name: item.release_name,
    price: item.last_price,
    discounted_price: item.last_discounted_price,
  }
}

function removeById(item: { id: number; status?: string; name?: string }) {
  removeTarget.value = item.id
  removeTargetStatus.value = item.status === 'owned' || item.status === 'wishlist' ? item.status : null
  removeTargetName.value = item.name || ''
  showRemoveDialog.value = true
}

function cancelRemove() {
  removeTarget.value = null
  removeTargetStatus.value = null
  removeTargetName.value = ''
  showRemoveDialog.value = false
}

const tabDefs = computed(() => [
  { key: 'all' as const, label: t('collection.all'), count: items.value.length },
  { key: 'owned' as const, label: t('collection.tabOwned'), count: stats.value.totalOwned },
  { key: 'wishlist' as const, label: t('collection.tabWishlist'), count: stats.value.totalWishlist },
])

// --- Collection Value Trend ---
interface TrendPoint {
  date: string
  value: number
}

const trendData = ref<TrendPoint[]>([])
const trendLoading = ref(false)

async function loadTrend() {
  if (stats.value.totalOwned === 0) return
  trendLoading.value = true
  try {
    const res = await $fetch<{ success: boolean, data: TrendPoint[] }>('/api/collection/trend')
    if (res.success) trendData.value = res.data
  } catch (e) {
    console.error('Failed to load collection trend:', e)
  } finally {
    trendLoading.value = false
  }
}

// Chart dimensions
const CHART_W = 600
const CHART_H = 160
const CHART_PAD = 8

const hasTrend = computed(() => trendData.value.length >= 2)

const chartPoints = computed(() => {
  const pts = trendData.value
  if (pts.length < 2) return [] as { x: number, y: number, date: string, value: number }[]
  const minV = Math.min(...pts.map(p => p.value))
  const maxV = Math.max(...pts.map(p => p.value))
  const range = maxV - minV || 1
  const n = pts.length
  return pts.map((p, i) => ({
    x: CHART_PAD + (i / (n - 1)) * (CHART_W - 2 * CHART_PAD),
    y: CHART_PAD + (1 - (p.value - minV) / range) * (CHART_H - 2 * CHART_PAD),
    date: p.date,
    value: p.value,
  }))
})

const chartPath = computed(() => {
  const pts = chartPoints.value
  if (pts.length < 2) return ''
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
})

const chartAreaPath = computed(() => {
  const pts = chartPoints.value
  if (pts.length < 2) return ''
  const base = CHART_H - CHART_PAD
  return `M ${pts[0]!.x.toFixed(1)} ${base} ` + pts.map(p => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ` L ${pts[pts.length - 1]!.x.toFixed(1)} ${base} Z`
})

const trendStartDay = computed(() => trendData.value[0]?.date ?? '')
const latestTrendValue = computed(() => trendData.value[trendData.value.length - 1]?.value ?? 0)
const firstTrendValue = computed(() => trendData.value[0]?.value ?? 0)
const trendChangePct = computed(() => {
  if (firstTrendValue.value === 0) return null
  return ((latestTrendValue.value - firstTrendValue.value) / firstTrendValue.value) * 100
})
</script>

<template>
  <div class="min-h-screen bg-background">
    <AppHeader active="collection" />

    <main class="page-shell py-6 sm:py-8">
      <div class="mb-5 sm:mb-6">
        <p class="eyebrow">{{ t('collection.eyebrow') }}</p>
        <h1 class="mt-1.5 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{{ t('collection.title') }}</h1>
        <p class="mt-1.5 text-sm text-muted-foreground">{{ t('collection.desc') }}</p>
        <Button v-if="user && items.length > 0" type="button" variant="outline" size="sm" class="mt-3" @click="exportCollection">
          <Download class="mr-1.5 h-4 w-4" aria-hidden="true" />
          {{ t('collection.exportCsv') }}
        </Button>
      </div>

      <!-- Checking login state -->
      <div v-if="!authChecked" class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
        <div v-for="i in 8" :key="i" class="pc-skeleton">
          <div class="skeleton-block aspect-[2/3] rounded-none" />
          <div class="space-y-2.5 p-3">
            <div class="skeleton-block h-3 w-1/3" />
            <div class="skeleton-block h-3.5 w-full" />
            <div class="skeleton-block h-4 w-1/2" />
          </div>
        </div>
      </div>

      <!-- Not logged in -->
      <div
        v-else-if="!user"
        class="rounded-xl border border-dashed border-border px-6 py-14 text-center"
      >
        <LockKeyhole class="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
        <p class="eyebrow mt-4">{{ t('auth.collectionLocked') }}</p>
        <p class="mt-3 text-sm text-muted-foreground">{{ t('auth.collectionLockedDesc') }}</p>
        <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button class="rounded-lg" as-child>
            <NuxtLink :to="{ path: '/login', query: route.fullPath !== '/' ? { next: route.fullPath } : {} }">
              {{ t('auth.login') }}
            </NuxtLink>
          </Button>
          <Button variant="outline" class="rounded-lg" as-child>
            <NuxtLink :to="{ path: '/login', query: { mode: 'register', ...(route.fullPath !== '/' ? { next: route.fullPath } : {}) } }">
              {{ t('auth.register') }}
            </NuxtLink>
          </Button>
        </div>
      </div>

      <template v-else>
      <!-- Stats summary cards -->
      <div class="mb-5 grid grid-cols-1 gap-3 sm:mb-8 sm:grid-cols-3">
        <!-- Owned -->
        <div class="flex items-center gap-3 rounded-xl border bg-emerald-50 p-4 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 dark:bg-emerald-900/50">
            <BookOpen class="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <p class="text-2xl font-semibold tabular-nums text-foreground">{{ stats.totalOwned }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ t('collection.tabOwned') }}</p>
          </div>
        </div>
        <!-- Wishlist -->
        <div class="flex items-center gap-3 rounded-xl border bg-rose-50 p-4 border-rose-200 dark:bg-rose-950/30 dark:border-rose-800">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-100 dark:bg-rose-900/50">
            <Heart class="h-5 w-5 text-rose-500 dark:text-rose-400" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <p class="text-2xl font-semibold tabular-nums text-foreground">{{ stats.totalWishlist }}</p>
            <p class="truncate text-xs text-muted-foreground">{{ t('collection.tabWishlist') }}</p>
          </div>
        </div>
        <!-- Total value -->
        <div class="flex items-center gap-3 rounded-xl border bg-muted p-4 border-border">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-border">
            <span class="text-xs font-bold text-muted-foreground">Rp</span>
          </div>
          <div class="min-w-0">
            <p class="truncate text-xl font-semibold tabular-nums text-foreground">{{ formatUSD(stats.totalOwnedValue) }}</p>
            <div class="flex flex-wrap items-center gap-1.5">
              <p class="truncate text-xs text-muted-foreground">{{ t('collection.ownedValue') }}</p>
              <span
                v-if="gain !== null"
                class="truncate text-xs font-medium tabular-nums"
                :class="gain >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'"
              >
                {{ (gain >= 0 ? '+' : '−') + formatUSD(Math.abs(gain)) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Cost basis is only as complete as the prices the user entered. It is
           pulled back under the card with a negative margin so the summary keeps
           its original gap to the tabs whether or not this line renders. -->
      <p v-if="stats.ownedWithoutCost > 0" class="-mt-4 mb-5 text-xs text-muted-foreground sm:-mt-6 sm:mb-8">
        {{ t('collection.spentPartial', { count: stats.ownedWithoutCost }) }}
      </p>

      <!-- Value trend chart -->
      <div
        v-if="stats.totalOwned > 0"
        class="mb-5 rounded-xl border border-border bg-card p-4 sm:mb-8"
      >
        <div class="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div>
            <h2 class="text-sm font-semibold text-foreground">{{ t('collection.trendTitle') }}</h2>
            <p class="text-xs text-muted-foreground">{{ t('collection.trendDesc') }}</p>
          </div>
          <div v-if="hasTrend && trendChangePct !== null" class="flex items-center gap-2">
            <span class="text-sm font-semibold tabular-nums text-foreground">{{ formatUSD(latestTrendValue) }}</span>
            <span
              class="text-xs font-medium tabular-nums"
              :class="trendChangePct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'"
            >
              {{ trendChangePct >= 0 ? '▲' : '▼' }}{{ Math.abs(Math.round(trendChangePct * 10) / 10) }}%
            </span>
          </div>
        </div>

        <!-- Loading skeleton -->
        <div v-if="trendLoading" class="h-40 w-full animate-pulse rounded-lg bg-muted" />

        <!-- Chart -->
        <div v-else-if="hasTrend" class="w-full overflow-x-auto">
          <svg
            :viewBox="`0 0 ${CHART_W} ${CHART_H}`"
            class="h-40 w-full min-w-[400px]"
            preserveAspectRatio="none"
            role="img"
            :aria-label="t('collection.trendAria')"
          >
            <defs>
              <linearGradient id="trend-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="currentColor" stop-opacity="0.2" />
                <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            <!-- Area fill -->
            <path
              :d="chartAreaPath"
              fill="url(#trend-grad)"
              class="text-foreground"
            />
            <!-- Line -->
            <path
              :d="chartPath"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              class="text-foreground"
            />
            <!-- Dots -->
            <circle
              v-for="(pt, i) in chartPoints"
              :key="i"
              :cx="pt.x"
              :cy="pt.y"
              r="2.5"
              class="fill-foreground"
            />
          </svg>
          <p class="mt-1.5 text-xs text-muted-foreground">
            {{ t('collection.trendSince', { day: trendStartDay }) }}
          </p>
        </div>

        <!-- Single data point -->
        <div v-else class="flex h-40 items-center justify-center">
          <p class="text-center text-xs text-muted-foreground">{{ t('collection.trendStart', { day: trendStartDay || '—' }) }}</p>
        </div>
      </div>

      <!-- Tabs -->
      <Tabs v-model="activeTab" class="mb-5">
        <TabsList class="grid h-11 w-full grid-cols-3 gap-1 rounded-lg bg-muted p-1 sm:flex sm:h-10 sm:w-auto sm:justify-start">
          <TabsTrigger
            v-for="tab in tabDefs"
            :key="tab.key"
            :value="tab.key"
            class="min-w-0 rounded-md px-2 py-1.5 text-sm data-[state=active]:bg-background data-[state=active]:shadow-sm sm:px-3"
          >
            <span class="truncate">{{ tab.label }}</span>
            <span class="ml-1 tabular-nums text-muted-foreground">({{ tab.count }})</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <!-- Card type filter -->
      <div v-if="!loading && typeTabs.length > 1" class="-mx-1 mb-6 overflow-x-auto px-1 pb-0.5">
        <div class="flex w-max min-w-full items-center gap-1.5" role="group" :aria-label="t('collection.filterAria')">
          <button
            v-for="row in typeTabs"
            :key="row.key || 'all'"
            type="button"
            class="chip"
            :class="(selectedType || '') === row.key ? 'chip-active' : ''"
            :aria-pressed="(selectedType || '') === row.key"
            @click="selectedType = row.key || null"
          >
            <span class="truncate">{{ row.label }}</span>
            <span class="tabular-nums text-muted-foreground">{{ row.count }}</span>
          </button>
        </div>
      </div>

      <!-- Error -->
      <div
        v-if="error && !loading"
        class="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
        role="alert"
      >
        {{ t('collection.error') }}
        <button type="button" class="ml-2 font-medium underline underline-offset-2" @click="fetchCollection(true)">{{ t('browse.error.retry') }}</button>
      </div>

      <!-- Loading -->
      <div v-if="loading" class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
        <div v-for="i in 8" :key="i" class="pc-skeleton">
          <div class="skeleton-block aspect-[2/3] rounded-none" />
          <div class="space-y-2.5 p-3">
            <div class="skeleton-block h-3 w-1/3" />
            <div class="skeleton-block h-3.5 w-full" />
            <div class="skeleton-block h-4 w-1/2" />
          </div>
        </div>
      </div>

      <!-- Empty -->
      <div
        v-else-if="filteredItems.length === 0 && !error"
        class="rounded-xl border border-dashed border-border px-6 py-14 text-center"
      >
        <BookOpen class="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
        <p class="eyebrow mt-4">
          <template v-if="selectedType">{{ t('collection.emptyType', { type: selectedType }) }}</template>
          <template v-else-if="activeTab === 'wishlist'">{{ t('collection.emptyWishlist') }}</template>
          <template v-else-if="activeTab === 'owned'">{{ t('collection.emptyOwned') }}</template>
          <template v-else>{{ t('collection.emptyBinder') }}</template>
        </p>
        <p class="mt-3 text-sm text-muted-foreground">
          <template v-if="selectedType">{{ t('collection.emptyTypeHint') }}</template>
          <template v-else>{{ t('collection.emptyHint') }}</template>
        </p>
        <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button v-if="selectedType" variant="outline" class="rounded-lg" @click="selectedType = null">{{ t('collection.showAllTypes') }}</Button>
          <Button variant="outline" class="rounded-lg" as-child>
            <NuxtLink to="/browse">{{ t('collection.browsePhotocards') }}</NuxtLink>
          </Button>
        </div>
      </div>

      <!-- Grouped binder sections -->
      <div v-else class="space-y-10">
        <section
          v-for="(section, sectionIndex) in groupedItems"
          :key="section.group"
        >
          <div class="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div class="flex min-w-0 items-center gap-2">
              <span class="h-2 w-2 shrink-0 rounded-full" :class="groupDot(section.group)" />
              <h2 class="truncate text-base font-semibold text-foreground sm:text-lg">{{ section.group }}</h2>
            </div>
            <div class="flex min-w-0 flex-1 items-center justify-end gap-2 text-xs text-muted-foreground sm:gap-3">
              <span v-if="section.hasProgress" class="shrink-0 tabular-nums">
                {{ section.ownedCount }} / {{ fmt(section.total) }} {{ t('collection.progressLabel') }}
              </span>
              <span v-else class="shrink-0 tabular-nums">{{ section.ownedCount }} {{ t('collection.ownedLabel') }}</span>
              <div
                v-if="section.hasProgress"
                class="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-muted sm:w-24"
                role="progressbar"
                :aria-valuenow="section.ownedCount"
                :aria-valuemin="0"
                :aria-valuemax="section.total"
                :aria-label="t('collection.progressAria', { group: section.group })"
              >
                <div
                  class="h-full rounded-full bg-foreground transition-all duration-300"
                  :style="{
                    width: `${Math.min(100, Math.round((section.ownedCount / section.total) * 100))}%`,
                  }"
                />
              </div>
            </div>
          </div>

          <!-- Per-release completion bars -->
          <div v-if="section.releases.length > 0" class="mb-6 space-y-2.5">
            <div
              v-for="rel in section.releases"
              :key="rel.release"
              class="flex items-center gap-2.5 text-xs sm:gap-3"
            >
              <p class="w-28 shrink-0 truncate text-muted-foreground sm:w-40">{{ rel.release }}</p>
              <div
                class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                :aria-valuenow="rel.owned"
                :aria-valuemin="0"
                :aria-valuemax="rel.total"
                :aria-label="t('collection.progressAria', { group: rel.release })"
              >
                <div
                  class="h-full rounded-full bg-foreground/70 transition-all duration-300"
                  :style="{
                    width: `${rel.total > 0 ? Math.min(100, Math.round((rel.owned / rel.total) * 100)) : 0}%`,
                  }"
                />
              </div>
              <span class="shrink-0 tabular-nums text-muted-foreground">
                {{ rel.total > 0 ? `${rel.owned}/${fmt(rel.total)}` : `${rel.owned} ${t('collection.ownedLabel')}` }}
              </span>
            </div>
          </div>

          <div class="space-y-6">
            <div v-for="(row, rowIndex) in section.members" :key="row.member">
              <div class="mb-2.5 flex items-baseline justify-between gap-3 border-b border-border pb-2">
                <p class="truncate text-xs font-semibold uppercase tracking-[0.1em] text-foreground">{{ row.member }}</p>
                <span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">{{ row.items.length }} {{ t('browse.cardCount') }}</span>
              </div>

              <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
                <div v-for="(item, itemIndex) in row.items" :key="item.id" class="group relative">
                  <PhotocardCard
                    :card="mapForCard(item)"
                    :rate="rate"
                    :eager="sectionIndex === 0 && rowIndex === 0 && itemIndex < 4"
                    :badge="item.status === 'owned' ? t('collection.badgeOwned') : t('collection.badgeWishlist')"
                  />
                  <button
                    type="button"
                    class="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white/95 text-muted-foreground shadow-sm backdrop-blur-sm transition duration-150 hover:border-red-200 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:border-border-strong dark:bg-zinc-950/90"
                    :aria-label="item.status === 'owned' ? t('collection.removeAria', { name: item.name }) : t('collection.removeAriaWishlist', { name: item.name })"
                    @click.stop="removeById(item)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Non-standard group names -->
        <section v-if="orphans.length > 0">
          <div class="mb-4 flex items-center gap-2">
            <h2 class="text-base font-semibold text-foreground sm:text-lg">{{ t('collection.other') }}</h2>
            <span class="text-xs text-muted-foreground tabular-nums">{{ orphans.length }}</span>
          </div>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
            <div v-for="item in orphans" :key="item.id" class="group relative">
              <PhotocardCard
                :card="mapForCard(item)"
                :rate="rate"
                :badge="item.status === 'owned' ? t('collection.badgeOwned') : t('collection.badgeWishlist')"
              />
              <button
                type="button"
                class="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-white/95 text-muted-foreground shadow-sm backdrop-blur-sm transition duration-150 hover:border-red-200 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:border-border-strong dark:bg-zinc-950/90"
                :aria-label="item.status === 'owned' ? t('collection.removeAria', { name: item.name }) : t('collection.removeAriaWishlist', { name: item.name })"
                @click.stop="removeById(item)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      </div>
      </template>
    </main>

    <!-- Remove Dialog: use plain Button (not AlertDialogAction) so confirm click is not raced by reka-ui auto-close -->
    <AlertDialog :open="showRemoveDialog" @update:open="(v: boolean) => { if (!v) cancelRemove() }">
      <AlertDialogContent class="max-w-sm rounded-xl">
        <AlertDialogHeader>
          <AlertDialogTitle class="text-base">
            {{ removeTargetStatus === 'wishlist' ? t('collection.removeTitleWishlist') : t('collection.removeTitleCollection') }}
          </AlertDialogTitle>
          <AlertDialogDescription class="text-muted-foreground">
            <template v-if="removeTargetName">
              {{ t('collection.removeDescNamed', { name: removeTargetName }) }}
            </template>
            <template v-else>
              {{ t('collection.removeDesc') }}
            </template>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter class="gap-2 sm:justify-end">
          <AlertDialogCancel class="rounded-lg" @click="cancelRemove">{{ t('card.addDialog.cancel') }}</AlertDialogCancel>
          <Button
            type="button"
            class="rounded-lg"
            :disabled="removing"
            @click="confirmRemove"
          >
            {{ removing ? t('collection.removing') : t('collection.remove') }}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <SiteFooter />
    <BackToTop />
    <MobileTabBar />
  </div>
</template>
