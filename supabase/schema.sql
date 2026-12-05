-- Caudal · esquema de sincronización para Supabase (Postgres).
-- Ejecútalo una vez en el SQL Editor del proyecto (o con `supabase db push`).
-- Es idempotente: puede volver a ejecutarse sin perder datos.
--
-- Modelo: una fila por elemento sincronizado (activo, deuda, suscripción,
-- punto del histórico o preferencias). La seguridad la aplica Postgres con
-- Row Level Security: cada fila pertenece a auth.uid() y ninguna consulta,
-- venga de donde venga con la clave pública, puede leer ni escribir filas ajenas.

create table if not exists public.records (
  user_id            uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  collection         text        not null check (collection in ('assets', 'debts', 'subscriptions', 'movements', 'history', 'settings')),
  id                 text        not null check (char_length(id) between 1 and 100),
  data               jsonb,
  deleted            boolean     not null default false,
  -- Momento del cambio en el dispositivo (para "gana la última escritura").
  modified_at        timestamptz not null,
  -- Momento en que el servidor aceptó el cambio (cursor para descargar novedades).
  server_updated_at  timestamptz not null default now(),
  primary key (user_id, collection, id),
  constraint records_data_present check (deleted or data is not null),
  constraint records_data_size check (data is null or pg_column_size(data) <= 65536)
);

create index if not exists records_user_cursor on public.records (user_id, server_updated_at);

-- Actualización de versiones anteriores: nuevas colecciones (movimientos).
alter table public.records drop constraint if exists records_collection_check;
alter table public.records add constraint records_collection_check
  check (collection in ('assets', 'debts', 'subscriptions', 'movements', 'history', 'settings'));

-- ---------- Reglas de acceso (servidor) ----------

alter table public.records enable row level security;

drop policy if exists records_select_own on public.records;
drop policy if exists records_insert_own on public.records;
drop policy if exists records_update_own on public.records;
drop policy if exists records_delete_own on public.records;

create policy records_select_own on public.records
  for select to authenticated using (user_id = (select auth.uid()));
create policy records_insert_own on public.records
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy records_update_own on public.records
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy records_delete_own on public.records
  for delete to authenticated using (user_id = (select auth.uid()));

-- Sin acceso anónimo; solo usuarios con sesión.
revoke all on public.records from anon;
revoke all on public.records from public;
grant select, insert, update, delete on public.records to authenticated;

-- ---------- Cifrado de extremo a extremo (opcional) ----------
-- Si existe una fila aquí, la cuenta tiene el cifrado activado. Solo contiene la
-- clave de datos PROTEGIDA (cifrada en el navegador con la frase de cifrado y con
-- el código de recuperación). El servidor nunca recibe la frase, el código ni la
-- clave en claro, así que no puede descifrar nada.

create table if not exists public.keyrings (
  user_id            uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  version            int         not null default 1,
  key_id             text        not null check (char_length(key_id) between 8 and 64),
  kdf                jsonb       not null,   -- { alg, ops, mem, salt } de Argon2id
  wrapped_pass       text        not null,   -- clave de datos cifrada con la frase
  wrapped_recovery   text        not null,   -- clave de datos cifrada con el código de recuperación
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint keyrings_sizes check (char_length(wrapped_pass) < 1000 and char_length(wrapped_recovery) < 1000 and pg_column_size(kdf) < 1000)
);

alter table public.keyrings enable row level security;

drop policy if exists keyrings_select_own on public.keyrings;
drop policy if exists keyrings_insert_own on public.keyrings;
drop policy if exists keyrings_update_own on public.keyrings;
drop policy if exists keyrings_delete_own on public.keyrings;

create policy keyrings_select_own on public.keyrings
  for select to authenticated using (user_id = (select auth.uid()));
create policy keyrings_insert_own on public.keyrings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy keyrings_update_own on public.keyrings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy keyrings_delete_own on public.keyrings
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.keyrings from anon;
revoke all on public.keyrings from public;
grant select, insert, update, delete on public.keyrings to authenticated;

create or replace function public.keyrings_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id no se puede cambiar';
  end if;
  -- La clave de datos no cambia al cambiar la frase: solo se vuelve a proteger.
  if new.key_id is distinct from old.key_id then
    raise exception 'key_id no se puede cambiar; desactiva y vuelve a activar el cifrado';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists keyrings_before_update on public.keyrings;
create trigger keyrings_before_update
  before update on public.keyrings
  for each row execute function public.keyrings_before_update();

-- ---------- Integridad de las escrituras ----------

create or replace function public.records_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id then
      raise exception 'user_id no se puede cambiar';
    end if;
    -- Escritura antigua (otro dispositivo ya guardó algo más reciente): se ignora.
    if new.modified_at < old.modified_at then
      return old;
    end if;
  end if;

  -- Un reloj adelantado no puede "ganar" para siempre.
  if new.modified_at > now() + interval '5 minutes' then
    new.modified_at := now();
  end if;

  if new.deleted then
    new.data := null;
  end if;

  -- Cifrado de extremo a extremo: con el cifrado activo solo se aceptan sobres
  -- cifrados con la clave vigente; sin él, ningún sobre cifrado (nadie podría leerlo).
  if new.data is not null then
    if exists (select 1 from public.keyrings k where k.user_id = new.user_id) then
      if new.data ->> 'enc' is distinct from '1'
         or new.data ->> 'k' is distinct from (select k.key_id from public.keyrings k where k.user_id = new.user_id) then
        raise exception 'E2EE_REQUIRED: el cifrado de extremo a extremo está activado; solo se aceptan datos cifrados con la clave vigente';
      end if;
    elsif new.data ? 'enc' then
      raise exception 'E2EE_DISABLED: el cifrado de extremo a extremo no está activado en esta cuenta';
    end if;
  end if;

  -- Las claves de los proveedores de precios nunca se guardan en el servidor.
  if new.data is not null and jsonb_path_exists(new.data, 'lax $.** ? (exists (@.apiKey))') then
    raise exception 'Las claves API no se sincronizan';
  end if;

  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_before_write on public.records;
create trigger records_before_write
  before insert or update on public.records
  for each row execute function public.records_before_write();

-- ---------- Eliminar la cuenta ----------
-- Borra los datos y el usuario de autenticación de quien la llama, y de nadie más.
-- security definer: se ejecuta con permisos del propietario para poder borrar
-- en auth.users, pero solo la fila de auth.uid().

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sin sesión';
  end if;
  delete from public.records where user_id = uid;
  delete from public.keyrings where user_id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public;
revoke all on function public.delete_my_account() from anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- Tiempo real ----------
-- Supabase Realtime respeta RLS: cada sesión solo recibe sus propias filas.

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'records') then
    alter publication supabase_realtime add table public.records;
  end if;
end;
$$;
