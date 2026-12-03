-- Endurecimiento: que NADIE pueda leer/escribir las tablas por la API publica de Supabase (PostgREST / Data API).
-- Contexto: el backend habla con la base por SQL directo (Prisma) usando el rol "postgres" (superusuario), que
-- ignora RLS sin importar que este activado. La API REST automatica de Supabase y las claves anon/authenticated
-- NO se usan aqui. Defensa en capas: (1) desactivar la Data API en el panel de Supabase si no se usa; (2) este
-- script: RLS activado en todas las tablas (sin politicas = deny-all para anon/authenticated) y sin permisos
-- para anon/authenticated.
-- Donde: SQL Editor de Supabase, conectado como "postgres". EJECUTAR DESPUES de crear las tablas (db push), y
-- repetirlo tras cada cambio de esquema que cree tablas nuevas (es idempotente).
do $$
declare r record;
begin
  for r in select schemaname, tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I.%I enable row level security', r.schemaname, r.tablename);
  end loop;
end $$;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke usage on schema public from anon, authenticated;

-- Verificacion (debe devolver 0 filas): tablas SIN RLS en public
select tablename from pg_tables where schemaname = 'public' and not rowsecurity;
-- Verificacion (debe devolver 0 filas): permisos de anon/authenticated sobre tablas de public
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated') limit 20;
