// @vitest-environment jsdom
import { createElement, act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { db } from '../db/localDb'
import { addPlayer, createSession, createSet } from '../data/repository'
import { DEFAULT_RULES } from '../domain/rules'
import { playBuzzer, unlockAudio } from '../lib/sound'
import { LiveSessionScreen } from './LiveSessionScreen'
import { SessionSummaryScreen } from './SessionSummaryScreen'
import { TeamSetupScreen } from './TeamSetupScreen'

vi.mock('../lib/sound', () => ({ playBuzzer: vi.fn(async () => {}), playCountdownWhistle: vi.fn(async () => {}), unlockAudio: vi.fn(async () => {}) }))
vi.mock('../lib/wakelock', () => ({ requestWakeLock: vi.fn(async () => {}), releaseWakeLock: vi.fn(async () => {}) }))
let root: Root
let host: HTMLDivElement
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await db.open()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.includes(text))!
async function click(text: string) { await act(async () => { button(text).click() }) }
it.each([2, 3])('swaps colors without moving players or captains and saves the opening order for %i teams', async teamCount => {
  const players = []
  for (const name of ['Anna', 'Ari', 'Bára', 'Bjarni', 'Cecilia', 'Carl'].slice(0, teamCount * 2)) players.push(await addPlayer(name))
  const session = await createSession({ playedOn: '2026-09-07', playerIds: players.map(p => p.id), ...DEFAULT_RULES })
  await db.sessionPlayers.where('sessionId').equals(session.id).modify({roleAtSession:'REGULAR'})
  const onReady = vi.fn()
  await act(async () => root.render(createElement(TeamSetupScreen, { sessionId: session.id, onReady, onCancel: vi.fn() })))
  await waitFor(() => expect(button('SKIPTA Í LIÐ')).toBeDefined())
  await click('SKIPTA Í LIÐ')
  await waitFor(() => expect(button('Byrja Sett')).toBeDefined())
  const groups = () => [...host.querySelectorAll('.team-members')].map(element => element.textContent)
  const before = groups()
  const change = async (selector: string, value: string) => act(async () => {
    const select = host.querySelector<HTMLSelectElement>(selector)!
    select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await change('.team-color-choice select', '1')
  expect(groups()).toEqual(before)
  expect([...host.querySelectorAll('.team-column header strong')].map(el => el.textContent)).toEqual(['Grænt', 'Blátt', 'Mislit'].slice(0, teamCount))
  await change('.start-order select', String(teamCount - 1))
  await click('Byrja Sett')
  await waitFor(() => expect(onReady).toHaveBeenCalledOnce())
  const teams = (await db.setTeams.toArray()).sort((a, b) => a.sortOrder - b.sortOrder)
  const game = (await db.games.toArray())[0]
  expect(game.holderTeamId).toBe(teams[teamCount - 1].id)
  expect(game.challengerTeamId).toBe(teams[teamCount === 2 ? 0 : 1].id)
  expect(game.waitingTeamId).toBe(teamCount === 3 ? teams[0].id : null)
  expect(game.status).toBe('ready')
  for (const [index, team] of teams.entries()) {
    const captain = players.find(player => player.id === team.captainPlayerId)!
    expect(before[index]).toContain(`C${captain.name}`)
    for (const member of await db.setTeamMembers.where('teamId').equals(team.id).toArray()) expect(before[index]).toContain(players.find(p => p.id === member.playerId)!.name)
  }
  await expect(createSet(session.id, [], [0, 0])).rejects.toThrow('Upphafsröð')
})
it('offers weighted drawing to recorders using cached season ratings offline', async () => {
  const players = []
  for (const name of ['Anna','Ari','Bára','Bjarni']) players.push(await addPlayer(name))
  const session = await createSession({playedOn:'2026-09-07',playerIds:players.map(p=>p.id),...DEFAULT_RULES})
  await db.sessionPlayers.where('sessionId').equals(session.id).modify({roleAtSession:'REGULAR'})
  const season = (await db.seasons.toArray())[0]
  await db.ratingCache.put({id:season.id,season,ratings:Object.fromEntries(players.map((p,i)=>[p.id,80+i*15])),standings:players.map((p,i)=>({playerId:p.id,setWins:4-i,sessions:4,points:8-i})),pairs:[{playerA:players[0].id,playerB:players[1].id,sets:10}],fetchedAt:'2026-09-07T12:00:00Z'})
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await act(async () => root.render(createElement(TeamSetupScreen,{sessionId:session.id,recorder:true,onReady:vi.fn(),onCancel:vi.fn()})))
  await waitFor(() => expect(button('Full random')?.classList.contains('selected')).toBe(true))
  await click('Weighted random')
  await waitFor(() => expect(host.textContent).toContain('R 125'))
  expect(button('Weighted random')).toBeDefined()
  expect(host.textContent).toContain('Virkar án nets')
  expect(button('Staða í deild')?.disabled).toBe(false)
  expect(button('Sjaldnast saman')?.disabled).toBe(false)
  await click('Sjaldnast saman')
  await click('SKIPTA Í LIÐ')
  await waitFor(() => expect(button('Byrja Sett')).toBeDefined())
  expect([...host.querySelectorAll('.team-column')].every(column=>!(column.textContent?.includes('Anna') && column.textContent?.includes('Ari')))).toBe(true)
  await click('Til baka í hópinn')
  await click('Weighted random')
  await click('SKIPTA Í LIÐ')
  await waitFor(() => expect(button('Byrja Sett')).toBeDefined())
  expect(host.querySelectorAll('.assignment-player')).toHaveLength(4)
  expect(host.querySelectorAll('.assignment-player .captain-badge')).toHaveLength(2)
})
it('edits the selected group in place and can cancel without leaving setup', async () => {
  const players = []
  for (const name of ['Anna', 'Ari', 'Bára', 'Bjarni', 'Cecilia']) players.push(await addPlayer(name))
  const session = await createSession({ playedOn: '2026-09-07', playerIds: players.slice(0,4).map(p => p.id), ...DEFAULT_RULES })
  const onCancel = vi.fn()
  await act(async () => root.render(createElement(TeamSetupScreen, { sessionId: session.id, onReady: vi.fn(), onCancel })))
  await waitFor(() => expect(button('Breyta hópnum')).toBeDefined())
  await click('Breyta hópnum')
  await waitFor(() => expect(button('Cecilia')).toBeDefined())
  await click('Anna'); await click('Cecilia')
  await click('Hætta við breytingar')
  expect((await db.sessionPlayers.toArray()).map(p => p.playerId)).toContain(players[0].id)
  await click('Breyta hópnum')
  await waitFor(() => expect(button('Cecilia')).toBeDefined())
  await click('Anna'); await click('Cecilia'); await click('Áfram')
  await waitFor(() => expect(host.querySelector('.roster-list')?.textContent).toContain('Cecilia'))
  expect(host.querySelector('.roster-list')?.textContent).not.toContain('Anna')
  expect(await db.sessions.toArray()).toEqual([session])
  expect(onCancel).not.toHaveBeenCalled()
})
async function waitFor(check: () => void) {
  for (let attempt = 0; attempt < 40; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) })
    try { check(); return } catch (error) { if (attempt === 39) throw error }
  }
}

