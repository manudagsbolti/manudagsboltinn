import { expect, it } from 'vitest'
import { deckArt, renderSlide, slideDesign } from './presentationDesign'
import { standalonePresentationHtml } from './presentationExport'
import type { Presentation } from './presentations'

it('gives award, pair and title slides distinct art and layouts while escaping player data', () => {
  const slide = { title: 'Kafnarinn', columns: ['Leikmaður','Choke'], rows: [['<img src=x onerror=alert(1)>','9']] }
  const html = renderSlide(slide, 3)
  expect(slideDesign(slide, 3).art).toBe(deckArt.choke)
  expect(html).toContain('deck-ranking')
  expect(html).toContain('&lt;img')
  expect(html).not.toContain('<img src=x')
  expect(slideDesign({...slide,title:'Besta pörunin'},2).art).toBe(deckArt.duo)
  expect(slideDesign(slide,0).layout).toBe('cover')
  expect(slideDesign({...slide,title:'1. sæti'},5).layout).toBe('podium')
})

it('exports the same design with embedded art and links to the original app', () => {
  const p:Presentation = {id:'test',schemaVersion:1,title:'Miðannamat',kind:'midterm',seasonId:'s',eventDate:'2026-10-29',cutoff:'2026-10-28',publishedAt:'',slides:[{title:'Miðannamat',columns:[],rows:[]}]}
  const html = standalonePresentationHtml(p,new Map([[deckArt.champions,'data:image/png;base64,AAAA']]),'https://example.com/')
  expect(html).toContain('data:image/png;base64,AAAA')
  expect(html).not.toContain(deckArt.champions)
  expect(html).toContain('href="https://example.com/#/home"')
  expect(html).toContain('href="https://example.com/#/stats"')
  expect(html).toContain('deck-cover')
  expect(html).not.toContain('access_token')
})

it('keeps names out of suspense slides and makes the gold reveal a distinct finale',()=>{
  const intro=renderSlide({title:'1. sæti',columns:[],rows:[],story:{kind:'podium',phase:'intro',rank:1,caption:'Hver á toppinn?'}},5)
  expect(intro).toContain('deck-mystery')
  expect(intro).not.toContain('deck-story-names')
  const reveal=renderSlide({title:'1. sæti',columns:['Leikmaður'],rows:[['Winner A'],['Winner B']],story:{kind:'podium',phase:'reveal',rank:1,caption:'Toppnum er deilt.',value:'50%',finale:true}},7)
  expect(reveal).toContain('deck-is-finale')
  expect(reveal).toContain('deck-story-gold')
  expect(reveal).toContain('Winner A')
  expect(reveal).toContain('Winner B')
})

it('uses distinct artwork for medals, sweep levels and the nix reveal',()=>{
  const story = {kind:'podium' as const,phase:'reveal' as const,caption:''}
  expect([3,2,1].map(rank=>slideDesign({title:`${rank}. sæti`,columns:[],rows:[],story:{...story,rank}},1).art)).toEqual([deckArt.bronze,deckArt.silver,deckArt.king])
  expect(slideDesign({title:'Sópararnir · einn sópur',columns:[],rows:[]},1).art).toBe(deckArt.sweepOne)
  expect(slideDesign({title:'Sópararnir · tveir eða fleiri sópar',columns:[],rows:[]},1).art).toBe(deckArt.sweepTwo)
  expect(slideDesign({title:'Nixarinn',columns:[],rows:[],story:{kind:'nix',phase:'reveal',caption:''}},1).art).toBe(deckArt.nixStages[0])
  for(const kind of ['nix','choke','attendance'] as const) {
    const paths=[1,2,3].map(intensity=>slideDesign({title:kind,columns:[],rows:[],story:{kind,phase:'reveal',intensity,caption:''}},1).art)
    expect(new Set(paths).size).toBe(3)
  }
  const highlighted=renderSlide({title:'Besta pörunin · hápunktur',layout:'compact-table',columns:['Par'],rows:[['A + B'],['C + D']],highlightRows:[1]},1)
  expect(highlighted).toContain('<tr class="deck-highlight"><td>C + D</td></tr>')
})
