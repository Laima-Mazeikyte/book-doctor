-- Require a positive integer rank for award entries.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';

create or replace function private.valid_book_annotation_awards(p_value jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare v_entry jsonb; v_rank numeric; v_year numeric;
begin
  if p_value is null then return true; end if;
  if jsonb_typeof(p_value) <> 'array' then return false; end if;
  for v_entry in select value from jsonb_array_elements(p_value) loop
    if jsonb_typeof(v_entry) <> 'object'
      or not v_entry ?& array['rank', 'name', 'status', 'year']
      or jsonb_typeof(v_entry->'rank') <> 'number'
      or jsonb_typeof(v_entry->'name') <> 'string'
      or nullif(btrim(v_entry->>'name'), '') is null
      or coalesce(v_entry->>'status', '') not in ('winner', 'nominee') then return false; end if;
    v_rank := (v_entry->>'rank')::numeric;
    if v_rank <> trunc(v_rank) or v_rank not between 1 and 9007199254740991 then
      return false;
    end if;
    if jsonb_typeof(v_entry->'year') = 'number' then
      v_year := (v_entry->>'year')::numeric;
      if v_year <> trunc(v_year) or v_year not between -2147483648 and 2147483647 then return false; end if;
    elsif jsonb_typeof(v_entry->'year') <> 'null' then return false;
    end if;
  end loop;
  return true;
end;
$$;

comment on column public.books.awards is 'Final backend-assigned awards, including series inheritance: positive integer rank, name, winner/nominee status, nullable year. NULL unknown; [] none.';

commit;
