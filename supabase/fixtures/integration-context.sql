begin;
set local timezone = 'Asia/Ho_Chi_Minh';
set local lock_timeout = '12s';
set local statement_timeout = '180s';
set local search_path = pg_temp, public, extensions;

create temporary table fixture_context on commit drop as
select :'batch_key'::text as batch_key, :'from_date'::date as date_from, :'to_date'::date as date_to,
  :'seed_value'::integer as random_seed, :'fixture_environment'::text as target_environment,
  clock_timestamp() as as_of, null::uuid as batch_id,
  '{}'::jsonb as manifest, 'missing'::text as outcome;

-- Serializes fixture runs. Table locks below serialize writes against live local usage.
select pg_advisory_xact_lock(hashtextextended('midhealth-integration-fixtures', 0));

update fixture_context f set batch_id = b.id, manifest = b.manifest, outcome = b.status
from public.demo_data_batches b
where b.batch_key = f.batch_key and b.source = 'synthetic' and b.environment = f.target_environment
  and b.manifest->>'generator' = 'midhealth-integration-v1';

create or replace function pg_temp.fixture_id(scope text, identity text) returns uuid language sql stable as $$
  select md5(batch_key || '/' || scope || '/' || identity)::uuid from fixture_context
$$;

create or replace function pg_temp.fixture_rank(identity text) returns text language sql stable as $$
  select md5(random_seed::text || '/' || identity) from fixture_context
$$;

create or replace function pg_temp.fixture_counts() returns jsonb language plpgsql as $$
declare item record; total bigint; result jsonb := '{}'::jsonb;
begin
  for item in select tablename from pg_tables where schemaname = 'public' order by tablename loop
    execute format('select count(*) from public.%I', item.tablename) into total;
    result := result || jsonb_build_object(item.tablename,total);
  end loop;
  return result;
end
$$;
