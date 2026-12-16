import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type LinhasBanco, paraLinhasBanco } from '../src/linhas.js';
import { normalizarRespostaSenado, RespostaVotacoesSenado } from '../src/senado.js';
import { CATEGORIAS_VOTO } from '../src/tipos.js';
import { validar } from '../src/validar.js';
import { fixture } from './apoio.js';
import { bancoEmMemoria, bancoSoComPapeis, contar, PASTA_MIGRACOES } from './banco-apoio.js';

async function inserir(db: PGlite, tabela: string, linhas: ReadonlyArray<Record<string, unknown>>): Promise<void> {
  for (const linha of linhas) {
    const colunas = Object.keys(linha);
    const marcadores = colunas.map((_, i) => `$${i + 1}`).join(', ');
    await db.query(`insert into public.${tabela} (${colunas.join(', ')}) values (${marcadores})`, Object.values(linha));
  }
}

async function gravar(db: PGlite, linhas: LinhasBanco): Promise<void> {
  await inserir(db, 'parlamentar', linhas.parlamentar);
  await inserir(db, 'votacao', linhas.votacao);
  await inserir(db, 'voto', linhas.voto);
}

describe('esquema do banco (supabase/migrations)', () => {
  let db: PGlite;
  const coleta = normalizarRespostaSenado(
    validar(RespostaVotacoesSenado, fixture('senado-votacao-2026-06.json'), 'fixture do Senado'),
  );

  beforeAll(async () => {
    db = await bancoEmMemoria();
    await gravar(db, paraLinhasBanco(coleta));
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('aceita a coleta real do Senado', async () => {
    expect(await contar(db, 'parlamentar')).toBe(81);
    expect(await contar(db, 'votacao')).toBe(3);
    expect(await contar(db, 'voto')).toBe(243);
  });

  it('responde a consulta típica do app: como votou um senador', async () => {
    const { rows } = await db.query<{ proposicao: string; categoria: string }>(`
      select v.proposicao_sigla || ' ' || v.proposicao_numero || '/' || v.proposicao_ano as proposicao, vt.categoria
      from public.voto vt join public.votacao v on v.id = vt.votacao_id
      where vt.parlamentar_id = 'senado:5672'
      order by v.data`);
    expect(rows).toEqual([
      { proposicao: 'PLP 55/2026', categoria: 'sim' },
      { proposicao: 'OFS 4/2026', categoria: 'secreto' },
      { proposicao: 'PLP 73/2025', categoria: 'sim' },
    ]);
  });

  it('visitante anônimo lê, mas não consegue escrever', async () => {
    await db.exec('set role anon');
    try {
      expect(await contar(db, 'voto')).toBe(243);
      await expect(
        db.query(`insert into public.parlamentar (id, casa, id_casa, nome, referencia_data)
                  values ('senado:1', 'senado', '1', 'Teste', '2026-06-01')`),
      ).rejects.toThrow(/permission denied/);
      await expect(db.query(`update public.votacao set resultado = 'rejeitada'`)).rejects.toThrow(/permission denied/);
      await expect(db.query('delete from public.voto')).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
    expect(await contar(db, 'voto')).toBe(243);
  });

  it('toda tabela do schema public tem RLS, leitura para o anon e nenhuma escrita', async () => {
    const { rows } = await db.query<{ tabela: string; rls: boolean; ler: boolean; escrever: boolean }>(`
      select c.relname as tabela,
             c.relrowsecurity as rls,
             has_table_privilege('anon', c.oid, 'select') as ler,
             (has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update')
              or has_table_privilege('anon', c.oid, 'delete') or has_table_privilege('anon', c.oid, 'truncate')) as escrever
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by c.relname`);
    expect(rows.map((r) => r.tabela)).toEqual(
      expect.arrayContaining(['candidato_tse', 'parlamentar', 'vinculo_parlamentar', 'votacao', 'voto']),
    );
    // Tabela nova sem GRANT e sem política cai aqui: é o erro 42501 que o site veria no Supabase.
    for (const t of rows) expect(t, t.tabela).toMatchObject({ rls: true, ler: true, escrever: false });
  });

  it('padrão novo do Supabase: tabela criada sem GRANT não é legível pelo anon', async () => {
    const vazio = await bancoSoComPapeis();
    try {
      await vazio.exec(`
        create table public.sem_grant (id int);
        alter table public.sem_grant enable row level security;
        create policy leitura on public.sem_grant for select to anon using (true);
        set role anon;`);
      await expect(vazio.query('select * from public.sem_grant')).rejects.toThrow(/permission denied/);
    } finally {
      await vazio.close();
    }
  });

  it('o banco aceita exatamente as categorias de voto do código', async () => {
    const { rows } = await db.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'voto_categoria_check'`,
    );
    const noBanco = [...(rows[0]?.def ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(noBanco).toEqual([...CATEGORIAS_VOTO].sort());
  });

  it('recusa dados incoerentes', async () => {
    const valida = paraLinhasBanco(coleta).votacao[0]!;
    await expect(inserir(db, 'votacao', [{ ...valida, id: 'senado:1', id_casa: '2' }])).rejects.toThrow(/check/);
    await expect(
      inserir(db, 'votacao', [{ ...valida, id: 'senado:2', id_casa: '2', placar_sim: null }]),
    ).rejects.toThrow(/check/);
    await expect(
      db.query(`update public.voto set categoria = 'talvez' where parlamentar_id = 'senado:5672'`),
    ).rejects.toThrow(/check/);
    await expect(db.query(`update public.parlamentar set uf = 'Acre' where id = 'senado:5672'`)).rejects.toThrow(
      /check/,
    );
  });

  it('indexa voto por (parlamentar_id, votacao_id) e remove voto_parlamentar_idx', async () => {
    const { rows } = await db.query<{ indexname: string; indexdef: string }>(`
      select indexname, indexdef
      from pg_indexes
      where schemaname = 'public' and tablename = 'voto'
      order by indexname`);

    const nomes = rows.map((r) => r.indexname);
    expect(nomes).toContain('voto_parlamentar_votacao_idx');
    expect(nomes).not.toContain('voto_parlamentar_idx');

    const composto = rows.find((r) => r.indexname === 'voto_parlamentar_votacao_idx');
    expect(composto?.indexdef).toMatch(/\(parlamentar_id, votacao_id\)/);
  });

  it('pagina votos de um parlamentar por votacao_id via Index Scan sem Sort', async () => {
    interface NoPlano {
      'Node Type': string;
      'Index Name'?: string;
      Plans?: NoPlano[];
    }
    const coletarNos = (no: NoPlano): NoPlano[] => [no, ...(no.Plans ?? []).flatMap(coletarNos)];

    await db.exec('set enable_seqscan = off; set enable_bitmapscan = off;');
    try {
      const { rows } = await db.query<{ 'QUERY PLAN': Array<{ Plan: NoPlano }> }>(
        'explain (format json) select * from public.voto where parlamentar_id = $1 order by votacao_id limit 1000 offset 0',
        ['senado:5672'],
      );
      const raiz = rows[0]?.['QUERY PLAN']?.[0]?.Plan;
      expect(raiz).toBeDefined();
      const nos = coletarNos(raiz!);
      expect(
        nos.some((n) => n['Node Type'] === 'Index Scan' && n['Index Name'] === 'voto_parlamentar_votacao_idx'),
      ).toBe(true);
      expect(nos.some((n) => n['Node Type'] === 'Sort')).toBe(false);
    } finally {
      await db.exec('reset enable_seqscan; reset enable_bitmapscan;');
    }
  });
});

/** Migrações já aplicadas antes desta regra — não devem ser alteradas para evitar divergência em produção. */
const MIGRACOES_HISTORICAS_ISENTAS = new Set([
  '20261007000000_votacoes.sql',
  '20261007130000_voto_valor_original_opcional.sql',
  '20261007150000_voto_categoria_nao_compareceu.sql',
  '20261007170000_candidato_tse.sql',
  '20261007190000_vinculo_parlamentar.sql',
  '20261203130000_leitura_publica_data_api.sql',
]);

/** Remove comentários SQL e literais de string (preservando quebras de linha) para inspecionar DDL. */
function removerComentariosELiteraisSql(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    // Comentário de linha: -- ...
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    // Comentário de bloco (com suporte a aninhamento do Postgres): /* ... */
    if (ch === '/' && next === '*') {
      let nivel = 1;
      i += 2;
      while (i < sql.length && nivel > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          nivel++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          nivel--;
          i += 2;
        } else {
          if (sql[i] === '\n') out += '\n';
          i++;
        }
      }
      out += ' ';
      continue;
    }
    // Literal de string simples: '...'
    if (ch === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else {
          if (sql[i] === '\n') out += '\n';
          i++;
        }
      }
      out += "''";
      continue;
    }
    // Dollar-quoted string: $$...$$ ou $tag$...$tag$
    if (ch === '$') {
      const m = /^\$[a-zA-Z0-9_]*\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        i += tag.length;
        const fim = sql.indexOf(tag, i);
        if (fim === -1) break;
        const trecho = sql.slice(i, fim);
        out += `${trecho.replace(/[^\n]/g, '')} `;
        i = fim + tag.length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** Retorna as linhas onde há `CHECK (...)` sem `CONSTRAINT <nome>` explícito (ignora `WITH CHECK (...)` de RLS). */
function encontrarChecksSemNome(sql: string): number[] {
  const limpo = removerComentariosELiteraisSql(sql);
  const linhasSemNome: number[] = [];
  const padraoCheck = /\bcheck\s*\(/gi;
  for (const m of limpo.matchAll(padraoCheck)) {
    const inicio = m.index!;
    const antes = limpo.slice(0, inicio);
    if (/\bwith\s+$/i.test(antes)) continue;
    if (/\bconstraint\s+(?:"(?:""|[^"])+"|[a-zA-Z_][a-zA-Z0-9_$]*)\s+$/i.test(antes)) continue;
    const linha = antes.split('\n').length;
    linhasSemNome.push(linha);
  }
  return linhasSemNome;
}

describe('regras para novas migrações (CHECK nomeado)', () => {
  it('rejeita CHECK sem nome explícito e aceita CONSTRAINT <nome> CHECK (...)', () => {
    expect(encontrarChecksSemNome('create table public.x (a int check (a > 0));')).toEqual([1]);
    expect(encontrarChecksSemNome('create table public.x (\n  a int,\n  check (a > 0)\n);')).toEqual([3]);
    expect(encontrarChecksSemNome('alter table public.x add check (a > 0);')).toEqual([1]);

    expect(encontrarChecksSemNome('create table public.x (a int constraint x_a_check check (a > 0));')).toEqual([]);
    expect(encontrarChecksSemNome('create table public.x (a int, constraint "x_a_check" check (a > 0));')).toEqual([]);
    expect(encontrarChecksSemNome('alter table public.x add constraint x_a_check check (a > 0);')).toEqual([]);
    expect(encontrarChecksSemNome('create policy p on public.x for insert with check (true);')).toEqual([]);
    expect(
      encontrarChecksSemNome(`
        -- check (a > 0) em comentário não conta
        /* check (b > 0) em bloco não conta */
        comment on table public.x is 'texto com check (c > 0)';
      `),
    ).toEqual([]);
  });

  it('toda nova migração em supabase/migrations/ nomeia explicitamente seus CHECKs', () => {
    const arquivos = readdirSync(PASTA_MIGRACOES)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const arquivo of arquivos) {
      if (MIGRACOES_HISTORICAS_ISENTAS.has(arquivo)) continue;
      const sql = readFileSync(path.join(PASTA_MIGRACOES, arquivo), 'utf8');
      const violacoes = encontrarChecksSemNome(sql);
      expect(
        violacoes,
        `Migração ${arquivo} tem CHECK sem nome explícito (use CONSTRAINT <nome> CHECK (...)) nas linhas: ${violacoes.join(', ')}`,
      ).toEqual([]);
    }
  });
});
