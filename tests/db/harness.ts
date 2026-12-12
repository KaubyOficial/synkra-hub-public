// Banco de teste: Postgres de verdade (PGlite, WebAssembly) com o mínimo do Supabase que a migração
// usa — schema auth, auth.uid(), os papéis anon/authenticated/service_role e os privilégios padrão
// do Supabase (que dão tudo a esses papéis; a migração é que tem de restringir). Depois roda
// supabase/migrations/*.sql em ordem.
import { PGlite, type Transaction } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase/migrations')

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique
  );
  -- Igual ao do Supabase: lê o "sub" do JWT do pedido.
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
  $$;

  grant usage on schema public, auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  -- O Supabase dá tudo a esses papéis por padrão; a migração tem que restringir.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`

/** Quem faz o pedido: sem login, o PC (service_role) ou uma pessoa logada (com o sub do JWT). */
export type Who = { role: 'anon' } | { role: 'service_role' } | { role: 'authenticated'; uid: string }

export interface TestDb {
  db: PGlite
  /** Roda fn como o papel/JWT dado, numa transação (commit se não lançar, desfaz se lançar). */
  as: <T>(who: Who, fn: (tx: Transaction) => Promise<T>) => Promise<T>
  /** Cria a conta em auth.users (como o painel do Supabase faz) e devolve o id. */
  createUser: (email: string) => Promise<string>
}

export const createTestDb = async (): Promise<TestDb> => {
  const db = new PGlite()
  await db.exec(SUPABASE_STUB)
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
  }

  const as: TestDb['as'] = (who, fn) =>
    db.transaction(async (tx) => {
      await tx.exec(`set local role ${who.role}`)
      // JWT como o PostgREST monta: claims completos + o sub no formato antigo. Anon e service_role
      // não levam sub (auth.uid() = null), e nada vaza de um pedido para o outro (set_config local).
      const claims: Record<string, string> = { role: who.role }
      if (who.role === 'authenticated') claims.sub = who.uid
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [claims.sub ?? ''])
      return fn(tx)
    })

  const createUser: TestDb['createUser'] = async (email) => {
    const r = await db.query<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [email])
    return r.rows[0].id
  }

  return { db, as, createUser }
}

/** Mensagem de erro do Postgres (ou '' se não lançou). */
export const errorOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p
    return ''
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
