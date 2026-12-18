// @vitest-environment node
import { type PGlite, types } from '@electric-sql/pglite';
import { COLUNAS, paraLinhasBanco } from '@acompanhe/pipeline/linhas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bancoEmMemoria } from '../../pipeline/test/banco-apoio';
import { criarFonteDaColeta, lerColeta } from '../src/fontes/coleta';
import { coletaDeExemplo } from '../src/fontes/exemplo';
import { criarFonteDoSupabase } from '../src/fontes/supabase';

const URL_DO_PROJETO = 'https://contrato.supabase.co';
const CHAVE = 'sb_publishable_contrato_pglite';
const config = { url: URL_DO_PROJETO, chave: CHAVE };

const IDENTIFICADOR_SQL = /^[a-z_][a-z0-9_]*$/;

const PARSERS_POSTGREST = {
  [types.DATE]: (v: string) => v,
  [types.TIMESTAMP]: (v: string) => v.replace(' ', 'T'),
};

function validarIdentificador(nome: string, contexto: string): string {
  if (!IDENTIFICADOR_SQL.test(nome)) throw new Error(`Identificador SQL inválido em ${contexto}: ${nome}`);
  return nome;
}

async function inserirLinhas(db: PGlite, tabela: string, linhas: ReadonlyArray<Record<string, unknown>>): Promise<void> {
  for (const linha of linhas) {
    const colunas = Object.keys(linha);
    const marcadores = colunas.map((_, i) => `$${i + 1}`).join(', ');
    await db.query(`insert into public.${tabela} (${colunas.join(', ')}) values (${marcadores})`, Object.values(linha));
  }
}

/**
 * Traduz requisições PostgREST de `criarFonteDoSupabase` para SQL real no PGlite sob o papel `anon`.
 * Qualquer divergência de coluna em `select=` falha com erro real do Postgres (42703).
 */
