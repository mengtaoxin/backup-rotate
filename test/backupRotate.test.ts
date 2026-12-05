import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { backupRotate } from '../src/backupRotate.ts'

const MS_PER_DAY = 86_400_000

function parseIso(iso: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) {
    throw new Error(`bad test date ${iso}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(0)
  utc.setUTCFullYear(year, month - 1, day)
  utc.setUTCHours(0, 0, 0, 0)
  return utc.getTime()
}

function formatIso(utc: number): string {
  return new Date(utc).toISOString().slice(0, 10)
}

function shiftDays(iso: string, days: number): string {
  return formatIso(parseIso(iso) + days * MS_PER_DAY)
}

function eachDay(startIso: string, endIso: string): string[] {
  const dates: string[] = []
  for (let utc = parseIso(startIso); utc <= parseIso(endIso); utc += MS_PER_DAY) {
    dates.push(formatIso(utc))
  }
  return dates
}

function retained(files: ReadonlySet<string>, deleted: ReadonlySet<string>): string[] {
  return [...files].filter((date) => !deleted.has(date)).sort()
}

/** Day gaps walking from the newest retained backup toward the oldest. */
function gapsFromNewest(dates: readonly string[]): number[] {
  const newestFirst = [...dates].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
  const gaps: number[] = []
  for (let index = 1; index < newestFirst.length; index += 1) {
    const newer = newestFirst[index - 1]
    const older = newestFirst[index]
    if (newer === undefined || older === undefined) {
      continue
    }
    gaps.push((parseIso(newer) - parseIso(older)) / MS_PER_DAY)
  }
  return gaps
}

function assertIncreasingGaps(dates: readonly string[]): void {
  const gaps = gapsFromNewest(dates)
  for (let index = 1; index < gaps.length; index += 1) {
    const previous = gaps[index - 1]
    const current = gaps[index]
    assert.ok(
      previous !== undefined && current !== undefined && current >= previous,
      `expected non-decreasing gaps, got ${gaps.join(', ')}`,
    )
  }
}

function assertPartition(
  files: ReadonlySet<string>,
  deleted: ReadonlySet<string>,
  maxReserve: number,
): void {
  assert.equal(deleted.size, Math.max(0, files.size - maxReserve))
  for (const date of deleted) {
    assert.equal(files.has(date), true)
  }
  const overlap = [...deleted].filter((date) => retained(files, deleted).includes(date))
  assert.deepEqual(overlap, [])
  assert.equal(retained(files, deleted).length + deleted.size, files.size)
}

describe('backupRotate', () => {
  it('keeps every file from the documented call when the cap is larger than the set', () => {
    const files = new Set(['2026-10-30', '2026-10-31', '2026-10-29'])
    const deleted = backupRotate(files, 10)

    assert.equal(deleted.size, 0)
    assert.deepEqual([...files], ['2026-10-30', '2026-10-31', '2026-10-29'])
  })

  it('returns an empty set when there is nothing to rotate', () => {
    assert.equal(backupRotate(new Set(), 3, '2026-12-05').size, 0)
  })

  it('deletes nothing when the file count equals the reserve', () => {
    const files = new Set(['2026-12-01', '2026-12-03', '2026-12-05'])
    assert.equal(backupRotate(files, 3, '2026-12-05').size, 0)
  })

  it('deletes every file when the reserve is zero', () => {
    const deleted = backupRotate(
      new Set(['2026-12-05', '2026-11-01', '2026-01-01']),
      0,
      '2026-12-05',
    )
    assert.deepEqual([...deleted], ['2026-01-01', '2026-11-01', '2026-12-05'])
  })

  it('keeps only the backup closest to now when the reserve is one', () => {
    const deleted = backupRotate(
      new Set(['2026-12-05', '2026-12-04', '2026-11-01', '2020-01-01']),
      1,
      '2026-12-05',
    )
    assert.deepEqual([...deleted], ['2020-01-01', '2026-11-01', '2026-12-04'])
  })

  it('keeps the closest and farthest backups when the reserve is two', () => {
    const files = new Set(eachDay('2026-11-25', '2026-12-05'))
    const deleted = backupRotate(files, 2, '2026-12-05')
    assert.deepEqual(retained(files, deleted), ['2026-11-25', '2026-12-05'])
  })

  it('places four keeps on an 11-day window at log-spaced ages 0, 1, 4, and 10', () => {
    // Distances from 2026-12-05. log samples of a 10-day span are
    // 0, 11^(1/3)-1 ≈ 1.22, 11^(2/3)-1 ≈ 3.95, and 10, which snap to 0, 1, 4, 10.
    const files = new Set(eachDay('2026-11-25', '2026-12-05'))
    const deleted = backupRotate(files, 4, '2026-12-05')

    assert.deepEqual(retained(files, deleted), [
      '2026-11-25',
      '2026-12-01',
      '2026-12-04',
      '2026-12-05',
    ])
    assert.deepEqual([...deleted], [
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-02',
      '2026-12-03',
    ])
    assert.deepEqual(gapsFromNewest(retained(files, deleted)), [1, 3, 6])
  })

  it('drops the second-oldest day when the reserve is one below a full daily run', () => {
    const files = new Set(eachDay('2026-11-25', '2026-12-05'))
    const deleted = backupRotate(files, 10, '2026-12-05')
    assert.deepEqual([...deleted], ['2026-11-26'])
  })

  it('keeps the sample near the geometric midpoint and deletes the arithmetic one', () => {
    // Ages 0, 1, 5, 20, 100. The middle log sample is sqrt(101)-1 ≈ 9.05,
    // so age 5 is kept and age 20 (nearer the arithmetic midpoint, 50) is deleted.
    const files = new Set([
      '2026-12-05',
      '2026-12-04',
      '2026-11-30',
      '2026-11-15',
      '2026-08-27',
    ])
    const deleted = backupRotate(files, 3, '2026-12-05')

    assert.deepEqual(retained(files, deleted), ['2026-08-27', '2026-11-30', '2026-12-05'])
    assert.deepEqual([...deleted], ['2026-11-15', '2026-12-04'])
  })

  it('keeps the newer file when two candidates are equally far from a log sample', () => {
    // Ages 1, 2, 4, 7 from 2026-12-05. The middle sample is exactly 3,
    // one day from both age 2 (2026-12-03) and age 4 (2026-12-01).
    const deleted = backupRotate(
      new Set(['2026-12-04', '2026-12-03', '2026-12-01', '2026-11-28']),
      3,
      '2026-12-05',
    )
    assert.deepEqual([...deleted], ['2026-12-01'])
  })

  it('measures future dates by absolute distance and ranks a later tie as closer', () => {
    const deleted = backupRotate(
      new Set(['2026-12-04', '2026-12-06']),
      1,
      '2026-12-05',
    )
    assert.deepEqual([...deleted], ['2026-12-04'])
  })

  it('uses absolute distance from now when files sit on both sides of today', () => {
    // Middle sample between 0 and 365 days is sqrt(366)-1 ≈ 18.1, nearer
    // 2026-06-01 (14 days) than 2026-07-15 (30 days).
    const files = new Set([
      '2026-06-15',
      '2026-06-16',
      '2026-06-14',
      '2026-06-01',
      '2026-07-15',
      '2025-06-15',
    ])
    const deleted = backupRotate(files, 3, '2026-06-15')
    assert.deepEqual(retained(files, deleted), ['2025-06-15', '2026-06-01', '2026-06-15'])
  })

  it('keeps the earlier date when two files share the farthest distance', () => {
    const deleted = backupRotate(
      new Set(['2026-06-15', '2026-06-01', '2026-06-29']),
      2,
      '2026-06-15',
    )
    assert.deepEqual([...deleted], ['2026-06-29'])
  })

  it('counts the leap day as one calendar day', () => {
    const files = new Set(['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01'])
    const deleted = backupRotate(files, 3, '2024-03-01')
    // Ages 0, 1, 2, 3. The middle log sample is exactly 1, which is 2024-02-29.
    assert.deepEqual([...deleted], ['2024-02-28'])
    assert.equal(backupRotate(new Set(['2024-02-29']), 1, '2024-03-01').size, 0)
  })

  it('widens gaps toward the past across a daily history', () => {
    const now = '2026-12-05'
    for (const [start, reserve] of [
      ['2025-12-06', 10],
      ['2025-12-06', 20],
      ['2024-03-11', 15],
      ['2026-01-01', 8],
      ['2026-11-25', 4],
    ] as const) {
      const files = new Set(eachDay(start, now))
      const deleted = backupRotate(files, reserve, now)
      const kept = retained(files, deleted)
      assert.equal(kept.length, reserve)
      assert.equal(kept[0], start)
      assert.equal(kept[kept.length - 1], now)
      assertIncreasingGaps(kept)
      const gaps = gapsFromNewest(kept)
      const first = gaps[0]
      const last = gaps[gaps.length - 1]
      assert.ok(
        first !== undefined && last !== undefined && last > first,
        `${start} reserve ${reserve} gaps ${gaps.join(', ')}`,
      )
    }
  })

  it('keeps the recent quarter of a two-year daily history much denser than the oldest quarter', () => {
    const now = '2026-12-05'
    const start = '2025-01-01'
    const files = new Set(eachDay(start, now))
    const deleted = backupRotate(files, 25, now)
    const kept = retained(files, deleted)
    const span = (parseIso(now) - parseIso(start)) / MS_PER_DAY
    const recent = kept.filter((date) => (parseIso(now) - parseIso(date)) / MS_PER_DAY <= span / 4)
    const oldest = kept.filter((date) => (parseIso(now) - parseIso(date)) / MS_PER_DAY >= (span * 3) / 4)

    assert.equal(recent.length, 19)
    assert.equal(oldest.length, 2)
    assert.ok(recent.length > oldest.length * 4)
  })

  it('thins a year that is already far from today almost uniformly', () => {
    const files = new Set(eachDay('2010-01-01', '2010-12-31'))
    const deleted = backupRotate(files, 12, '2026-12-05')
    const gaps = gapsFromNewest(retained(files, deleted))
    const min = Math.min(...gaps)
    const max = Math.max(...gaps)

    assert.equal(gaps.length, 11)
    assert.ok(max - min <= 2, `expected a flat far window, got ${gaps.join(', ')}`)
    assert.ok(min >= 30 && max <= 36)
  })

  it('is idempotent once the set is within the reserve', () => {
    const now = '2026-12-05'
    const files = new Set(eachDay('2026-01-01', now))
    const deleted = backupRotate(files, 10, now)
    const kept = new Set(retained(files, deleted))

    assert.equal(backupRotate(kept, 10, now).size, 0)
  })

  it('does not mutate the input set or the clock', () => {
    const files = new Set(['2026-12-01', '2026-12-05', '2026-10-01'])
    const before = [...files]
    const now = new Date('2026-12-05T00:00:00.000Z')
    const time = now.getTime()

    const deleted = backupRotate(files, 1, now)

    assert.deepEqual([...files], before)
    assert.equal(now.getTime(), time)
    assert.notEqual(deleted, files)
    assert.deepEqual([...deleted], ['2026-10-01', '2026-12-01'])
  })

  it('ignores insertion order', () => {
    const now = '2026-12-05'
    const forward = backupRotate(new Set(eachDay('2026-11-01', now)), 5, now)
    const backward = backupRotate(new Set(eachDay('2026-11-01', now).reverse()), 5, now)
    assert.deepEqual([...forward], [...backward])
  })

  it('treats a Date clock and a YYYY-MM-DD clock as the same UTC day', () => {
    const files = new Set(eachDay('2026-11-25', '2026-12-05'))
    const fromText = backupRotate(files, 4, '2026-12-05')
    const fromDate = backupRotate(files, 4, new Date('2026-12-05T18:45:00.000Z'))
    assert.deepEqual([...fromText], [...fromDate])
  })

  it('reads a Date as its UTC calendar day', () => {
    const files = new Set(['2026-12-05', '2026-12-06'])
    // 23:30 in New York on Dec 5 is already Dec 6 in UTC.
    const deleted = backupRotate(files, 1, new Date('2026-12-05T23:30:00.000-05:00'))
    assert.deepEqual([...deleted], ['2026-12-05'])
  })

  it('defaults now to the current UTC calendar day', () => {
    const utcToday = new Date()
    utcToday.setUTCHours(0, 0, 0, 0)
    const today = utcToday.toISOString().slice(0, 10)
    const deleted = backupRotate(new Set([today, '1970-01-01']), 1)
    assert.deepEqual([...deleted], ['1970-01-01'])
  })

  it('preserves the partition for every reserve on a daily history', () => {
    const files = new Set(eachDay('2026-06-01', '2026-12-05'))
    for (const maxReserve of [0, 1, 2, 3, 7, 10, 40, files.size, files.size + 5]) {
      assertPartition(files, backupRotate(files, maxReserve, '2026-12-05'), maxReserve)
    }
  })

  it('keeps the closest backup, and the farthest when at least two slots remain', () => {
    const now = '2026-12-05'
    const dates = ['2026-12-04', '2026-08-01', '2024-02-29', '2026-12-06', '2020-05-05']
    const files = new Set(dates)
    // Yesterday and tomorrow are equally far; the later date ranks as closer.
    const closest = '2026-12-06'
    const farthest = '2020-05-05'

    const one = backupRotate(files, 1, now)
    assert.equal(one.has(closest), false)
    assert.equal(one.size, dates.length - 1)

    for (const maxReserve of [2, 3, 4]) {
      const deleted = backupRotate(files, maxReserve, now)
      assert.equal(deleted.has(closest), false)
      assert.equal(deleted.has(farthest), false)
    }
  })

  it('holds the keep invariants on seeded random calendars', () => {
    const now = '2026-12-05'
    const nowUtc = parseIso(now)
    let state = 0x12345678
    const random = (): number => {
      state = (state + 0x6d2b79f5) | 0
      let value = Math.imul(state ^ (state >>> 15), 1 | state)
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }

    for (let trial = 0; trial < 40; trial += 1) {
      const count = 1 + Math.floor(random() * 36)
      const offsets = new Set<number>()
      while (offsets.size < count) {
        offsets.add(Math.floor(random() * 2401) - 400)
      }
      const dates = [...offsets].map((offset) => formatIso(nowUtc + offset * MS_PER_DAY))
      const files = new Set(dates)
      const maxReserve = Math.floor(random() * (count + 3))

      const deleted = backupRotate(files, maxReserve, now)
      assertPartition(files, deleted, maxReserve)

      if (maxReserve <= 0) {
        continue
      }
      const kept = retained(files, deleted)
      const ranked = [...dates].sort((a, b) => {
        const distanceA = Math.abs(parseIso(a) - nowUtc)
        const distanceB = Math.abs(parseIso(b) - nowUtc)
        if (distanceA !== distanceB) {
          return distanceA - distanceB
        }
        return a < b ? 1 : -1
      })
      assert.equal(kept.includes(ranked[0] ?? ''), true)
      if (maxReserve >= 2) {
        assert.equal(kept.includes(ranked[ranked.length - 1] ?? ''), true)
      }
    }
  })
})

describe('backupRotate argument checks', () => {
  it('rejects a non-set file collection', () => {
    assert.throws(
      () => backupRotate(['2026-12-05'] as unknown as Set<string>, 1),
      { name: 'TypeError', message: /Set/ },
    )
    assert.throws(
      () => backupRotate(null as unknown as Set<string>, 1),
      TypeError,
    )
  })

  it('rejects backup values that are not date strings', () => {
    assert.throws(
      () => backupRotate(new Set([1 as unknown as string]), 1, '2026-12-05'),
      { name: 'TypeError', message: /YYYY-MM-DD/ },
    )
  })

  it('rejects dates that are not real calendar days', () => {
    for (const date of ['2026-02-29', '2023-02-29', '2024-02-30', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01', '2026/01/01', '2026-01-01T00:00:00', ' 2026-01-01', '']) {
      assert.throws(
        () => backupRotate(new Set([date]), 1, '2026-12-05'),
        { name: 'TypeError', message: `Invalid backup date: ${date}` },
      )
    }
  })

  it('rejects a bad date even when every file would otherwise be deleted', () => {
    assert.throws(
      () => backupRotate(new Set(['2026-12-05', '2026-02-29']), 0, '2026-12-05'),
      TypeError,
    )
  })

  it('rejects a reserve that is not a non-negative integer', () => {
    const files = new Set(['2026-12-05'])
    for (const maxReserve of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(
        () => backupRotate(files, maxReserve, '2026-12-05'),
        { name: 'RangeError', message: /non-negative integer/ },
      )
    }
    assert.throws(
      () => backupRotate(files, '10' as unknown as number, '2026-12-05'),
      { name: 'TypeError', message: /non-negative integer/ },
    )
  })

  it('rejects an invalid clock', () => {
    const files = new Set(['2026-12-05'])
    assert.throws(
      () => backupRotate(files, 1, '2026-13-40'),
      { name: 'TypeError', message: 'Invalid now: 2026-13-40' },
    )
    assert.throws(
      () => backupRotate(files, 1, new Date(Number.NaN)),
      { name: 'TypeError', message: /valid Date/ },
    )
    assert.throws(
      () => backupRotate(files, 1, null as unknown as Date),
      TypeError,
    )
  })
})
