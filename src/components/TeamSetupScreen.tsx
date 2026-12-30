import { DeleteNight } from './DeleteNight'
import { chooseRegularCaptain } from '../domain/captains'
import { CaptainBadge } from './CaptainBadge'
import { NewSessionScreen } from './NewSessionScreen'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/localDb'
import { createSet, type TeamDraft } from '../data/repository'
import { assignmentBalance, buildSeasonAnalytics, compareCompetitionPlayers, seasonStartYearForDate, weightedRandomAssignments } from '../services/seasonAnalytics'
import type { AnalyticsData } from '../services/seasonAnalytics'

const TEAM_PRESETS = [
  { name: 'Blátt', color: '#3b82f6' },
  { name: 'Grænt', color: '#22c55e' },
  { name: 'Mislit', color: '#a855f7' },
]

type SplitMode = 'full' | 'weighted' | 'standings' | 'pairs'

export function TeamSetupScreen({ sessionId, onReady, onCancel, recorder = false }: { sessionId: string; onReady: () => void; onCancel: () => void; recorder?: boolean }) {
  const data = useLiveQuery(async () => {
    const session = await db.sessions.get(sessionId)
    if (!session) return null
    const attendance = await db.sessionPlayers.where('sessionId').equals(sessionId).toArray()
    const players = (await db.players.bulkGet(attendance.map(x => x.playerId))).filter(Boolean)
    const sets = await db.sets.where('sessionId').equals(sessionId).sortBy('setNo')
    return {
      session,
      attendance,
      previousCaptains: sets.length? (await db.setTeams.where('setId').equals(sets.at(-1)!.id).sortBy('sortOrder')).map(t=>t.captainPlayerId):[],
      season: session.seasonId ? await db.seasons.get(session.seasonId) : undefined,
      players: players as NonNullable<(typeof players)[number]>[],
      setNo: sets.length + 1,
      analyticsData: {
        players: await db.players.toArray(), sessions: await db.sessions.toArray(), attendance: await db.sessionPlayers.toArray(),
        sets: await db.sets.toArray(), teams: await db.setTeams.toArray(), memberships: await db.setTeamMembers.toArray(),
        games: await db.games.toArray(), goals: await db.goals.toArray(), backfills: await db.sessionBackfills.toArray(),
      },
    }
  }, [sessionId])
  const cachedRatings = useLiveQuery(() => db.ratingCache.toArray(), [])
  const [teamCount, setTeamCount] = useState(3)
  const [assignments, setAssignments] = useState<Record<string, number>>({})
  const [captains, setCaptains] = useState<Record<number, string>>({})
  const [colors, setColors] = useState([0, 1, 2])
  const [openingOrder, setOpeningOrder] = useState([0, 1, 2])
  const teams = colors.slice(0, teamCount).map(color => TEAM_PRESETS[color])
  const changeColor = (group: number, color: number) => setColors(current => {
    const next = [...current]
    const other = next.indexOf(color)
    if (other >= 0) next[other] = next[group]
    next[group] = color
    return next
  })
  const changeOpeningOrder = (position: number, group: number) => setOpeningOrder(current => {
    const next = [...current]
    const other = next.indexOf(group)
    next[other] = next[position]
    next[position] = group
    return next
  })
  const chooseCaptains = (next: Record<string, number>) => setCaptains(Object.fromEntries(Array.from({length:teamCount},(_,team)=>{
    const ids = Object.keys(next).filter(id=>next[id]===team)
    return [team,chooseRegularCaptain(ids,data?.attendance.filter(a=>a.roleAtSession==='REGULAR').map(a=>a.playerId)??[],data?.previousCaptains[team])??'']
  })))
  const movePlayer = (playerId: string, team: number) => {
    if (assignments[playerId]===team) return
    const next={...assignments,[playerId]:team}
    setAssignments(next); chooseCaptains(next)
  }
  const [splitMode, setSplitMode] = useState<SplitMode>('full')
  const [stage, setStage] = useState<'roster'|'teams'>('roster')
  const [shuffling, setShuffling] = useState(false)
  const [seededCount, setSeededCount] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savingRef = useRef(false)

  const players = useMemo(() => [...(data?.players ?? [])].sort((a,b)=>a.name.localeCompare(b.name,'is')), [data])
  useEffect(() => {
    if (!seededCount && players.length) { setTeamCount(players.length < 6 ? 2 : 3); setSeededCount(true) }
  }, [players.length, seededCount])

  const seasonYear = data ? seasonStartYearForDate(data.session.playedOn) : seasonStartYearForDate(new Date().toISOString().slice(0,10))
  const analytics = useMemo(() => data && !recorder ? buildSeasonAnalytics(data.analyticsData, data.season ?? seasonYear, 'ALL') : null, [data, seasonYear, recorder])
  const ratingSnapshot = cachedRatings?.filter(r => data && r.season.startsOn <= data.session.playedOn && (!r.season.endsOn || r.season.endsOn >= data.session.playedOn)).sort((a,b) => Number(b.season.isActive)-Number(a.season.isActive))[0]
  const ratings = useMemo(() => recorder ? new Map(Object.entries(ratingSnapshot?.ratings ?? {})) : new Map(analytics?.players.map(row => [row.playerId, row.rating]) ?? []), [analytics, recorder, ratingSnapshot])
  const standings = useMemo(() => recorder ? [...(ratingSnapshot?.standings ?? [])].sort((a,b)=>b.setWins-a.setWins||b.sessions-a.sessions||b.points-a.points) : data ? buildSeasonAnalytics(data.analyticsData, data.season ?? seasonYear).players.sort(compareCompetitionPlayers) : [], [data, recorder, seasonYear, ratingSnapshot])

  const split = async () => {
    if (!players.length || shuffling) return
    setShuffling(true)
    setStage('teams')
    setAssignments({})
    await new Promise(resolve => setTimeout(resolve, 520))
    const ids = players.map(p=>p.id)
    const next = splitMode === 'weighted' ? weightedRandomAssignments(ids, teamCount, ratings)
      : splitMode === 'standings' ? standingsAssignments(ids, teamCount, standings.map(p=>p.playerId))
      : splitMode === 'pairs' && data ? pairAssignments(ids, teamCount, data.analyticsData, data.session.seasonId, data.session.id, recorder ? ratingSnapshot?.pairs : undefined)
      : randomAssignments(ids, teamCount)
    setAssignments(next)
    chooseCaptains(next)
    setOpeningOrder([0, 1, 2])
    setShuffling(false)
  }
  const changeCount = (count: number) => { setTeamCount(count); setAssignments({}); setStage('roster') }
  const counts = Array.from({ length: teamCount }, (_, team) => Object.values(assignments).filter(x => x === team).length)
  const unassigned = players.filter(p => assignments[p.id] === undefined)
  const balanced = counts.every(count => count > 0) && unassigned.length === 0
  const balance = balanced ? assignmentBalance(assignments, teamCount, ratings) : 0

  const confirm = async () => {
    if (!balanced || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError('')
    const drafts: TeamDraft[] = teams.map((team, index) => ({ ...team, captainPlayerId: captains[index], playerIds: players.filter(p => assignments[p.id] === index).map(p => p.id) }))
    try {
      await createSet(sessionId, drafts, openingOrder.slice(0, teamCount))
      onReady()
    } catch (cause) {
      setError(`Ekki tókst að hefja settið. ${cause instanceof Error ? cause.message : 'Reyndu aftur.'}`)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (!data) return <section className="screen loading-screen">Hleð hópnum…</section>
  const canEdit = data.session.status === 'draft' && data.setNo === 1
  if (editing && canEdit) return <NewSessionScreen recorder={recorder} edit={{ sessionId, playerIds: players.map(p => p.id), playedOn: data.session.playedOn, seasonId: data.session.seasonId ?? null }} onCancel={() => setEditing(false)} onCreated={() => { setEditing(false); setAssignments({}); setStage('roster'); setSeededCount(false) }}/>

  return <section className="screen page-screen wizard-screen">
    {recorder && <p className="setup-hint">{ratingSnapshot ? `Styrkleikamat úr staðfestum úrslitum á ${ratingSnapshot.season.name}, þar með töldum handskráðum kvöldum. Sótt ${new Date(ratingSnapshot.fetchedAt).toLocaleDateString('is-IS')}. Virkar án nets.` : 'Ekkert styrkleikamat vistað fyrir þessa dagsetningu. Allir fá jafnt vægi þar til mat er sótt með „Athuga tengingu“ á forsíðunni.'}</p>}
    <DeleteNight sessionId={sessionId} onDeleted={onCancel}/>
    <button className="back-button" disabled={shuffling} onClick={() => stage === 'teams' ? setStage('roster') : canEdit ? setEditing(true) : onCancel()}>← {stage === 'teams' ? 'Til baka í hópinn' : canEdit ? 'Breyta hópnum' : 'Á forsíðu'}</button>
    <div className="section-heading"><div><span className="eyebrow">SETT {data.setNo} · {(analytics?.season.name ?? ratingSnapshot?.season.name ?? '')}</span><h1>{stage === 'roster' ? 'Hópurinn í kvöld' : 'Liðin eru klár'}</h1></div>{stage==='teams' && !shuffling && splitMode==='weighted' && <span className={`balance-badge ${balance>=90?'great':''}`}>⚖ {balance}% jafnvægi</span>}</div>

    {stage === 'roster' ? <>
      <article className="roster-card card">
        <header><div><strong>{players.length} leikmenn valdir</strong><small>Staðfestu hópinn áður en dregið er í lið.</small></div><span>✓</span></header>
        {canEdit && <button className="recorder-button" onClick={() => setEditing(true)}>Bæta við / taka úr hópnum</button>}
        <div className="roster-list">{players.map(player => <div key={player.id} className="roster-player"><span className="choice-avatar">{player.name[0]}</span><div><strong>{player.name}</strong>{player.nickname && <small>{player.nickname}</small>}</div>{splitMode==='weighted' && <em>{ratings.has(player.id) ? `R ${ratings.get(player.id)}` : 'Nýr'}</em>}</div>)}</div>
      </article>

      <div className="subheading"><span>LIÐASKIPTING</span><strong>Hvernig á að draga?</strong></div>
      <div className="segmented team-count"><button className={teamCount === 2 ? 'active' : ''} onClick={() => changeCount(2)}>2 lið</button><button className={teamCount === 3 ? 'active' : ''} onClick={() => changeCount(3)} disabled={players.length < 6}>3 lið</button></div>
      <div className="split-mode-grid">
        {<button className={`split-mode card ${splitMode==='weighted'?'selected':''}`} onClick={()=>setSplitMode('weighted')}><span>⚖</span><div><strong>Weighted random</strong><small>Random, en leitast við að jafna lið eftir tölfræði tímabilsins.</small></div><b>{splitMode==='weighted'?'✓':''}</b></button>}
        <button className={`split-mode card ${splitMode==='full'?'selected':''}`} onClick={()=>setSplitMode('full')}><span>🎲</span><div><strong>Full random</strong><small>Engin tölfræði. Allir fara hreint í pottinn.</small></div><b>{splitMode==='full'?'✓':''}</b></button>
        <button disabled={recorder && !ratingSnapshot?.standings} className={`split-mode card ${splitMode==='standings'?'selected':''}`} onClick={()=>setSplitMode('standings')}><span>📊</span><div><strong>Staða í deild</strong><small>Jafnar lið eftir röðun fastamanna; dregið innan styrkleikahópa.</small></div><b>{splitMode==='standings'?'✓':''}</b></button>
        <button disabled={recorder && !ratingSnapshot?.pairs} className={`split-mode card ${splitMode==='pairs'?'selected':''}`} onClick={()=>setSplitMode('pairs')}><span>🤝</span><div><strong>Sjaldnast saman</strong><small>Leitar að liðum þar sem leikmenn hafa sjaldan verið saman í setti.</small></div><b>{splitMode==='pairs'?'✓':''}</b></button>
      </div>
      {recorder && !ratingSnapshot?.pairs && <p className="setup-hint">Samstilltu á forsíðu til að sækja gögn fyrir stöðu og pörun. Þau haldast í tækinu án nets.</p>}
      {splitMode==='weighted' && <div className="weight-note">📈 Styrkleikamat notar stig/sett, settsigra og mörk + stoðsendingar á {(analytics?.season.name ?? ratingSnapshot?.season.name ?? '')}. Nýir leikmenn byrja á hlutlausu vægi (100). Samanlagður styrkur er summa mats leikmanna; jafnvægi miðast við meðalstyrk, ekki liðsstig úr leikjum.</div>}
      <div className="sticky-action"><button className="primary jumbo split-button" onClick={()=>void split()}>⤨ SKIPTA Í LIÐ</button><small>Þú sérð dráttinn eiga sér stað áður en liðin birtast.</small></div>
    </> : <>
      <div className="split-toolbar"><button disabled={shuffling} onClick={()=>{setStage('roster')}}>← Hópur</button><div className="split-mode-pill">{({weighted:'⚖ Weighted random',full:'🎲 Full random',standings:'📊 Staða í deild',pairs:'🤝 Sjaldnast saman'})[splitMode]}</div><button className="shuffle-button" disabled={shuffling} onClick={()=>void split()}>⤨ Draga aftur</button></div>
      {shuffling ? <div className="shuffle-stage card"><div className="shuffle-orb">⤨</div><h2>Drögum í lið…</h2><div className="shuffle-names">{players.slice(0,6).map((p,i)=><span key={p.id} style={{animationDelay:`${i*70}ms`}}>{p.name}</span>)}</div></div> : <>
        <p className="setup-hint">Liðin eru tillaga. Þú getur fært leikmann handvirkt með litapunktunum áður en settið hefst.</p>
        <p className="setup-hint"><CaptainBadge/> Aðeins fastamenn geta verið fyrirliðar. Veldu fyrirliða hér eða láttu dráttinn ráða. Nýr dráttur forðast síðasta fyrirliða ef annar fastamaður er í liðinu.</p>
        <p className="setup-hint">Veldu lit við hvert lið. Litaskipti halda leikmönnum og fyrirliðum saman. Veldu síðan hvaða lið byrja inni hér fyrir neðan.</p>
        <div className={`team-setup-grid cols-${teamCount}`}>
          {teams.map((team, teamIndex) => <section className="team-column card" key={teamIndex} style={{ '--team-color': team.color } as React.CSSProperties}>
            <header><span className="team-dot"/><div><strong>{team.name}</strong><small>{counts[teamIndex]} leikmenn · meðalstyrkur {teamStrength(assignments,teamIndex,ratings)} · samanlagt {teamTotal(assignments,teamIndex,ratings)}</small></div></header>
            <label className="team-color-choice">Litur liðs {teamIndex + 1}<select value={colors[teamIndex]} onChange={event => changeColor(teamIndex, Number(event.target.value))}>{TEAM_PRESETS.map((preset, index) => <option key={preset.name} value={index}>{preset.name}</option>)}</select></label>
            <label className="team-color-choice">Fyrirliði<select aria-label={`Fyrirliði liðs ${teamIndex+1}`} value={captains[teamIndex]??''} onChange={e=>setCaptains(c=>({...c,[teamIndex]:e.target.value}))}>{!captains[teamIndex]&&<option value="">Enginn fastamaður í liðinu</option>}{players.filter(p=>assignments[p.id]===teamIndex&&data.attendance.some(a=>a.playerId===p.id&&a.roleAtSession==='REGULAR')).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <div className="team-members">
              {players.filter(p => assignments[p.id] === teamIndex).map(player => <div className="assignment-player" key={player.id}><span>{captains[teamIndex]===player.id && <CaptainBadge/>}{player.name}</span><div className="mini-team-switch">{teams.map((preset, idx) => <button key={preset.name} title={`Færa í ${preset.name}`} className={idx === teamIndex ? 'current' : ''} style={{ background: preset.color }} onClick={() => movePlayer(player.id,idx)}/>)}</div></div>)}
            </div>
          </section>)}
        </div>
        {!balanced && <div className="warning-banner">Öll lið þurfa leikmenn og hver leikmaður þarf lið. Lið mega vera misstór.</div>}
        <div className="start-order card"><strong>Upphafsröð</strong><div>{openingOrder.slice(0, teamCount).map((group, position) => <label key={position}>{position === 2 ? 'Bíður' : `Byrjar inni · lið ${position + 1}`}<select value={group} onChange={event => changeOpeningOrder(position, Number(event.target.value))}>{teams.map((team, index) => <option key={index} value={index}>{team.name}</option>)}</select></label>)}</div></div>
        {error && <p className="warning-banner" role="alert">{error}</p>}
        <div className="sticky-action"><button className="primary jumbo" disabled={!balanced || saving} onClick={() => void confirm()}>{saving ? 'Vista lið…' : <>Byrja Sett {data.setNo} <span>→</span></>}</button></div>
      </>}
    </>}
  </section>
}

function randomAssignments(ids: string[], teamCount: number): Record<string, number> {
  const shuffled = [...ids].sort(() => Math.random() - 0.5)
  return Object.fromEntries(shuffled.map((id, index) => [id, index % teamCount]))
}
function teamStrength(assignments:Record<string,number>, team:number, ratings:Map<string,number>) {
  const ids=Object.entries(assignments).filter(([,t])=>t===team).map(([id])=>id)
  if(!ids.length) return '—'
  return Math.round(ids.reduce((s,id)=>s+(ratings.get(id)??100),0)/ids.length)
}
function teamTotal(assignments:Record<string,number>, team:number, ratings:Map<string,number>) {
  return Object.entries(assignments).filter(([,t])=>t===team).reduce((sum,[id])=>sum+(ratings.get(id)??100),0)
}
function standingsAssignments(ids:string[], teamCount:number, ranking:string[]) {
  const rank = new Map(ranking.map((id,i)=>[id,i]))
  const ordered = [...ids].sort((a,b)=>(rank.get(a)??Number.MAX_SAFE_INTEGER)-(rank.get(b)??Number.MAX_SAFE_INTEGER))
  const result:Record<string,number> = {}
  for(let i=0;i<ordered.length;i+=teamCount) {
    const groups = Array.from({length:teamCount},(_,n)=>n).sort(()=>Math.random()-.5)
    ordered.slice(i,i+teamCount).forEach((id,n)=>{result[id]=groups[n]})
  }
  return result
}
function pairAssignments(ids:string[], teamCount:number, data:AnalyticsData, seasonId:string|null|undefined, currentSession:string, cachedPairs?:{playerA:string;playerB:string;sets:number}[]) {
  const counts = new Map<string,number>()
  const key = (a:string,b:string)=>JSON.stringify([a,b].sort())
  const add = (members:string[], times=1)=>{for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){const k=key(members[i],members[j]);counts.set(k,(counts.get(k)??0)+times)}}
  if(cachedPairs) for(const pair of cachedPairs) counts.set(key(pair.playerA,pair.playerB),Number(pair.sets))
  else {
    const sessions = new Set(data.sessions.filter(s=>s.id!==currentSession && s.seasonId===seasonId && s.status==='completed').map(s=>s.id))
    for(const set of data.sets.filter(s=>sessions.has(s.sessionId) && (s.status==='completed'||data.games.some(g=>g.setId===s.id&&g.startedAt))))
      for(const team of data.teams.filter(t=>t.setId===set.id)) add(data.memberships.filter(m=>m.teamId===team.id).map(m=>m.playerId))
    for(const backfill of data.backfills??[]) if(sessions.has(backfill.sessionId)) for(const team of backfill.teams) add(team.playerIds,backfill.rounds.length)
  }
  let best = randomAssignments(ids,teamCount), bestScore = Infinity
  for(let n=0;n<1500;n++) {
    const candidate = randomAssignments(ids,teamCount)
    let score=0
    for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)if(candidate[ids[i]]===candidate[ids[j]])score+=counts.get(key(ids[i],ids[j]))??0
    if(score<bestScore){best=candidate;bestScore=score;if(score===0)break}
  }
  return best
}
