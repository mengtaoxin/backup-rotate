# @mengtaoxin/backup-rotate

Decide which dated backups to delete so the ones you keep follow a logarithmic curve: dense near today, sparse farther away.

Published on [GitHub Packages](https://github.com/users/mengtaoxin/packages/npm/package/backup-rotate). Add this to your project `.npmrc`, then install:

```ini
@mengtaoxin:registry=https://npm.pkg.github.com
```

```bash
npm install @mengtaoxin/backup-rotate
```

```ts
import { backupRotate } from '@mengtaoxin/backup-rotate'

const deleted = backupRotate(
  new Set(['2026-10-29', '2026-10-30', '2026-10-31']),
  10,
)
```

`backupRotate(files, maxReserve, now?)` returns a `Set` of the dates to delete. Iteration order is chronological, oldest first. The input set is left unchanged.

| Argument | Type | Meaning |
| --- | --- | --- |
| `files` | `Set<string>` | Backup create dates, `YYYY-MM-DD` |
| `maxReserve` | `number` | Maximum number of backups to keep |
| `now` | `string` or `Date` | Optional UTC calendar day the curve is centered on. Defaults to today |

Calendar math is UTC. A `Date` is read as its UTC year, month, and day. Nothing is deleted when the set is already within `maxReserve`. A reserve of `0` deletes every file.

## Curve

Each file is placed by its absolute distance in days from `now`. The `maxReserve` kept dates are the samples

```
distance(i) = (dMin + 1) * ((dMax + 1) / (dMin + 1)) ^ (i / (maxReserve - 1)) - 1
```

`dMin` and `dMax` are the closest and farthest distances in the set, and `i` runs from `0` to `maxReserve - 1`. Uniform steps in `log(distance + 1)` are an exponential spacing in days, so the density of kept backups falls off as `1 / (distance + 1)`.

The closest backup is always kept when at least one slot remains, and the farthest is kept when at least two remain. A year of backups that already sits far from today is thinned almost evenly, because `log` is nearly linear across that narrow relative range. Two files at the same distance rank the later calendar date as closer to now.

```ts
backupRotate(
  new Set([
    '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29',
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
    '2026-12-05',
  ]),
  4,
  '2026-12-05',
)
// keeps 2026-11-25, 2026-12-01, 2026-12-04, 2026-12-05
// gaps from today: 1 day, then 3, then 6
```