it.each([2, 3])('moves from the team draw to the first playable game offline with %i teams', async teamCount => {
  const players = []
  for (let i = 0; i < 15; i++) players.push(await addPlayer(`Leikmaður ${i + 1}`))
  const session = await createSession({ playedOn: '2026-09-07', playerIds: players.map(p => p.id), ...DEFAULT_RULES })
  await db.sessionPlayers.where('sessionId').equals(session.id).modify({ roleAtSession: 'REGULAR' })
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  function Flow() {
    const [ready, setReady] = useState(false)
    return ready
      ? createElement(LiveSessionScreen, { sessionId: session.id, onFinish: vi.fn(), onBack: vi.fn(), onReshuffle: vi.fn() })
      : createElement(TeamSetupScreen, { sessionId: session.id, recorder: true, onReady: () => setReady(true), onCancel: vi.fn() })
  }
  await act(async () => root.render(createElement(Flow)))
  await waitFor(() => expect(button('SKIPTA Í LIÐ')).toBeDefined())
  if (teamCount === 2) await click('2 lið')
  await click('SKIPTA Í LIÐ')
  await waitFor(() => expect(button('Byrja Sett')).toBeDefined())
  await click('Byrja Sett')
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  expect((await db.setTeams.toArray())).toHaveLength(teamCount)
  expect((await db.setTeamMembers.toArray())).toHaveLength(15)
  expect((await db.games.toArray())[0].status).toBe('ready')
  await click('STARTA LEIK')
  await waitFor(() => expect(button('PÁSA')).toBeDefined())
  expect((await db.games.toArray())[0].status).toBe('live')
})

