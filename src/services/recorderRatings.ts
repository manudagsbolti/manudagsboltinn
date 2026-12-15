import { db } from '../db/localDb'
import type { Season, PlayerRolePeriod } from '../domain/types'
import { applyRatings } from './seasonAnalytics'
import { fromSnakeCase } from './syncData'

export async function cacheRecorderRatings(raw: unknown, drawRaw?: unknown) {
  const data = fromSnakeCase(raw) as { season: Season; rolePeriods?: PlayerRolePeriod[]; players: { playerId: string; setsPlayed: number; points: number; setWins: number; contributions: number }[] }[]
  const draws = drawRaw === undefined ? undefined : fromSnakeCase(drawRaw) as { seasonId: string; standings: { playerId: string; setWins: number; sessions: number; points: number }[]; pairs: { playerA: string; playerB: string; sets: number }[] }[]
  if (!Array.isArray(data)) throw new Error('Ógilt styrkleikamat.')
  if (draws !== undefined && (!Array.isArray(draws) || draws.some(d => !d.seasonId || !Array.isArray(d.standings) || !Array.isArray(d.pairs) || d.standings.some(p => !p.playerId || ![p.setWins,p.sessions,p.points].every(n => Number.isFinite(Number(n)) && Number(n) >= 0)) || d.pairs.some(p => !p.playerA || !p.playerB || !Number.isFinite(Number(p.sets)) || Number(p.sets) < 0)))) throw new Error('Ógild gögn fyrir liðaskiptingu.')
  const records = data.map(({ season, players, rolePeriods }) => {
    if (!season?.id || !Array.isArray(players)) throw new Error('Ógilt styrkleikamat.')
    const rows = players.map(p => {
      if (!p.playerId || ![p.setsPlayed,p.points,p.setWins,p.contributions].every(v => Number.isFinite(Number(v)) && Number(v) >= 0)) throw new Error('Ógilt styrkleikamat.')
      const setsPlayed = Number(p.setsPlayed)
      return { playerId: p.playerId, setsPlayed, pointsPerSet: setsPlayed ? Number(p.points)/setsPlayed : 0, setWinRate: setsPlayed ? Number(p.setWins)/setsPlayed : 0, contributions: Number(p.contributions), rating: 100 }
    })
    applyRatings(rows)
    if (rolePeriods !== undefined && (!Array.isArray(rolePeriods) || rolePeriods.some(p => p.seasonId !== season.id || !p.playerId || !['REGULAR','SUBSTITUTE'].includes(p.role) || !p.validFrom))) throw new Error('Ógildar leikmannastöður.')
    const draw = draws?.find(d => d.seasonId === season.id)
    return { id: season.id, season, rolePeriods, ratings: Object.fromEntries(rows.map(p => [p.playerId,p.rating])), ...(draw ? { standings: draw.standings, pairs: draw.pairs } : {}), fetchedAt: new Date().toISOString() }
  })
  await db.transaction('rw', db.ratingCache, async () => { await db.ratingCache.clear(); await db.ratingCache.bulkPut(records) })
}
