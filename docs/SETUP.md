# Production setup

### Offline draw data (020)

Apply `supabase/migrations/020_recorder_draw_data.sql` after 019 before deploying the updated app. It grants authenticated admins and shared recorders access to season-level standings inputs and pair counts, without exposing individual nights or game events. These aggregates and player identifiers are visible to a recorder who inspects device data. Sign in or use the connection button to refresh the device; the cached data supports draws offline. If the migration is missing, the old cache is preserved and sync reports the missing migration. Do not rerun empty-project setup on an existing database.

### Team captains (017)

Apply `supabase/migrations/017_team_captains.sql` after 016 before deployment.
New sets save a random captain per team; older sets are not retroactively assigned.

### Optional assists (016)

Apply `supabase/migrations/016_optional_assists.sql` after 015 before deployment.
It adds a per-night recording toggle and per-goal coverage marker. Missing/null
legacy fields retain the enabled behavior; existing assists are unchanged.

### Game history corrections (015)

Apply `supabase/migrations/015_game_corrections.sql` after 014 before deploying
the game-history editor. It adds a nullable correction-history column to sessions;
existing facts are unchanged. Do not run empty-project setup on an existing DB.
Try a disposable night offline: correct an earlier game, add/remove a game,
reverse the latest correction and reconnect. Verify the history after sync.

## 1. Local

Local keyrsla notar sama Supabase-aðgang og production. Setja má tengigildi í `.env.local` úr `.env.example`; aldrei vista lykla í Git. Áður innskráð tæki geta áfram unnið offline með vistuðum aðgangi og gögnum.

Keyrðu `npm run typecheck`, `npm test` og `npm run build` fyrir útgáfu. Sjá `docs/V1_AUDIT.md` fyrir ólokin síma/cloud acceptance atriði og ósamræmi í eldri uppsetningarleiðbeiningum.

1. Opna repository í VS Code.
2. Keyra `npm install`.
3. Keyra `npm run dev`.
4. Prófa local áður en cloud er tengt.

## 2. Supabase

### Nýr, tómur grunnur

1. Stofna/opna project. `.env.local` þarf Project URL og publishable key; gildin fara aldrei í Git.
2. Opna **SQL Editor → New query**. Afrita **alla** `supabase/setup-empty-project.sql` og velja **Run**. Skráin keyrir migrations 001–020 í einni transaction og stöðvar ef app-töflur eru þegar til. Hún er framleidd með `npm run supabase:setup`; ekki keyra bæði hana og einstöku migrations.
3. Undir **Authentication → Users → Add user → Create new user** stofna þinn notanda með netfangi og lykilorði og staðfesta netfangið með **Auto Confirm User** ef sá valkostur birtist. Appið notar netfang/lykilorð; það hefur ekki enn sérstakt skjáflæði til að velja lykilorð úr boðstengli.
4. Afrita `User UID` notandans úr Authentication → Users. Opna nýja SQL Editor fyrirspurn og keyra:

```sql
insert into public.app_admins(user_id)
values ('SETTU-USER-UID-HÉR')
on conflict (user_id) do nothing;
```

Þetta er viljandi allow-list: það er ekki nóg að vera bara Supabase Auth notandi til að lesa/skrifa boltann.
5. Hafa **Allow new users to sign up** óvirkt í Authentication stillingum. Ekki opna nýskráningu til að leysa aðgangsvillu; staðfesta frekar UID í `app_admins`.
6. Finna Project URL og **Publishable key** í Connect / Settings > API Keys.
7. Búa til `.env.local` í root:

