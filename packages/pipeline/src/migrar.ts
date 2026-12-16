/**
 * Aplica as migrações de supabase/migrations que ainda não estão no banco, em ordem,
 * cada uma na sua transação (ou fora de transação quando marcada com `-- no-transaction`).
 * Usa trava consultiva de sessão no Postgres para serializar execuções concorrentes e
 * registra em supabase_migrations.schema_migrations — a mesma tabela da CLI do Supabase,
 * então as duas ferramentas enxergam o mesmo histórico.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ConexaoSql } from './gravar.js';
import { emTransacao } from './transacao.js';

export interface Migracao {
  versao: string;
  nome: string;
  sql: string;
}

const PADRAO = /^(\d{14})_([a-z0-9_]+)\.sql$/;
const CHAVE_TRAVA_MIGRACOES = 'acompanhe_seu_candidato:migracoes';
const DIRETIVA_SEM_TRANSACAO = /^--\s*no-transaction\s*$/i;

/**
 * Informa se a migração começa com a diretiva `-- no-transaction` (antes de qualquer
 * comando SQL), permitindo DDL não transacional como `CREATE INDEX CONCURRENTLY`.
 */
export function semTransacao(sql: string): boolean {
  const semBom = sql.replace(/^\uFEFF/, '');
  for (const linha of semBom.split(/\r?\n/)) {
    const limpa = linha.trim();
    if (limpa === '') continue;
    if (!limpa.startsWith('--')) return false;
    if (DIRETIVA_SEM_TRANSACAO.test(limpa)) return true;
  }
  return false;
}

/** Lê as migrações da pasta, em ordem de versão. Arquivo com nome fora do padrão é erro. */
export async function lerMigracoes(pasta: string): Promise<Migracao[]> {
  const arquivos = (await readdir(pasta)).filter((f) => f.endsWith('.sql')).sort();
  const migracoes: Migracao[] = [];
  for (const arquivo of arquivos) {
    const m = PADRAO.exec(arquivo);
    const versao = m?.[1];
    const nome = m?.[2];
    if (!versao || !nome) throw new Error(`Migração com nome fora do padrão AAAAMMDDHHMMSS_nome.sql: ${arquivo}`);
    migracoes.push({ versao, nome, sql: await readFile(path.join(pasta, arquivo), 'utf8') });
  }
  return migracoes;
}

/** Devolve as versões aplicadas agora (vazio se o banco já estava em dia). */
export async function aplicarMigracoes(db: ConexaoSql, migracoes: readonly Migracao[]): Promise<string[]> {
  await db.query('select pg_advisory_lock(hashtext($1))', [CHAVE_TRAVA_MIGRACOES]);
  try {
    await db.query('create schema if not exists supabase_migrations');
    await db.query(
      'create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)',
    );
    const { rows } = await db.query('select version from supabase_migrations.schema_migrations');
    const aplicadas = new Set((rows as Array<{ version: string }>).map((r) => r.version));

    const novas: string[] = [];
    for (const m of migracoes) {
      if (aplicadas.has(m.versao)) continue;
      const aplicar = async () => {
        await db.query(m.sql);
        await db.query('insert into supabase_migrations.schema_migrations (version, statements, name) values ($1, $2, $3)', [
          m.versao,
          [m.sql],
          m.nome,
        ]);
      };
      try {
        if (semTransacao(m.sql)) {
          await aplicar();
        } else {
          await emTransacao(db, aplicar);
        }
      } catch (erro) {
        throw new Error(`Falha ao aplicar a migração ${m.versao}_${m.nome}: ${erro instanceof Error ? erro.message : erro}`, {
          cause: erro,
        });
      }
      novas.push(`${m.versao}_${m.nome}`);
    }
    return novas;
  } finally {
    try {
      await db.query('select pg_advisory_unlock(hashtext($1))', [CHAVE_TRAVA_MIGRACOES]);
    } catch (erroDestravar) {
      console.error(
        `Falha ao liberar trava de migração: ${erroDestravar instanceof Error ? erroDestravar.message : erroDestravar}`,
      );
    }
  }
}
