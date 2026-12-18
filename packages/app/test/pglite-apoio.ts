import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PASTA_MIGRACOES = path.resolve(AQUI, '../../..', 'supabase', 'migrations');

/**
 * Papéis de um projeto Supabase (o Postgres comum não os tem) sem privilégios automáticos
 * no schema public — cada migração precisa conceder explicitamente o seu GRANT.
 */
const PAPEIS_SUPABASE = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
`;

/** Postgres em memória (PGlite) com os papéis do Supabase e todas as migrações de `supabase/migrations/*.sql`. */
export async function bancoEmMemoria(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(PAPEIS_SUPABASE);
  for (const arquivo of readdirSync(PASTA_MIGRACOES)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await db.exec(readFileSync(path.join(PASTA_MIGRACOES, arquivo), 'utf8'));
  }
  return db;
}