```env
VITE_SUPABASE_URL=https://PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

8. Endurræsa `npm run dev`.
9. Fara í **Sync**, skrá inn og velja `Sync núna`. Breytingar sem eru í bið sendast líka sjálfkrafa við innskráningu, endurtengingu og á 30 sekúndna fresti. Sækja gögn úr skýinu er handvirk aðgerð.

Ath: publishable key má vera í frontend. Aldrei setja `service_role` key í þetta app.

### Grunnur með app-töflum

Keyra aðeins migrations sem hafa ekki verið keyrðar, í númeraröð. Ekki nota `database/schema.sql`, sem tilheyrir eldra, óvirku appi. Migration 007 bætir við `app_admins`, herðir RLS, lokar eldri tölfræðiviews fyrir frontend og býr til `apply_sync_batch`, `get_sync_state`, `sync_operations` og `session_snapshots`. Stjórnandi þarf alltaf færslu í `app_admins`, líka þegar hann var áður innskráður.

### Submission review

See [Innsending og yfirferd](SUBMISSION_REVIEW.md) for the current shared-password
setup. Migration 011 replaces the old pre-opened recording window. Apply only
unapplied migrations in order; never rerun empty-project setup on an existing DB.

## 3. Fyrsta önnin

### Eyða prófkvöldi

Keyra `supabase/migrations/010_delete_session.sql` í SQL Editor eftir 009.
Ekki endurkeyra heildaruppsetningu á grunni sem er þegar til.
Sem stjórnandi: **Annir og kvöld → önn → Eyða kvöldi**. Staðfestingin sýnir
dagsetningu og önn; slá þarf inn **EYÐA** og velja **Staðfesta eyðingu**.
Ljúka þarf live-kvöldi fyrst. Öllum skráningum völdu kvölds er eytt, þar með
talið breytingasögu, en leikmenn, annir og önnur kvöld haldast.
Eyðing fer í sendingarbið offline. Samstilla á upprunatæki áður en farið er
í annað tæki og sækja síðan gögn þar. Ekki endurheimta gamalt backup eftir
eyðingu nema ætlunin sé að endurheimta kvöldið líka. Enginn Undo er á eyðingu.

### Leiðrétting á leikmannastöðu í skráðu kvöldi

Ef migrations 001–008 eru komnar inn: keyra aðeins
`supabase/migrations/009_session_role_corrections.sql` í SQL Editor áður en
leiðréttingar eru samstilltar. Uppsetning fyrir tóman grunn inniheldur nú 009 líka.

Sem stjórnandi: **Annir og kvöld → opna önn → kvöld → Leiðrétta leikmannastöður**.
Velja leikmann, rétta stöðu og ástæðu, svo **Staðfesta leiðréttingu**.
Breytingasaga sýnir fyrri/nýja stöðu, tíma og ástæðu. Leiðrétting gildir aðeins
fyrir þetta kvöld og færir framlag þess milli fastamanna-/varamannatölfræði.
Til að afturkalla leiðréttingu er önnur leiðrétting gerð; fyrri saga helst.
Leikgögn, önnur kvöld og almenn staða haldast. Live-kvöldi þarf að ljúka fyrst.
Engin leiðrétting er sjálfkrafa framkvæmd á fyrirliggjandi gögnum.

Í virka appinu: **Annir og kvöld** til að stofna/breyta önn og **Nýr leikdagur → Önn** til að velja hana. Sjálfgefið er janúar–apríl og september–desember; maí–ágúst er sumarfrí. Sérsniðnar dagsetningar eru leyfðar. Fyrri kvöld halda vistuðu season ID og role snapshoti.

Opna önn í **Annir og kvöld** til að sjá skráð kvöld hennar. **Breyta dagsetningu / önn** leiðréttir kvöld án endurskráningar gagna. Velja dagsetningu innan valinnar annar og staðfesta. Ef kvöldið færist milli anna flyst framlag þess í annartölfræði en skráð fastamanns-/varamannshlutverk haldast. Ljúka þarf live-kvöldi áður en það er leiðrétt.

Undir **Leikmenn** sjást fullar stöðumerkingar, fjöldi fastamanna/varamanna og gildisdagur. Hnappurinn **Nota upphaf annar** hjálpar við fyrstu uppsetningu; **Gera að fastamanni/varamanni** staðfestir breytinguna frá völdum degi. Virkur/óvirkur er óháð hlutverki og stjórnar mætingarlistanum. Nýir leikmenn eru sjálfgefið varamenn.

1. Stjórnun -> stofna önn, t.d. `2026 Haust`.
2. Bæta leikmönnum inn (má líma eitt nafn í línu).
3. Velja `Staða gildir frá` = upphaf annar.
4. Merkja 15 fastamenn með `F`. Aðrir eru `V`.
5. Ef staða breytist á miðri önn: setja effective date og velja nýja stöðu. Fyrri boltakvöld halda sínu snapshoti.

## 4. Git

```bash
git add .
git commit -m "Mánudagsboltinn production V1"
git push
```

`.env.local` er í `.gitignore` og á ekki að fara á GitHub.

## 5. Cloudflare Workers

Repository inniheldur `wrangler.jsonc` með `dist` sem static assets og SPA fallback.

### Sjálfvirkt Git deploy

Í Cloudflare:

1. Workers & Pages -> Create application.
2. Import a repository.
3. Tengja GitHub og velja repo.
4. Production branch: `main`.
5. Build command: `npm run build`.
6. Deploy command: `npx wrangler deploy`.
7. Bæta `VITE_SUPABASE_URL` og `VITE_SUPABASE_PUBLISHABLE_KEY` við **Build variables** (þetta eru Vite build-time variables).
8. Save and Deploy.

### Fyrsta handvirka deploy (valkostur)

```bash
npx wrangler login
npm run deploy
```

## 6. Domain

Þegar Worker er kominn upp:

1. Workers & Pages -> Worker -> Settings / Domains & Routes.
2. Add Custom Domain.
3. Nota t.d. `app.thittlen.is` eða root lénið.
4. Ef DNS er hjá Cloudflare sér Cloudflare um record og TLS/SSL.

## 7. Símapróf áður en farið er live

- Opna production URL í síma.
- Setja á Home Screen / install PWA.
- Stjórnun -> Prófa lokahljóð og stilla volume tækisins.
- Slökkva á Wi-Fi/4G og staðfesta að appið opnist og live recorder virki.
- Prófa Start, Pause, Resume, mark, assist, timeout, rotation, 4 sigrar -> sett og Undo.
- Kveikja á neti og staðfesta að sync fari í `Synced`.

## 8. Backup

Supabase Free er nóg fyrir umfangið, en backup policy þarf að vera meðvituð. Áður en kerfið verður eina sögulega heimildin skal annaðhvort:

- taka regluleg Postgres dumps, eða
- færa project á plan með viðeigandi managed backups.

Offline gögn í einum síma eru ekki backup-strategía.

### Draft roster editing (012)

Existing projects on 011: run `supabase/migrations/012_draft_roster.sql` before deploying the roster editor. It enables admin attendance removals before the first set through atomic sync. Shared recorder edits remain local until submission. Do not rerun the empty-project setup.

### Shared weighted drawing (013)

Run `supabase/migrations/013_recorder_ratings.sql` after 012, before deploying. Shared users fetch derived season rating inputs on sign-in or with the connection button. Cached ratings work offline; no raw history is exposed. Existing projects must not run the empty-project setup.

### Attendance role groups (014)

Run `supabase/migrations/014_recorder_roster_roles.sql` after 013. Shared users then use the connection button (or sign in again) to download date-bound roles along with ratings. Existing caches remain usable but show unknown roles until refreshed.

### Miðannamöt og lokahóf (018)

Apply only `supabase/migrations/018_presentations.sql` after 017 on an existing database before publishing. It adds immutable publications, admin publishing/archive RPCs and a public slides-only RPC. See [Presentations](PRESENTATIONS.md). Preview and standalone HTML work offline.

### Niðurstöður pallborðs (019)

Apply only supabase/migrations/019_discussion_entries.sql after 018 on existing projects. It adds append-only admin discussion outcomes, separate from public slide decks. Local saves work offline; cloud retry requires this migration. Do not rerun the empty-project setup.
