import type { Season } from '../domain/types'
import { buildSetTeamStats } from '../domain/rules'
import { buildSeasonAnalytics, compareCompetitionPlayers, playerGameRecord, type AnalyticsData } from './seasonAnalytics'
import { db } from '../db/localDb'
import { supabase } from '../lib/supabase'

export const sections = [
  ['facts','Nokkrar staðreyndir'], ['best','Besta pörunin'], ['worst','Versta pörunin'],
  ['never','Aldrei saman'], ['often','Oftast saman'], ['attendance','Besta og versta mæting'],
  ['sweeps','Sóparar — öll sett unnin á kvöldi'],
  ['choke','Kafnarinn'], ['goals','Marka hrókarnir'], ['nix','Nixarinn'],
  ['subs','Varamenn'], ['podium','Verðlaunasæti'], ['table','Staðan'],
  ['extra','Viðbót: stoðsendingar og kvöldmet'], ['discussion','Pallborðsumræða'],
  ['wild','Sturlaðar staðreyndir'],
] as const
export type SectionKey = typeof sections[number][0]
export interface Slide {
  title: string; note?: string; notice?: string; columns: string[]; rows: string[][]
  layout?: 'compact-table' | 'pair-list' | 'fun-facts'
  highlightRows?: number[]
  story?: { kind: 'choke' | 'nix' | 'podium' | 'attendance'; phase: 'intro' | 'score' | 'reveal'; caption: string; value?: string; rank?: number; intensity?: number; finale?: boolean }
}
export interface Presentation {
  id: string; title: string; seasonId: string; eventDate: string; cutoff: string; startsOn?: string
  kind: 'midterm' | 'final'; publishedAt: string; schemaVersion: 1
  slides: Slide[]; source?: AnalyticsData & { season: Season }
  pendingTieGroups?: {playerIds:string[];places:number[]}[]
}
export async function readPresentationData() {
  return db.transaction('r', [db.seasons,db.players,db.sessions,db.sessionPlayers,db.sets,db.setTeams,db.setTeamMembers,db.games,db.goals,db.sessionBackfills], async () => ({
    seasons: await db.seasons.orderBy('startsOn').reverse().toArray(), players: await db.players.toArray(),
    sessions: await db.sessions.toArray(), attendance: await db.sessionPlayers.toArray(), sets: await db.sets.toArray(),
    teams: await db.setTeams.toArray(), memberships: await db.setTeamMembers.toArray(), games: await db.games.toArray(),
    goals: await db.goals.toArray(), backfills: await db.sessionBackfills.toArray(),
  }))
}
export function buildPresentation(data: AnalyticsData, season: Season, options: {
  title: string; kind: Presentation['kind']; eventDate: string; cutoff: string; startsOn?: string; sections: SectionKey[]; minimumPairSets: number; pairLimit?: 5|10|15|20; finalTieOrder?:string[]; discussion: string
}): Presentation {
  if (!options.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(options.eventDate) || !/^\d{4}-\d{2}-\d{2}$/.test(options.cutoff) || options.cutoff > options.eventDate) throw new Error('Athugaðu heiti, viðburðardag og lokadag gagna.')
  if (!Number.isInteger(options.minimumPairSets) || options.minimumPairSets < 1) throw new Error('Lágmark para þarf að vera heil tala, a.m.k. 1.')
  const pairLimit=options.pairLimit??15
  if(![5,10,15,20].includes(pairLimit))throw new Error('Veldu 5, 10, 15 eða 20 pör.')
  const startsOn = options.startsOn ?? season.startsOn
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || startsOn > options.cutoff) throw new Error('Upphafsdagur þarf að vera fyrir eða á lokadegi gagna.')
  const sessions = buildSeasonAnalytics(data, season, 'ALL', { startsOn, endsOn: options.cutoff }).sessions
  if (!sessions.length) throw new Error('Engin kláruð kvöld á þessu tímabili.')
  const sessionIds = new Set(sessions.map(s=>s.id)), sets = data.sets.filter(s=>sessionIds.has(s.sessionId))
  const setIds = new Set(sets.map(s=>s.id)), games = data.games.filter(g=>setIds.has(g.setId)), gameIds = new Set(games.map(g=>g.id))
  const attendance = data.attendance.filter(a=>sessionIds.has(a.sessionId))
  const playerIds = new Set(attendance.map(a=>a.playerId))
  const source = structuredClone({ season, players:data.players.filter(p=>playerIds.has(p.id)), sessions, attendance, sets,
    teams:data.teams.filter(t=>setIds.has(t.setId)), memberships:data.memberships.filter(m=>setIds.has(m.setId)), games,
    goals:data.goals.filter(g=>gameIds.has(g.gameId)), backfills:data.backfills?.filter(b=>sessionIds.has(b.sessionId)) ?? [] })
  const regular = buildSeasonAnalytics(source,season), subs = buildSeasonAnalytics(source,season,'SUBSTITUTE')
  const all = buildSeasonAnalytics(source,season,'ALL')
  const name = (id:string)=>source.players.find(p=>p.id===id)?.name ?? id
  const pct = (a:number,b:number)=>b ? `${(100*a/b).toLocaleString('is-IS',{maximumFractionDigits:1})}%` : '—'
  const totalSets = all.totals.sets
  const regularIds = [...new Set(attendance.filter(a=>a.roleAtSession==='REGULAR').map(a=>a.playerId))].sort((a,b)=>name(a).localeCompare(name(b),'is'))
  const pairs = new Map<string,{ids:string[]; played:number; wins:number; goals:number; chokes:number; games:number|null}>()
  for(let i=0;i<regularIds.length;i++)for(let j=i+1;j<regularIds.length;j++)pairs.set(JSON.stringify([regularIds[i],regularIds[j]]),{ids:[regularIds[i],regularIds[j]],played:0,wins:0,goals:0,chokes:0,games:0})
  const addTeam = (sessionId:string, ids:string[], wins:boolean, goals:number, choke:boolean, gameCount:number|null)=>{
    const eligible = ids.filter(id=>attendance.some(a=>a.sessionId===sessionId&&a.playerId===id&&a.roleAtSession==='REGULAR'))
    for(const pair of pairs.values())if(pair.ids.every(id=>eligible.includes(id))){pair.played++;pair.wins+=Number(wins);pair.goals+=goals;pair.chokes+=Number(choke);pair.games=pair.games===null||gameCount===null?null:pair.games+gameCount}
  }
  for(const set of sets){
    const localGames=games.filter(g=>g.setId===set.id)
    if(set.status!=='completed'&&!localGames.some(g=>g.startedAt))continue
    const session=sessions.find(s=>s.id===set.sessionId)!
    for(const team of buildSetTeamStats(set,source.teams.filter(t=>t.setId===set.id),localGames,session))
      addTeam(session.id,source.memberships.filter(m=>m.teamId===team.teamId).map(m=>m.playerId),team.isWinner,team.smallWins,team.isChoke,localGames.filter(g=>g.status==='completed'&&(g.holderTeamId===team.teamId||g.challengerTeamId===team.teamId)).length)
  }
  for(const b of source.backfills)for(const round of b.rounds){
    const highest=Math.max(...b.teams.map(t=>round.teamGoals[t.code]??0))
    const leaders=b.teams.filter(t=>(round.teamGoals[t.code]??0)===highest)
    for(const t of b.teams){const score=round.teamGoals[t.code]??0;const won=highest>=4&&leaders.length===1&&leaders[0].code===t.code;addTeam(b.sessionId,t.playerIds,won,score,!won&&score===3,b.teams.length===2?b.teams.reduce((n,team)=>n+(round.teamGoals[team.code]??0),0):null)}
  }
  const periodNote = `${season.name} · Gögn ${startsOn}–${options.cutoff} að báðum dögum meðtöldum · ${sessions.length} kláruð kvöld · ${totalSets} spiluð sett.`
  const slides:Slide[]=[{title:options.title.trim(),note:`Viðburður ${options.eventDate}. ${periodNote} Kvöld: ${sessions.map(s=>s.playedOn).join(', ')}.`,columns:[],rows:[]}]
  const add=(key:SectionKey,title:string,columns:string[],rows:string[][],note?:string,notice?:string)=>{
    if(!options.sections.includes(key))return
    if (['best','worst','often','goals','extra'].includes(key)) {
      const total = rows.length
      const limit=key==='best'||key==='worst'?pairLimit:key==='often'?15:5
      rows = rows.slice(0, limit)
      if (total > limit) note = `${note ?? ''} Sýndar eru ${limit} af ${total} niðurstöðum.`.trim()
    }
    const compact=['table','often','best','worst','attendance','sweeps'].includes(key)
    const pageSize = compact ? Math.max(1,rows.length) : key === 'never' ? 32 : 8
    const pages=Math.max(1,Math.ceil(rows.length/pageSize))
    for(let page=0;page<pages;page++)slides.push({title:pages>1?`${title} · ${page+1}/${pages}`:title,columns,rows:rows.slice(page*pageSize,page*pageSize+pageSize),note:note??(rows.length?undefined:'Engin skráð niðurstaða.'),...(notice?{notice}:{}),...(compact?{layout:'compact-table' as const}:key==='never'?{layout:'pair-list' as const}:{})})
  }
  const common=`${periodNote} Fastamenn eingöngu, samkvæmt hlutverki hvers kvölds. Jafnar tölur eru jafnar niðurstöður.`
  const awardStory = (key: 'choke' | 'nix', title: string, metric: 'chokes' | 'nixDays', unit: string, note: string) => {
    if (!options.sections.includes(key)) return
    const levels = [...new Set(regular.players.map(p => p[metric]).filter(value => value > 0))].sort((a,b)=>b-a).slice(0,key==='choke'?3:2).reverse()
    if (!levels.length) {
      slides.push({ title, columns: [], rows: [], note, story: { kind: key, phase: 'score', value: '0', caption: 'Enginn á þennan vafasama heiður. Í bili.' } })
      return
    }
    levels.forEach((value, levelIndex) => {
      const members = regular.players.filter(p=>p[metric]===value).sort((a,b)=>name(a.playerId).localeCompare(name(b.playerId),'is'))
      const highest = levelIndex === levels.length - 1
      const intensity=levels.length===1?(key==='nix'?1:3):1+Math.round(2*levelIndex/(levels.length-1))
      slides.push({ title, columns: ['Leikmaður',unit], rows: members.map(p=>[name(p.playerId),String(value)]), note, story: { kind: key, phase: 'reveal', intensity, value: `${value} ${unit}`, caption: highest ? (members.length>1?'Þeir deila þessum vafasama heiðri.':'Hér er meistarinn í þessum flokki!') : (levelIndex===0?'Þetta leit svo vel út…':'En það er hægt að gera enn verr…'), finale: highest } })
    })
  }
  add('facts','Nokkrar staðreyndir',['Staðreynd','Fjöldi'],[['Kvöld',String(sessions.length)],['Spiluð sett',String(totalSets)],['Skráð mörk',String(all.totals.goals)],['Leikmenn',String(all.players.length)],['Varamenn',String(subs.players.length)],['Mæting fastamanna',pct(regular.players.reduce((n,p)=>n+p.sessions,0),regular.players.length*sessions.length)]],'Mæting miðar við fastamenn með skráða mætingu á tímabilinu × öll kvöld. Mörk telja skráð einstaklingsmörk og sjálfsmörk; eldri liðsmörk geta haft aðra þekju.')
  const pairRows=(ps:typeof pairs extends Map<string,infer P>?P[]:never)=>ps.map(p=>[p.ids.map(name).join(' + '),String(p.wins),String(p.played),pct(p.wins,p.played),String(p.goals),p.games===null?'—':String(p.games),String(p.chokes)])
  const eligible=[...pairs.values()].filter(p=>p.played>=options.minimumPairSets)
  const pairNote=`${common} Allt að ${pairLimit} valkostir fyrir kosningu í salnum. Lágmark ${options.minimumPairSets} sameiginleg sett. Hlutfall = unnin / sameiginleg sett. Unnir leikir = sameiginlegir smáleikjasigrar. Tveggja liða handskráning telur skráða sigra beggja liða sem leiki; óskráð jafntefli vantar.`
  const pairColumns=['Par','Unnin sett','Sett','Hlutfall','Unnir leikir','Leikir','Choke']
  const addPairs = (key:'best'|'worst', title:string) => {
    const sorted=[...eligible].sort((a,b)=>key==='best'?b.wins/b.played-a.wins/a.played||b.played-a.played:a.wins/a.played-b.wins/b.played||b.played-a.played)
    const selected=sorted.slice(0,pairLimit)
    const showGames=selected.every(p=>p.games!==null)
    const columns=showGames?pairColumns:pairColumns.filter(c=>c!=='Leikir')
    const rows=pairRows(selected).map(row=>showGames?row:row.filter((_,i)=>i!==5))
    add(key,title,columns,rows,`${pairNote} ${showGames?'':'Leikjafjöldi falinn þar sem sum eldri gögn vantar mótherja og jafntefli.'}`)
    if(options.sections.includes(key)&&selected.length){
      const score=(p:typeof selected[number])=>key==='best'?p.wins*p.wins/p.played:(p.played-p.wins)**2/p.played
      const ranked=selected.map((p,i)=>({i,score:score(p)})).sort((a,b)=>b.score-a.score)
      const cutoff=ranked[Math.min(1,ranked.length-1)].score
      const indices=ranked.filter(x=>x.score>=cutoff)
      slides.push({title:`${title} · hápunktur`,columns,rows,layout:'compact-table',highlightRows:indices.map(x=>x.i),note:`Tillaga byggð á fjölda ${key==='best'?'sigra':'tapsetta'} og hlutfalli: ${key==='best'?'sigrar × sigurhlutfall':'töp × taphlutfall'}. Kosning ræður endanlegri niðurstöðu. ${pairNote}`})
    }
  }
  addPairs('best','Besta pörunin')
  addPairs('worst','Versta pörunin')
  add('never','Aldrei saman',['Par'],[...pairs.values()].filter(p=>!p.played).map(p=>[p.ids.map(name).join(' + ')]),`${common} Leikmenn sem hafa mætt sem fastamenn á tímabilinu.`)
  const often=[...pairs.values()].filter(p=>p.played).sort((a,b)=>b.played-a.played).slice(0,15)
  const showOftenGames=often.every(p=>p.games!==null)
  add('often','Oftast saman',showOftenGames?pairColumns:pairColumns.filter(c=>c!=='Leikir'),pairRows(often).map(row=>showOftenGames?row:row.filter((_,i)=>i!==5)),`${common} Allt að 15 pör, raðað eftir sameiginlegum settum. ${showOftenGames?'':'Leikjafjöldi falinn þar sem eldri gögn vantar mótherja og jafntefli.'}`)
  const playerRows=(metric:'sessions'|'chokes'|'goals'|'nixDays',ascending=false)=>[...regular.players].sort((a,b)=>(ascending?1:-1)*(a[metric]-b[metric])).map(p=>[name(p.playerId),String(p[metric]),...(metric==='sessions'?[pct(p.sessions,sessions.length)]:[])])
  const attendanceRows=playerRows('sessions')
  if(options.sections.includes('attendance')) {
    const levels=[...new Set(attendanceRows.map(r=>Number(r[1])))].slice(0,3).reverse()
    levels.forEach((value,index)=>slides.push({title:'Besta mæting · uppgjör',columns:['Leikmaður','Kvöld','Mæting'],rows:attendanceRows.filter(r=>Number(r[1])===value),note:`${common} Mæting / öll kláruð kvöld; aðeins kvöld sem fastamaður telja.`,story:{kind:'attendance',phase:'reveal',intensity:levels.length===1?3:1+Math.round(2*index/(levels.length-1)),value:`${value} kvöld`,caption:index===levels.length-1?'Hér eru mætingarmeistararnir!':'Hverjir mættu enn oftar?',finale:index===levels.length-1}}))
  }
  const sweepRows=regular.players.filter(p=>p.sweeps>0).sort((a,b)=>b.sweeps-a.sweeps).map(p=>[name(p.playerId),String(p.sweeps),sessions.filter(s=>buildSeasonAnalytics({...source,sessions:[s]},season).players.find(r=>r.playerId===p.playerId)?.sweeps).map(s=>s.playedOn).join(', ')])
  if(options.sections.includes('sweeps')) for(const [title,rows] of [['Sópararnir · einn sópur',sweepRows.filter(r=>Number(r[1])===1)],['Sópararnir · tveir eða fleiri sópar',sweepRows.filter(r=>Number(r[1])>=2)]] as const) if(rows.length) slides.push({title,columns:['Leikmaður','Sópanir','Kvöld'],rows,note:`${common} Sópun: vinnur öll spiluð sett kvöldsins.`})
  const lowAttendance=playerRows('sessions',true).filter(r=>Number(r[1])/sessions.length<.5)
  if(lowAttendance.length)add('attendance','Versta mæting',['Leikmaður','Kvöld','Mæting'],lowAttendance,`${common} Aðeins mæting undir 50%.`)
  awardStory('choke','Kafnarinn','chokes','choke',`${common} Choke: tapsett með einu stigi minna en þarf til sigurs.`)
  add('goals','Marka hrókarnir',['Leikmaður','Mörk'],playerRows('goals'),`${common} Sjálfsmörk telja ekki sem mörk skorarans.`)
  awardStory('nix','Nixarinn','nixDays','nix',`${common} Nix: mætt og spilað en ekkert sett unnið allt kvöldið. Stig í smáleikjum útiloka ekki nix.`)
  const finalTieOrder=options.finalTieOrder??[]
  if(new Set(finalTieOrder).size!==finalTieOrder.length)throw new Error('Sami leikmaður má ekki vera í fleiri en einu úrslitasæti.')
  const finalIndex=(id:string)=>finalTieOrder.includes(id)?finalTieOrder.indexOf(id):Number.MAX_SAFE_INTEGER
  const standings=[...regular.players].sort((a,b)=>compareCompetitionPlayers(a,b)||finalIndex(a.playerId)-finalIndex(b.playerId)||name(a.playerId).localeCompare(name(b.playerId),'is'))
  const pendingTieGroups:NonNullable<Presentation['pendingTieGroups']>=[]
  for(let i=0;i<Math.min(3,standings.length);){
    const tied=standings.filter(p=>compareCompetitionPlayers(p,standings[i])===0)
    const needed=Math.min(3-i,tied.length)
    if(tied.length>1&&tied.filter(p=>finalTieOrder.includes(p.playerId)).length<needed)pendingTieGroups.push({playerIds:tied.map(p=>p.playerId),places:Array.from({length:needed},(_,j)=>i+j+1)})
    i+=tied.length
  }
  const tableRows=(players:typeof standings,includeAssists=false)=>players.map(p=>{
    const record=playerGameRecord(p)
    const aggregateNights=source.backfills.filter(b=>b.teams.some(t=>t.playerIds.includes(p.playerId))&&attendance.some(a=>a.sessionId===b.sessionId&&a.playerId===p.playerId&&(players===standings?a.roleAtSession==='REGULAR':a.roleAtSession==='SUBSTITUTE')))
    const known=aggregateNights.filter(b=>b.teams.length===2).reduce((sum,b)=>sum+b.rounds.reduce((n,r)=>n+b.teams.reduce((m,t)=>m+(r.teamGoals[t.code]??0),0),0),0)
    const unknown=aggregateNights.some(b=>b.teams.length!==2)
    const played=aggregateNights.length?String(p.miniGames+known+(unknown?aggregateNights.filter(b=>b.teams.length!==2).reduce((sum,b)=>sum+b.rounds.reduce((n,r)=>n+(r.teamGoals[b.teams.find(t=>t.playerIds.includes(p.playerId))!.code]??0),0),0):0)):record.played
    return [name(p.playerId),String(p.setWins),pct(p.setWins,totalSets),pct(p.setWins,p.setsPlayed),String(p.goals),...(includeAssists?[String(p.assists),String(p.contributions)]:[]),played,record.draws,record.wins,record.coverage,String(p.chokes),String(p.nixDays),pct(p.sessions,sessions.length)]
  })
  const columns=['Leikmaður','Sett','ABS','ADJ','Mörk','Spilaðir leikir','Jafntefli','Unnir leikir','Kvöld með leikjagögnum','Choke','Nix','Mæting']
  const rankingNote=`${periodNote} Aðeins framlag sem fastamaður. Röðun: ABS → mæting → stig úr smáleikjum. ABS = unnin sett / ${totalSets} sett tímabilsins. ADJ = unnin sett / spiluð sett viðkomandi. Í handskráðum tveggja liða kvöldum telja skráðir sigrar beggja liða sem leikir; óskráð jafntefli vantar. Í þriggja liða kvöldum er mótherji ekki skráður: tölur sýna lágmark sem inniheldur skráða sigra en ekki óþekkt töp eða jafntefli. Dálkurinn Kvöld með leikjagögnum telur nákvæmlega skráð kvöld.`
  if(options.sections.includes('subs')) {
    const rows=tableRows([...subs.players].sort((a,b)=>b.setWins-a.setWins))
    const groups=[[0,1,2,3,4,5,7],[0,6,8,9,10,11]]
    for(const [groupIndex,indices] of groups.entries()) {
      const pages=Math.max(1,Math.ceil(rows.length/6))
      for(let page=0;page<pages;page++) slides.push({title:`${groupIndex===0?'Varamenn':'Varamenn · leikir og mæting'}${pages>1?` · ${page+1}/${pages}`:''}`,layout:'compact-table',columns:indices.map(i=>columns[i]),rows:rows.slice(page*6,page*6+6).map(row=>indices.map(i=>row[i])),note:'Aðeins framlag á kvöldum sem varamaður. Handskráðir leikir geta verið lágmark ef mótherja eða jafntefli vantar.'})
    }
  }
  if(options.sections.includes('podium'))for(const rank of [3,2,1]){
    const winners=standings[rank-1]?[standings[rank-1]]:[]
    if(!winners.length)continue
    if(pendingTieGroups.some(g=>g.places.includes(rank))){slides.push({title:`${rank}. sæti — bíður úrslita`,columns:[],rows:[],note:rankingNote,story:{kind:'podium',phase:'score',rank,caption:'Enn jafnt í ABS, mætingu og stigum. Veljið úrslitaröð eftir kosningu áður en gefið er út.',value:'?'}});continue}
    const title=`${rank}. sæti`, score=pct(winners[0].setWins,totalSets)
    slides.push({title,columns:['Leikmaður','ABS','Unnin sett'],rows:winners.map(p=>[name(p.playerId),pct(p.setWins,totalSets),String(p.setWins)]),note:rankingNote,story:{kind:'podium',phase:'reveal',rank,value:score,caption:rank===1?'Toppurinn er þinn. Njóttu augnabliksins.':'Stígðu fram. Þetta er þitt augnablik.',finale:rank===1}})
  }
  add('table','Staðan',[...columns.slice(0,5),'Assist','G+A',...columns.slice(5)],tableRows(standings,true),rankingNote,[regular.assistsIncomplete?'Stoðsendingar vantar í hluta gagnanna.': '',source.backfills.length?'Handskráð kvöld: tölur um spilaða leiki geta verið lágmark þegar mótherja eða jafntefli vantar.':''].filter(Boolean).join(' ')||undefined)
  add('extra','Stoðsendingar',['Leikmaður','Stoðs.','G+A'],[...regular.players].sort((a,b)=>b.assists-a.assists).map(p=>[name(p.playerId),String(p.assists),String(p.contributions)]),regular.assistsIncomplete?'Stoðsendingar vantar í hluta gagnanna. G+A sýnir aðeins skráð framlag.':common,regular.assistsIncomplete?'Eldri kvöld hafa ekki fulla stoðsendingaskráningu.':undefined)
  add('discussion','Pallborðsumræða',['Umræðuefni'],options.discussion.split('\n').map(s=>s.trim()).filter(Boolean).map(s=>[s]))
  if(options.sections.includes('wild')) {
    const facts:string[][]=[]
    if(standings.length){
      const leaders=standings.filter(p=>p.setWins===standings[0].setWins)
      const next=standings.find(p=>p.setWins<standings[0].setWins)
      if(leaders.length>1)facts.push(['Það er þröngt á toppnum',`${leaders.length} menn`,`${leaders.map(p=>name(p.playerId)).join(', ')} deila toppnum með ${standings[0].setWins} unnin sett.`])
      else if(next)facts.push(['Bilið á toppnum',`${leaders[0].setWins-next.setWins} sett`,`${name(leaders[0].playerId)} hefur ${leaders[0].setWins} unnin sett; næsta niðurstaða er ${next.setWins}.`])
      const scorers=[...regular.players].sort((a,b)=>b.goals-a.goals), totalGoals=scorers.reduce((n,p)=>n+p.goals,0)
      if(totalGoals>0){const top=scorers.filter(p=>p.goals>0).slice(0,3);const goals=top.reduce((n,p)=>n+p.goals,0);facts.push(['Markaverksmiðjan',pct(goals,totalGoals),`${top.map(p=>name(p.playerId)).join(', ')}: ${goals} af ${totalGoals} mörkum fastamanna. ${top.length===1?'Einn maður sér':`${top.length} menn sjá`} um þetta.`])}
      const unbeaten=eligible.filter(p=>p.wins===p.played).sort((a,b)=>b.played-a.played)[0]
      const never=[...pairs.values()].filter(p=>!p.played).length
      if(unbeaten)facts.push(['Þetta par kann ekki að tapa',`${unbeaten.wins}/${unbeaten.played}`,`${unbeaten.ids.map(name).join(' + ')} hafa unnið öll ${unbeaten.played} sameiginleg sett. Lágmark í samanburði: ${options.minimumPairSets} sett.`])
      else facts.push(['Óskrifaðar ástarsögur',`${never} pör`,`${never} pör fastamanna sem hafa mætt hafa enn ekki spilað saman í liði.`])
      const choke=[...regular.players].sort((a,b)=>b.chokes-a.chokes)[0]
      if(choke?.chokes)facts.push(['Svo nálægt. Svo oft.',`${choke.chokes} choke`,`${name(choke.playerId)} hefur lokið ${choke.chokes} tapsettum með 3 stig. Unnin sett hjá sama leikmanni: ${choke.setWins}.`])
    }
    if(!facts.length)facts.push(['Sagan er rétt að byrja',`${sessions.length} kvöld`,'Ekki næg fastamannagögn fyrir fleiri samanburði enn.'])
    if(slides.length===1)slides.push({title:'Takk fyrir kvöldið',columns:[],rows:[]})
    slides.splice(slides.length-1,0,{title:'Sturlaðar staðreyndir',layout:'fun-facts',columns:['Staðreynd','Tala','Sagan'],rows:facts.slice(0,4),note:'Reiknað úr sama frysta gagnasafni og kynningin. Aðeins framlag sem fastamaður; pör telja sameiginleg sett. Þetta eru lýsingar á skráðum gögnum, ekki spár.'})
  }
  return {id:crypto.randomUUID(),schemaVersion:1,title:options.title.trim(),seasonId:season.id,kind:options.kind,eventDate:options.eventDate,startsOn,cutoff:options.cutoff,publishedAt:new Date().toISOString(),slides,source,...(options.sections.includes('podium')&&pendingTieGroups.length?{pendingTieGroups}:{})}
}