function postgrestNoPglite(db: PGlite) {
  const consultas: string[] = [];

  const fetchSql = (async (entrada: string | URL | Request) => {
    const url = new URL(String(entrada));
    const tabela = validarIdentificador(url.pathname.replace('/rest/v1/', ''), 'tabela');

    const selectParam = url.searchParams.get('select');
    if (!selectParam) throw new Error(`Consulta sem parâmetro select em ${url.toString()}`);
    const colunas = selectParam
      .split(',')
      .map((c) => validarIdentificador(c.trim(), 'select'))
      .join(', ');

    const clausulas: string[] = [];
    const params: unknown[] = [];

    for (const [chave, valor] of url.searchParams) {
      if (chave === 'select' || chave === 'order' || chave === 'limit') continue;
      const coluna = validarIdentificador(chave, 'filtro');
      if (valor.startsWith('eq.')) {
        params.push(valor.slice(3));
        clausulas.push(`${coluna} = $${params.length}`);
      } else if (valor.startsWith('gt.')) {
        params.push(valor.slice(3));
        clausulas.push(`${coluna} > $${params.length}`);
      } else {
        throw new Error(`Operador PostgREST não suportado no contrato: ${chave}=${valor}`);
      }
    }

    const whereSql = clausulas.length > 0 ? ` where ${clausulas.join(' and ')}` : '';

    const orderParam = url.searchParams.get('order');
    const orderSql = orderParam
      ? ` order by ${orderParam
          .split(',')
          .map((item) => {
            const [col = '', dir = 'asc'] = item.split('.');
            const coluna = validarIdentificador(col, 'order');
            const direcao = dir === 'desc' ? 'desc' : 'asc';
            return `${coluna} ${direcao}`;
          })
          .join(', ')}`
      : '';

    const limitParam = url.searchParams.get('limit');
    let limitSql = '';
    if (limitParam !== null) {
      const limite = Number(limitParam);
      if (!Number.isInteger(limite) || limite < 0) throw new Error(`limit inválido: ${limitParam}`);
      params.push(limite);
      limitSql = ` limit $${params.length}`;
    }

    const sql = `select ${colunas} from public.${tabela}${whereSql}${orderSql}${limitSql}`;
    consultas.push(sql);

    const { rows } = await db.query(sql, params, { parsers: PARSERS_POSTGREST });
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  return { fetch: fetchSql, consultas };
}

describe('contrato SQL no PGlite: criarFonteDoSupabase contra supabase/migrations como papel anon', () => {
  let db: PGlite;
  const exemplo = coletaDeExemplo();
  const arquivo = criarFonteDaColeta(lerColeta(exemplo, 'exemplo'), { tipo: 'exemplo' });

  beforeAll(async () => {
    db = await bancoEmMemoria();
    const linhas = paraLinhasBanco(exemplo as never);
    await inserirLinhas(db, 'parlamentar', linhas.parlamentar);
    await inserirLinhas(db, 'votacao', linhas.votacao);
    await inserirLinhas(db, 'voto', linhas.voto);
    await db.exec('set role anon');
  }, 60_000);

  afterAll(async () => {
    try {
      await db?.exec('reset role');
    } finally {
      await db?.close();
    }
  });

  it('executa SELECT <COLUNAS> real como anon com paginação e devolve os mesmos dados da fonte de arquivo', async () => {
    const rede = postgrestNoPglite(db);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 25 });

    const parlamentares = await arquivo.listarParlamentares();
    expect(await supabase.listarParlamentares()).toEqual(parlamentares);
    const amostra = [parlamentares[0], parlamentares[40], parlamentares.at(-1)].filter((p) => p !== undefined);
    expect(amostra).toHaveLength(3);
    const primeiro = amostra[0];
    if (primeiro) {
      expect(await supabase.buscarParlamentar(primeiro.casa, primeiro.idCasa)).toEqual(primeiro);
    }
    expect(await supabase.buscarParlamentar('camara', 'nao-existe')).toBeNull();

    for (const p of amostra) {
      expect(await supabase.votosDoParlamentar(p.id)).toEqual(await arquivo.votosDoParlamentar(p.id));
      expect(await supabase.registrosDoParlamentar(p.id)).toEqual(await arquivo.registrosDoParlamentar(p.id));
      expect(await supabase.registrosResumidosDoParlamentar(p.id)).toEqual(await arquivo.registrosResumidosDoParlamentar(p.id));
    }

    const { itens: votacoes } = await arquivo.listarVotacoes({ limite: 1000 });
    expect(await supabase.listarVotacoes({ limite: 1000 })).toEqual(await arquivo.listarVotacoes({ limite: 1000 }));
    for (const v of votacoes) {
      expect(await supabase.buscarVotacao(v.casa, v.idCasa)).toEqual(await arquivo.buscarVotacao(v.casa, v.idCasa));
    }

    const colunasVotacaoSite =
      'id, casa, id_casa, data, data_hora, descricao, resultado, secreta, nominal, proposicao_sigla, proposicao_numero, proposicao_ano, proposicao_ementa, proposicao_url, placar_sim, placar_nao, placar_abstencao, url_fonte';
    expect(rede.consultas.some((sql) => sql.startsWith(`select ${COLUNAS.parlamentar.split(',').join(', ')} from public.parlamentar`))).toBe(true);
    expect(rede.consultas.some((sql) => sql.startsWith(`select ${colunasVotacaoSite} from public.votacao`))).toBe(true);
    expect(
      rede.consultas.some((sql) => sql.startsWith('select votacao_id, categoria, valor_original, motivo, partido, uf from public.voto')),
    ).toBe(true);
    expect(rede.consultas.some((sql) => sql.startsWith('select votacao_id, categoria from public.voto'))).toBe(true);
    expect(rede.consultas.some((sql) => sql.startsWith('select parlamentar_id, categoria, partido, uf from public.voto'))).toBe(true);
  });

  it('falha com erro de coluna do Postgres se uma coluna em select= não existir na migração', async () => {
    const rede = postgrestNoPglite(db);
    await expect(
      rede.fetch(`${URL_DO_PROJETO}/rest/v1/parlamentar?select=id,coluna_inexistente&order=id.asc&limit=10`),
    ).rejects.toThrow(/column "coluna_inexistente" does not exist/);
  });
});