async function mount(teamCount = 2) {
  const names = ['Anna', 'Ari', 'Bára', 'Bjarni', 'Cecilia', 'Carl'].slice(0, teamCount*2)
  const players: Awaited<ReturnType<typeof addPlayer>>[] = []
  for (const name of names) players.push(await addPlayer(name))
  const session = await createSession({playedOn:'2026-09-07',playerIds:players.map(p => p.id),...DEFAULT_RULES})
  await db.sessionPlayers.where('sessionId').equals(session.id).modify({roleAtSession:'REGULAR'})
  await db.sessionPlayers.update([session.id,players.at(-1)!.id],{roleAtSession:'SUBSTITUTE'})
  await createSet(session.id, Array.from({length:teamCount}, (_, i) => ({name:['Rautt','Blátt','Gult'][i],color:'#fff',playerIds:players.slice(i*2,i*2+2).map(p=>p.id)})))
  const onFinish = vi.fn()
  await act(async () => root.render(createElement(LiveSessionScreen,{sessionId:session.id,onFinish,onBack:vi.fn(),onReshuffle:vi.fn()})))
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  expect(host.querySelectorAll('.score-captain')).toHaveLength(teamCount)
  const teams=await db.setTeams.toArray()
  for(const team of teams) {
    expect(await db.setTeamMembers.get([team.id,team.captainPlayerId!])).toBeDefined()
    expect((await db.sessionPlayers.get([session.id,team.captainPlayerId!]))?.roleAtSession).toBe('REGULAR')
    expect(host.querySelector('.set-scoreboard')?.textContent).toContain(players.find(p=>p.id===team.captainPlayerId)?.name)
  }
  return {session,onFinish}
}

it('shows a setup save failure and allows the same teams to be retried', async () => {
  const players = []
  for (const name of ['Anna', 'Ari', 'Bára', 'Bjarni']) players.push(await addPlayer(name))
  const session = await createSession({ playedOn: '2026-09-07', playerIds: players.map(p => p.id), ...DEFAULT_RULES })
  const onReady = vi.fn()
  await act(async () => root.render(createElement(TeamSetupScreen, { sessionId: session.id, onReady, onCancel: vi.fn() })))
  await waitFor(() => expect(button('SKIPTA Í LIÐ')).toBeDefined())
  await click('SKIPTA Í LIÐ')
  await waitFor(() => expect(button('Byrja Sett')).toBeDefined())
  const add = vi.spyOn(db.sets, 'add').mockRejectedValueOnce(new Error('Ekki tókst að vista'))
  await click('Byrja Sett')
  await waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Ekki tókst að vista'))
  expect(onReady).not.toHaveBeenCalled()
  expect(await db.sets.count()).toBe(0)
  add.mockRestore()
  await click('Byrja Sett')
  await waitFor(() => expect(onReady).toHaveBeenCalledOnce())
  expect(await db.games.count()).toBe(1)
})

it('starts the clock even when the audio system never finishes unlocking', async () => {
  await mount()
  vi.mocked(unlockAudio).mockImplementationOnce(() => new Promise(() => {}))
  await click('STARTA LEIK')
  await waitFor(() => expect(button('PÁSA')).toBeDefined())
  expect((await db.games.toArray())[0].status).toBe('live')
})

