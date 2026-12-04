-- First names: what other people see of a member's name.
-- Additive: two columns, then a backfill that touches only rows without a
-- first name, so a re-run never changes one that is set. Row level security
-- and grants are unchanged; the runtime role's table privileges on users
-- cover the new columns. Adding a nullable column and one with a constant
-- default needs no table rewrite. If the lock is not granted within five
-- seconds the whole migration rolls back; run it again.
begin;

set local lock_timeout = '5s';

alter table public.users add column if not exists first_name text;
alter table public.users add column if not exists first_name_check boolean not null default false;

-- 1. Members who signed in with their university Google account: the given
--    name Google sent, as Supabase Auth keeps it, when the display name
--    contains it as a word. A given name of several words is used only when
--    the family name is known and is not one of them: a given-name field
--    holding the whole name would otherwise show the family name. Anything
--    else is flagged for the member to confirm on /me. Skipped where there is
--    no Supabase Auth schema.
do $$
begin
  if to_regclass('auth.users') is not null then
    with given as (
      select u.id,
             normalize(btrim(a.raw_user_meta_data ->> 'given_name'), NFKC) as name,
             nullif(btrim(coalesce(a.raw_user_meta_data ->> 'family_name', '')), '') as family,
             ' ' || lower(regexp_replace(btrim(u.display_name), '\s+', ' ', 'g')) || ' ' as words
        from public.users u
        join auth.users a on a.id::text = u.auth_id
       where u.first_name is null
         and char_length(btrim(coalesce(a.raw_user_meta_data ->> 'given_name', ''))) between 1 and 24
    ),
    judged as (
      select id, name,
             strpos(words, ' ' || lower(name) || ' ') > 0
             and (name !~ '\s'
                  or (family is not null and not exists (
                        select 1 from regexp_split_to_table(lower(family), '\s+') as f(word)
                         where strpos(' ' || lower(name) || ' ', ' ' || f.word || ' ') > 0))) as usable
        from given
    )
    update public.users u
       set first_name = case when j.usable then j.name end,
           first_name_check = not j.usable
      from judged j
     where u.id = j.id;
  end if;
end $$;

-- 2. Everyone still without a first name keeps it empty: the boards show the
--    display name's first word until a sign-in brings the given name or the
--    member sets one on /me. Flagged here when the name looks family name
--    first: Chinese, Japanese or Korean script, a first word in capitals
--    ("KIM Minjun"), or a first word that is a common East Asian or
--    Hungarian family name.
update public.users u
   set first_name_check = true
  from (
    select p.id,
           (select x from unnest(p.words) with ordinality as t(x, i) where x <> '' order by i limit 1) as first,
           (select count(*) from unnest(p.words) as t(x) where x <> '') as parts
      from (
        select id, regexp_split_to_array(btrim(display_name), '\s+|\.(?=\S)') as words
          from public.users
         where first_name is null
           and not first_name_check
      ) p
  ) w
 where u.id = w.id
   and (u.display_name ~ '[぀-ヿ㐀-鿿가-힯]'
        or (w.parts > 1 and char_length(w.first) > 1 and w.first = upper(w.first) and w.first <> lower(w.first))
        or (w.parts > 1 and lower(w.first) in (
              -- Vietnamese
              'nguyen', 'nguyễn', 'tran', 'trần', 'le', 'lê', 'pham', 'phạm', 'hoang', 'hoàng',
              'huynh', 'huỳnh', 'phan', 'vu', 'vũ', 'vo', 'võ', 'dang', 'đặng', 'bui', 'bùi',
              'do', 'đỗ', 'ho', 'hồ', 'ngo', 'ngô', 'duong', 'dương', 'ly', 'lý',
              -- Korean
              'kim', 'lee', 'park', 'choi', 'jung', 'kang', 'cho', 'yoon', 'jang', 'lim',
              'han', 'shin', 'oh', 'seo', 'kwon',
              -- Chinese
              'wang', 'li', 'zhang', 'liu', 'chen', 'yang', 'huang', 'zhao', 'wu', 'zhou',
              'xu', 'sun', 'ma', 'zhu', 'hu', 'guo', 'he', 'lin', 'luo', 'gao',
              -- Japanese
              'sato', 'satō', 'suzuki', 'takahashi', 'tanaka', 'watanabe', 'ito', 'itō',
              'yamamoto', 'nakamura', 'kobayashi', 'kato', 'katō', 'yoshida', 'yamada',
              'sasaki', 'yamaguchi', 'matsumoto', 'inoue', 'kimura',
              -- Hungarian
              'nagy', 'kovács', 'kovacs', 'tóth', 'toth', 'szabó', 'szabo', 'horváth',
              'horvath', 'varga', 'kiss', 'molnár', 'molnar', 'németh', 'nemeth', 'farkas')));

commit;