export async function publishPresentation(p:Presentation) {
  if(p.pendingTieGroups?.length)throw new Error('Veldu úrslitaröð jafnra verðlaunasæta og endurgerðu forskoðun áður en gefið er út.')
  if(!supabase)throw new Error('Tengja þarf Supabase og keyra migration 018 fyrir vefútgáfu. Forskoðun og HTML niðurhal virka án nets.')
  const {error}=await supabase.rpc('publish_presentation',{document:p})
  if(error)throw new Error('Útgáfa mistókst. Athugaðu nettengingu, stjórnandaaðgang og migration 018.')
  await db.presentations.put(p)
}
export async function fetchPublished(id:string):Promise<Presentation|null> {
  const local=await db.presentations.get(id)
  if(local)return local
  if(!supabase)return null
  const {data,error}=await supabase.rpc('get_published_presentation',{presentation_id:id})
  if(error)throw new Error('Ekki tókst að sækja kynninguna.')
  return data as Presentation|null
}
export async function refreshPresentations(){
  if(!supabase)return
  const {data,error}=await supabase.rpc('list_presentations')
  if(error)throw new Error('Ekki tókst að sækja útgefnar kynningar. Athugaðu tengingu og migration 018.')
  if(Array.isArray(data))await db.presentations.bulkPut(data as Presentation[])
}
export { downloadPresentation } from './presentationExport'