it('opens history in a pause and keeps the same two-team matchup after a result correction', async () => {
  const {session}=await mount()
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(()=>expect(button('Anna')).toBeDefined())
  await click('Anna'); await click('Engin')
  await waitFor(()=>expect(button('STARTA LEIK')).toBeDefined())
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Leikir og leiðréttingar')
  await waitFor(()=>expect(host.querySelector('.game-history-overlay')).not.toBeNull())
  expect((await db.games.toArray()).some(g=>g.status==='live')).toBe(false)
  const later=(await db.games.toArray()).find(g=>g.status==='paused')!
  await act(async()=>{host.querySelector<HTMLButtonElement>('[aria-label="Breyta leik 1 í setti 1"]')!.click()})
  await waitFor(()=>expect(host.querySelector('.history-editor')).not.toBeNull())
  await act(async()=>{
    const select=[...host.querySelectorAll<HTMLSelectElement>('.history-editor select')].find(s=>s.parentElement?.textContent?.startsWith('Úrslit'))!
    select.value='timeout'; select.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await act(async()=>{
    const input=host.querySelector<HTMLInputElement>('.history-editor input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'Rangt mark')
    input.dispatchEvent(new Event('input',{bubbles:true}))
  })
  expect(host.querySelector('.history-preview')?.textContent).toContain('Jafntefli')
  expect((await db.games.toArray()).find(g=>g.gameNo===1)?.endReason).toBe('goal')
  await click('Vista breytingu')
  await waitFor(()=>expect(host.querySelector('.history-editor')).toBeNull())
  expect(await db.games.get(later.id)).toEqual(later)
  expect((await db.sessions.get(session.id))?.gameCorrections).toHaveLength(1)
  await click('Loka')
  expect(button('▶ HALDA ÁFRAM')).toBeDefined()
})

it('corrects the last winner through history and shows the repaired three-team lineup', async () => {
  await mount(3)
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(()=>expect(button('Anna')).toBeDefined())
  await click('Anna'); await click('Engin')
  await waitFor(()=>expect(button('STARTA LEIK')).toBeDefined())
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Leikir og leiðréttingar')
  await waitFor(()=>expect(host.querySelector('.game-history-overlay')).not.toBeNull())
  const paused=(await db.games.toArray()).find(g=>g.status==='paused')!
  const teams=await db.setTeams.where('setId').equals(paused.setId).sortBy('sortOrder')
  const scorer=(await db.players.toArray()).find(p=>p.name==='Bára')!
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Breyta leik 1 í setti 1"]')!.click())
  await waitFor(()=>expect(host.querySelector('.history-editor')).not.toBeNull())
  const select = async(label:string,value:string)=>act(async()=>{
    const node=[...host.querySelectorAll<HTMLSelectElement>('.history-editor select')].find(s=>s.parentElement?.textContent?.startsWith(label))!
    node.value=value; node.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await select('Sigurlið',teams[1].id)
  await select('Markaskorari',scorer.id)
  await click('Vista breytingu')
  await waitFor(()=>expect(host.querySelector('.history-editor')).toBeNull())
  await click('Loka')
  await waitFor(()=>expect(button('▶ HALDA ÁFRAM')).toBeDefined())
  expect(await db.games.get(paused.id)).toMatchObject({holderTeamId:teams[1].id,challengerTeamId:teams[2].id,waitingTeamId:teams[0].id,incumbentTeamId:teams[1].id,status:'paused',remainingSeconds:paused.remainingSeconds})
  expect(host.querySelector('.match-stage')?.textContent).toContain('Blátt')
  expect(host.querySelector('.match-stage')?.textContent).toContain('Gult')
})

it('pauses before scorer selection, saves assist, shows READY, then finishes into a complete summary', async () => {
  const {session,onFinish} = await mount()
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(() => expect(host.querySelector('[role="dialog"]')).not.toBeNull())
  expect((await db.games.toArray()).find(g => g.status === 'paused')).toBeDefined()
  await click('Anna')
  await click('Ari')
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  expect(host.querySelector('[role="timer"]')?.textContent).toBe('03:00')
  vi.spyOn(window,'confirm').mockReturnValue(true)
  await click('Klára kvöldið')
  await waitFor(() => expect(onFinish).toHaveBeenCalledOnce())
  await act(async () => root.render(createElement(SessionSummaryScreen,{sessionId:session.id,onBack:vi.fn()})))
  await waitFor(() => expect(host.querySelectorAll('.summary-table tbody tr')).toHaveLength(4))
  const headings = [...host.querySelectorAll('.summary-table thead th')].map(t=>t.textContent)
  expect(headings).toEqual(['Leikmaður','Lið','Staða','Leikir','Sigrar','Jafntefli','Sett','Mörk','Stoðs.','G+A','Sjálfsm.'])
  expect(host.textContent).toContain('KVÖLDINU LOKIÐ')
  expect(host.textContent).toContain('1 leikir')
  expect(host.textContent).toContain('Varamaður')
})

it('cancelling finish preserves the live session with a paused timer', async () => {
  const {session,onFinish} = await mount()
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  vi.spyOn(window,'confirm').mockReturnValue(false)
  await click('Klára kvöldið')
  expect((await db.sessions.get(session.id))?.status).toBe('live')
  expect((await db.games.toArray())[0].status).toBe('paused')
  expect(onFinish).not.toHaveBeenCalled()
})

it('skips assist selection when disabled and preserves coverage after enabling it again', async () => {
  const {session}=await mount()
  await click('Stoðsendingaskráning: Kveikt')
  await waitFor(()=>expect(button('Stoðsendingaskráning: Slökkt')).toBeDefined())
  expect((await db.sessions.get(session.id))?.assistsEnabled).toBe(false)
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(()=>expect(button('Anna')).toBeDefined())
  await click('Anna')
  await waitFor(()=>expect(button('STARTA LEIK')).toBeDefined())
  expect((await db.goals.toArray())[0]).toMatchObject({assistPlayerId:null,assistsRecorded:false})
  expect(host.textContent).toContain('Tölurnar sýna aðeins skráðar stoðsendingar')
  await click('Stoðsendingaskráning: Slökkt')
  await waitFor(()=>expect(button('Stoðsendingaskráning: Kveikt')).toBeDefined())
  await click('STARTA LEIK')
  await waitFor(()=>expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(()=>expect(button('Anna')).toBeDefined())
  await click('Anna'); await click('Ari')
  await waitFor(()=>expect(button('STARTA LEIK')).toBeDefined())
  const goals=await db.goals.toArray()
  expect(goals.filter(g=>g.assistsRecorded===false)).toHaveLength(1)
  expect(goals.find(g=>g.assistsRecorded===true)?.assistPlayerId).toBeTruthy()
})

it('records an own goal and distinguishes the scorer from the benefiting team in the overview', async () => {
  await mount()
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt')
  await waitFor(() => expect(button('Skrá sjálfsmark')).toBeDefined())
  expect(button('Skrá sjálfsmark').classList.contains('own-goal-toggle')).toBe(true)
  await click('Skrá sjálfsmark')
  expect(host.querySelector('.own-goal-toggle')?.getAttribute('aria-pressed')).toBe('true')
  await click('Bára')
  await click('Vista sjálfsmark')
  await waitFor(() => expect(host.querySelector('.own-goal-badge')?.textContent).toBe('1 sjálfsmark'))
  const cards = [...host.querySelectorAll('.summary-team')]
  const red = cards.find(c => c.querySelector('h3')?.textContent?.includes('Rautt'))!
  const blue = cards.find(c => c.querySelector('h3')?.textContent?.includes('Blátt'))!
  expect(red.querySelector('.own-goal-note')?.textContent).toContain('1 sjálfsmark andstæðinga')
  expect(blue.querySelector('.own-goal-badge')?.parentElement?.textContent).toContain('Bára')
  expect(blue.querySelector('.own-goal-badge')?.closest('li')?.querySelector('strong')?.textContent).toContain('0')
  expect((await db.goals.toArray())[0]).toMatchObject({eventType:'OWN_GOAL',assistPlayerId:null})
})

it('requires two-step deletion, preserves a cancelled live night, and keeps the roster', async () => {
  const { session } = await mount()
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Eyða kvöldi')
  await waitFor(() => expect(host.querySelector('.delete-night-dialog')).not.toBeNull())
  expect((await db.games.toArray())[0].status).toBe('paused')
  expect(button('Staðfesta eyðingu').disabled).toBe(true)
  await click('Hætta við')
  expect(await db.sessions.get(session.id)).toBeDefined()
  expect(await db.games.count()).toBe(1)
  await click('Eyða kvöldi')
  await waitFor(() => expect(host.querySelector('.delete-night-dialog input')).not.toBeNull())
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('.delete-night-dialog input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'EYÐA')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Staðfesta eyðingu')
  await waitFor(() => expect(host.querySelector('.delete-night-dialog')).toBeNull())
  expect(await db.sessions.get(session.id)).toBeUndefined()
  expect(await db.games.count()).toBe(0)
  expect(await db.players.count()).toBe(4)
})

it('buzzes on first timeout, asks for outgoing team, then prepares READY without a win', async () => {
  await mount(3)
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  const game = (await db.games.toArray())[0]
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(Date.parse(game.timerStartedAt!) + 180_000)
  await waitFor(() => expect(host.textContent).toContain('hver urðu úrslitin?'))
  expect(playBuzzer).toHaveBeenCalledOnce()
  expect((await db.games.get(game.id))?.status).toBe('paused')
  expect(await db.games.count()).toBe(1)
  await click('Jafntefli · ekkert mark')
  await waitFor(() => expect(host.textContent).toContain('Hvort liðið fer út?'))
  await act(async () => { host.querySelector<HTMLButtonElement>('.timeout-team-choices button')!.click() })
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  expect(host.querySelector('[role="timer"]')?.textContent).toBe('03:00')
  expect((await db.games.get(game.id))?.winningTeamId).toBeNull()
  const next = (await db.games.toArray()).find(g=>g.status==='ready')!
  expect(next.waitingTeamId).toBe(game.holderTeamId)
  expect([...host.querySelectorAll('.summary-numbers div')].filter(d => d.querySelector('dt')?.textContent === 'Jafntefli').map(d => d.querySelector('dd')?.textContent)).toEqual(['1','1','0'])
})

it('edits the clock in two steps and leaves play paused until explicit resume', async () => {
  await mount()
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Stilla klukku')
  await waitFor(() => expect(host.querySelector('.live-edit-fields input')).not.toBeNull())
  const before = (await db.games.toArray())[0]
  expect(before.status).toBe('paused')
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('.live-edit-fields input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '75')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect((await db.games.get(before.id))?.remainingSeconds).toBe(before.remainingSeconds)
  await click('Staðfesta tíma · 01:15')
  await waitFor(() => expect(host.querySelector('[role="timer"]')?.textContent).toBe('01:15'))
  expect((await db.games.get(before.id))?.status).toBe('paused')
  await click('▶ HALDA ÁFRAM')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
})

it('corrects the last result with one save, then selects the actual next matchup inside history', async () => {
  await mount(3)
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt'); await waitFor(() => expect(button('Anna')).toBeDefined())
  await click('Anna'); await click('Engin')
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  await click('Leikir og leiðréttingar')
  await waitFor(() => expect(host.querySelector('.game-history-overlay')).not.toBeNull())
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Breyta leik 1 í setti 1"]')!.click())
  await waitFor(() => expect(host.querySelector('.history-editor')).not.toBeNull())
  await act(async () => {
    const select = [...host.querySelectorAll<HTMLSelectElement>('.history-editor select')].find(s => s.parentElement?.textContent?.startsWith('Úrslit'))!
    select.value = 'timeout'; select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await click('Vista breytingu')
  await waitFor(() => expect(host.querySelector('.history-editor')).toBeNull())
  const corrected = (await db.games.toArray()).find(g => g.status === 'completed')!
  expect(corrected.endReason).toBe('timeout')
  await act(async () => host.querySelector<HTMLButtonElement>('.game-history-overlay .live-game-editor > button')!.click())
  await waitFor(() => expect(host.querySelector('.game-history-overlay .live-edit-fields')).not.toBeNull())
  const teams = (await db.setTeams.toArray()).sort((a, b) => a.sortOrder - b.sortOrder)
  for (const [index, team] of [[0, teams[1]], [1, teams[2]], [2, teams[2]]] as const) {
    await act(async () => {
      const select = host.querySelectorAll<HTMLSelectElement>('.game-history-overlay .live-edit-fields select')[index]
      select.value = team.id; select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  await click('Vista lið á vellinum')
  await waitFor(() => expect(host.querySelector('.game-history-overlay .live-edit-fields')).toBeNull())
  await click('Loka')
  await waitFor(() => expect(host.querySelector('.waiting-team')?.textContent).toContain('Rautt'))
  expect([...host.querySelectorAll('.goal-team-button strong')].map(e => e.textContent)).toEqual([teams[1].name, teams[2].name])
  expect(await db.games.get(corrected.id)).toEqual(corrected)
})

it.each([2, 3])('waits for a final-whistle decision and can save a missed goal with %i teams', async teamCount => {
  await mount(teamCount)
  // A first goal also establishes a known incumbent in three-team mode.
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  await click('Rautt'); await waitFor(() => expect(button('Anna')).toBeDefined())
  await click('Anna'); await click('Engin')
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  await click('STARTA LEIK')
  await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
  const game = (await db.games.toArray()).find(g => g.status === 'live')!
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse(game.timerStartedAt!) + 180_000)
  await waitFor(() => expect(host.textContent).toContain('hver urðu úrslitin?'))
  expect((await db.games.get(game.id))?.status).toBe('paused')
  expect(await db.games.count()).toBe(2)
  await click('Rautt · skrá mark')
  await click('Anna'); await click('Engin')
  await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  expect((await db.games.get(game.id))?.endReason).toBe('goal')
  expect(await db.goals.count()).toBe(2)
  expect(host.querySelector('[role="timer"]')?.textContent).toBe('03:00')
})

it('fourth goal resets the scoreboard and Undo restores the winning set transaction', async () => {
  await mount()
  for(let n=0;n<4;n++) {
    await click('STARTA LEIK')
    await waitFor(() => expect(button('Ⅱ PÁSA')).toBeDefined())
    await click('Rautt')
    await waitFor(() => expect(button('Anna')).toBeDefined())
    await click('Anna'); await click('Engin')
    await waitFor(() => expect(button('STARTA LEIK')).toBeDefined())
  }
  expect(host.textContent).toContain('vann sett 1')
  const completedSet = host.querySelector('[aria-label="Sett 1"]')!
  expect([...completedSet.querySelectorAll('tbody td')].map(t => t.textContent)).toEqual(['4', '4 / 4', '0', '0 / 4'])
  const nextSet = host.querySelector('[aria-label="Sett 2"]')!
  expect(nextSet.textContent).toContain('Nýtt sett · tilbúið')
  expect([...nextSet.querySelectorAll('tbody td')].map(t => t.textContent)).toEqual(['0', '0 / 4', '0', '0 / 4'])
  expect([...host.querySelectorAll('.night-team-roster li')].find(r => r.textContent?.includes('Anna'))?.textContent).toContain('4')
  expect(host.textContent).not.toContain('Unnin sett')
  const anna = [...host.querySelectorAll('.summary-table tbody tr')].find(r => r.textContent?.includes('Anna'))!
  expect(anna.querySelector('td')?.textContent).toBe('1')
  expect([...host.querySelectorAll('.score-team strong')].map(t=>t.textContent)).toEqual(['0','0'])
  expect(host.querySelector('[aria-label="Rautt: 1 unnin sett í kvöld"]')?.textContent).toBe('★')
  expect(host.querySelector('[aria-label="Blátt: 0 unnin sett í kvöld"]')?.textContent).toBe('')
  await click('Afturkalla síðasta leik')
  await waitFor(() => expect(button('HALDA ÁFRAM')).toBeDefined())
  expect([...host.querySelectorAll('.score-team strong')].map(t=>t.textContent)).toEqual(['3','0'])
  expect(host.querySelectorAll('.set-win-stars span')).toHaveLength(0)
  expect(await db.sets.count()).toBe(1)
  expect(host.querySelector('[aria-label="Sett 2"]')).toBeNull()
  expect([...host.querySelectorAll('[aria-label="Sett 1"] tbody td')].map(t => t.textContent)).toEqual(['3', '3 / 4', '0', '0 / 4'])
})
