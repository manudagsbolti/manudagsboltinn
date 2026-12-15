-- Minimal derived data for offline draws. Does not expose nights or match facts.
create or replace function public.get_submission_draw_data() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() and not public.is_app_recorder() then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'season_id', se.id,
    'standings', coalesce((
      select jsonb_agg(jsonb_build_object('player_id', p.player_id, 'set_wins', p.set_wins, 'sessions', p.sessions, 'points', p.points))
      from (
        select sp.player_id, count(*) sessions,
          sum(case when b.session_id is not null then
            (select count(*) from jsonb_array_elements(b.rounds) r where coalesce((r->'team_goals'->>('_'||lower(bt.team->>'code')))::int,0)>=4 and not exists
              (select 1 from jsonb_array_elements(b.teams) other where other->>'code'<>bt.team->>'code' and coalesce((r->'team_goals'->>('_'||lower(other->>'code')))::int,0)>=coalesce((r->'team_goals'->>('_'||lower(bt.team->>'code')))::int,0)))
            else (select count(*) from public.set_team_members m join public.sets st on st.id=m.set_id where st.session_id=s.id and m.player_id=sp.player_id and st.winning_team_id=m.team_id) end) set_wins,
          sum(case when b.session_id is not null then
            coalesce((select sum(coalesce((r->'team_goals'->>('_'||lower(bt.team->>'code')))::int,0)) from jsonb_array_elements(b.rounds) r),0)
            else coalesce((select sum(floor((select count(*) from public.games g where g.set_id=st.id and g.status='completed' and g.winning_team_id=m.team_id)::numeric/s.wins_per_point)) from public.set_team_members m join public.sets st on st.id=m.set_id where st.session_id=s.id and m.player_id=sp.player_id),0) end) points
        from public.sessions s join public.session_players sp on sp.session_id=s.id and sp.role_at_session='REGULAR'
        left join public.session_backfills b on b.session_id=s.id
        left join lateral (select team from jsonb_array_elements(b.teams) team where (team->'player_ids') ? sp.player_id::text limit 1) bt on true
        where s.season_id=se.id and s.status='completed'
        group by sp.player_id
      ) p
    ),'[]'::jsonb),
    'pairs', coalesce((
      select jsonb_agg(jsonb_build_object('player_a', q.player_a, 'player_b', q.player_b, 'sets', q.sets)) from (
        select x.player_a, x.player_b, sum(x.sets) sets from (
          select a.player_id player_a, b.player_id player_b, 1::bigint sets
          from public.sessions s join public.sets st on st.session_id=s.id
          join public.set_team_members a on a.set_id=st.id
          join public.set_team_members b on b.team_id=a.team_id and a.player_id<b.player_id
          where s.season_id=se.id and s.status='completed' and
            (st.status='completed' or exists(select 1 from public.games g where g.set_id=st.id and g.started_at is not null))
          union all
          select a.value::uuid, b.value::uuid, jsonb_array_length(bf.rounds)::bigint
          from public.sessions s join public.session_backfills bf on bf.session_id=s.id
          cross join lateral jsonb_array_elements(bf.teams) t(team)
          cross join lateral jsonb_array_elements_text(t.team->'player_ids') a(value)
          cross join lateral jsonb_array_elements_text(t.team->'player_ids') b(value)
          where s.season_id=se.id and s.status='completed' and a.value::uuid<b.value::uuid
        ) x group by x.player_a,x.player_b
      ) q
    ),'[]'::jsonb)
  )),'[]'::jsonb) from public.seasons se);
end $$;
revoke all on function public.get_submission_draw_data() from public, anon;
grant execute on function public.get_submission_draw_data() to authenticated;
