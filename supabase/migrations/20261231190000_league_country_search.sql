begin;

-- Rank the entire saved catalog before slicing it. A cursor never reorders
-- same-name leagues locally and punctuation is treated as literal search text.
create function public.search_football_leagues(p_query text, p_offset integer, p_limit integer)
returns table(id bigint, name text, short_code text, image_url text, type text, country_name text)
language sql stable security invoker set search_path = '' as $$
  with search as (
    select lower(regexp_replace(btrim(p_query), '[[:space:]]+', ' ', 'g')) as term
  ), catalog as (
    select l.*, lower(l.name) as title, lower(coalesce(l.country_name, '')) as country
    from public.football_leagues l where l.api_football_id is not null
  )
  select l.id, l.name::text, l.short_code::text, l.image_url::text, l.type::text, l.country_name
  from catalog l cross join search s
  where length(s.term) between 2 and 80 and (
    strpos(l.title || ' ' || l.country, s.term) > 0
    or strpos(l.country || ' ' || l.title, s.term) > 0
    or lower(l.short_code) = s.term
  )
  order by case
    when s.term in (l.title, l.title || ' ' || l.country, l.country || ' ' || l.title) then 0
    when lower(l.short_code) = s.term then 1
    when starts_with(l.title, s.term) then 2
    else 3 end,
    l.title, l.country, l.id
  limit least(greatest(p_limit,1),51) offset least(greatest(p_offset,0),1000000);
$$;
revoke all on function public.search_football_leagues(text,integer,integer) from public,anon,authenticated;
grant execute on function public.search_football_leagues(text,integer,integer) to service_role;

commit;
