/**
 * Decide which dated backups to delete.
 *
 * Distances are absolute calendar days from `now` (UTC). Retained backups are
 * `maxReserve` samples placed uniformly along `log(distance + 1)`, which is a
 * logarithmic density: gaps grow exponentially as backups get farther from
 * today, and a window that is already far from today is thinned almost evenly.
 *
 * The closest backup is always kept when `maxReserve >= 1`. The farthest is
 * kept as well when `maxReserve >= 2`. Equal distances rank the later calendar
 * date as closer to now, so a one-day-ahead file wins a tie against yesterday.
 *
 * @param files Backup create dates (`YYYY-MM-DD`). One entry per date.
 * @param maxReserve Maximum number of backups to keep. `0` deletes every file.
 * @param now Calendar day the curve is centered on. A `Date` is read as its
 *   UTC date. Defaults to the current UTC date.
 * @returns Dates to delete. Iteration order is chronological, oldest first.
 *   The input set is not modified. Nothing is deleted when `files.size` is
 *   already within `maxReserve`.
 *
 * @example
 * ```ts
 * backupRotate(new Set(['2026-10-30', '2026-10-31', '2026-10-29']), 10)
 * ```
 */
export function backupRotate(
  files: ReadonlySet<string>,
  maxReserve: number,
  now: string | Date = new Date(),
): Set<string> {
  if (!(files instanceof Set)) {
    throw new TypeError('files must be a Set of YYYY-MM-DD dates')
  }
  assertMaxReserve(maxReserve)
  const nowUtc = parseNow(now)

  const backups: Backup[] = []
  for (const id of files) {
    if (typeof id !== 'string') {
      throw new TypeError('Backup dates must be YYYY-MM-DD strings')
    }
    const utc = parseIsoDate(id, 'backup date')
    backups.push({
      id,
      utc,
      distance: Math.round(Math.abs(utc - nowUtc) / MS_PER_DAY),
    })
  }

  // Closer dates first. On a tie, the later calendar date ranks as closer.
  backups.sort((a, b) => a.distance - b.distance || b.utc - a.utc)

  if (backups.length <= maxReserve) {
    return new Set()
  }

  const kept = new Set<string>()
  if (maxReserve > 0) {
    const distances = backups.map((backup) => backup.distance)
    for (const index of selectKeepIndices(distances, maxReserve)) {
      const backup = backups[index]
      if (backup === undefined) {
        throw new Error(`Backup index ${index} is out of range`)
      }
      kept.add(backup.id)
    }
  }

  const deleted = new Set<string>()
  for (const backup of [...backups].sort((a, b) => a.utc - b.utc)) {
    if (!kept.has(backup.id)) {
      deleted.add(backup.id)
    }
  }
  return deleted
}

type Backup = {
  id: string
  utc: number
  distance: number
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86_400_000
/** Ignore sub-day float noise when two files are equally close to a sample. */
const TARGET_TIE_DAYS = 1e-6

function assertMaxReserve(maxReserve: number): void {
  if (typeof maxReserve !== 'number') {
    throw new TypeError('maxReserve must be a non-negative integer')
  }
  if (!Number.isInteger(maxReserve) || maxReserve < 0) {
    throw new RangeError('maxReserve must be a non-negative integer')
  }
}

function parseNow(now: string | Date): number {
  if (typeof now === 'string') {
    return parseIsoDate(now, 'now')
  }
  if (now instanceof Date) {
    if (Number.isNaN(now.getTime())) {
      throw new TypeError('now must be a YYYY-MM-DD date or a valid Date')
    }
    const utc = new Date(now.getTime())
    utc.setUTCHours(0, 0, 0, 0)
    return utc.getTime()
  }
  throw new TypeError('now must be a YYYY-MM-DD date or a valid Date')
}

function parseIsoDate(value: string, label: string): number {
  const match = ISO_DATE.exec(value)
  if (!match) {
    throw new TypeError(`Invalid ${label}: ${value}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(0)
  // setUTCFullYear, not Date.UTC: years 0–99 must stay in that century.
  utc.setUTCFullYear(year, month - 1, day)
  utc.setUTCHours(0, 0, 0, 0)
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new TypeError(`Invalid ${label}: ${value}`)
  }
  return utc.getTime()
}

/**
 * Indices of `distances` (sorted ascending) to keep.
 *
 * Sample `keep` targets uniformly between `log(dMin + 1)` and `log(dMax + 1)`
 * and snap each target to the nearest still-available backup. Endpoints are
 * fixed so the closest and farthest backups stay. Scanning from the closer
 * end means an exact tie keeps the backup ranked nearer to now.
 */
function selectKeepIndices(distances: readonly number[], keep: number): number[] {
  const count = distances.length
  if (keep >= count) {
    return Array.from({ length: count }, (_, index) => index)
  }
  if (keep === 1) {
    return [0]
  }

  const nearest = distances[0]
  const farthest = distances[count - 1]
  if (nearest === undefined || farthest === undefined) {
    return []
  }

  const logMin = Math.log(nearest + 1)
  const logMax = Math.log(farthest + 1)
  const chosen: number[] = [0]
  let previous = 0

  for (let slot = 1; slot < keep - 1; slot += 1) {
    const lastLegal = count - keep + slot
    const fraction = slot / (keep - 1)
    const target = Math.exp(logMin + fraction * (logMax - logMin)) - 1
    let best = previous + 1
    let bestError = Number.POSITIVE_INFINITY
    for (let index = previous + 1; index <= lastLegal; index += 1) {
      const distance = distances[index]
      if (distance === undefined) {
        continue
      }
      const error = Math.abs(distance - target)
      if (error + TARGET_TIE_DAYS < bestError) {
        bestError = error
        best = index
      }
    }
    chosen.push(best)
    previous = best
  }

  chosen.push(count - 1)
  return chosen
}
