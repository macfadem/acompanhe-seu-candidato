import { type LinhaParlamentar, type LinhaVotacao, type LinhaVoto, paraLinhasBanco } from './linhas.js';
import type { Coleta } from './tipos.js';
import { emTransacao } from './transacao.js';

/**
 * O mínimo que a gravação precisa de uma conexão Postgres. Serve tanto para o
 * PGlite (testes) quanto para um driver de verdade (ex.: `pg`) — a escolha do
 * driver é uma decisão em aberto. A conexão precisa ser única (não um pool),
 * para que BEGIN/COMMIT valham para todas as consultas.
 */
export interface ConexaoSql {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface ResultadoGravacao {
  parlamentares: number;
  votacoesNovas: number;
  votacoesAtualizadas: number;
  /** Já estavam no banco com votos individuais e vieram sem (ex.: 404 passageiro): mantidas. */
  votacoesMantidas: number;
  votos: number;
}

type Linha = Record<string, unknown>;

export type TipoColunaPg = 'text' | 'smallint' | 'integer' | 'boolean' | 'date' | 'timestamp' | 'timestamptz';

/** Limite padrão por lote: mantém memória e tempo de cada comando bem abaixo do statement_timeout. */
export const TAMANHO_LOTE_PADRAO = 50_000;

function lotes<T>(itens: readonly T[], tamanho: number): T[][] {
  const resultado: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) resultado.push(itens.slice(i, i + tamanho));
  return resultado;
}

/** Monta `insert ... select * from unnest($1::tipo1[], ...)` com um parâmetro de array por coluna. */
function sqlUnnest(tabela: string, colunas: ReadonlyArray<readonly [string, TipoColunaPg]>, sufixo: string): string {
  const nomes = colunas.map(([nome]) => nome);
  const argumentos = colunas.map(([, tipo], i) => `$${i + 1}::${tipo}[]`);
  const base = `insert into public.${tabela} (${nomes.join(', ')}) select * from unnest(${argumentos.join(', ')})`;
  return sufixo ? `${base} ${sufixo}` : base;
}

export async function emLotes<T extends Linha>(
  db: ConexaoSql,
  tabela: string,
  colunas: Record<keyof T & string, TipoColunaPg>,
  linhas: readonly T[],
  sufixo: string,
  tamanhoLote = TAMANHO_LOTE_PADRAO,
): Promise<unknown[]> {
  if (linhas.length === 0) return [];
  const entradas = Object.entries(colunas) as Array<[keyof T & string, TipoColunaPg]>;
  if (entradas.length === 0) return [];
  const tamanho = Math.max(1, Math.floor(tamanhoLote));
  const sql = sqlUnnest(tabela, entradas, sufixo);
  const retornadas: unknown[] = [];
  for (const lote of lotes(linhas, tamanho)) {
    const params = entradas.map(([nome]) => lote.map((linha) => linha[nome] ?? null));
    const { rows } = await db.query(sql, params);
    retornadas.push(...rows);
  }
  return retornadas;
}

const COLUNAS_PARLAMENTAR: Record<keyof LinhaParlamentar, TipoColunaPg> = {
  id: 'text',
  casa: 'text',
  id_casa: 'text',
  nome: 'text',
  partido: 'text',
  uf: 'text',
  referencia_data: 'date',
};

const COLUNAS_VOTACAO: Record<keyof LinhaVotacao, TipoColunaPg> = {
  id: 'text',
  casa: 'text',
  id_casa: 'text',
  data: 'date',
  data_hora: 'timestamp',
  orgao: 'text',
  descricao: 'text',
  resultado: 'text',
  secreta: 'boolean',
  nominal: 'boolean',
  proposicao_sigla: 'text',
  proposicao_numero: 'text',
  proposicao_ano: 'integer',
  proposicao_ementa: 'text',
  proposicao_id_casa: 'text',
  proposicao_url: 'text',
  placar_sim: 'integer',
  placar_nao: 'integer',
  placar_abstencao: 'integer',
  url_fonte: 'text',
  url_api: 'text',
};

const COLUNAS_VOTO: Record<keyof LinhaVoto, TipoColunaPg> = {
  votacao_id: 'text',
  parlamentar_id: 'text',
  categoria: 'text',
  valor_original: 'text',
  motivo: 'text',
  partido: 'text',
  uf: 'text',
};

const ATUALIZA_PARLAMENTAR = `
  on conflict (id) do update set
    nome = excluded.nome,
    partido = excluded.partido,
    uf = excluded.uf,
    referencia_data = excluded.referencia_data,
    atualizado_em = now()
  where excluded.referencia_data >= public.parlamentar.referencia_data
    and (public.parlamentar.nome, public.parlamentar.partido, public.parlamentar.uf, public.parlamentar.referencia_data)
      is distinct from (excluded.nome, excluded.partido, excluded.uf, excluded.referencia_data)`;

const ATUALIZA_VOTACAO = `
  on conflict (id) do update set
    data = excluded.data,
    data_hora = excluded.data_hora,
    orgao = excluded.orgao,
    descricao = excluded.descricao,
    resultado = excluded.resultado,
    secreta = excluded.secreta,
    nominal = excluded.nominal,
    proposicao_sigla = excluded.proposicao_sigla,
    proposicao_numero = excluded.proposicao_numero,
    proposicao_ano = excluded.proposicao_ano,
    proposicao_ementa = excluded.proposicao_ementa,
    proposicao_id_casa = excluded.proposicao_id_casa,
    proposicao_url = excluded.proposicao_url,
    placar_sim = excluded.placar_sim,
    placar_nao = excluded.placar_nao,
    placar_abstencao = excluded.placar_abstencao,
    url_fonte = excluded.url_fonte,
    url_api = excluded.url_api,
    coletado_em = now()
  where (excluded.nominal or not public.votacao.nominal)
    and (
      public.votacao.data,
      public.votacao.data_hora,
      public.votacao.orgao,
      public.votacao.descricao,
      public.votacao.resultado,
      public.votacao.secreta,
      public.votacao.nominal,
      public.votacao.proposicao_sigla,
      public.votacao.proposicao_numero,
      public.votacao.proposicao_ano,
      public.votacao.proposicao_ementa,
      public.votacao.proposicao_id_casa,
      public.votacao.proposicao_url,
      public.votacao.placar_sim,
      public.votacao.placar_nao,
      public.votacao.placar_abstencao,
      public.votacao.url_fonte,
      public.votacao.url_api
    ) is distinct from (
      excluded.data,
      excluded.data_hora,
      excluded.orgao,
      excluded.descricao,
      excluded.resultado,
      excluded.secreta,
      excluded.nominal,
      excluded.proposicao_sigla,
      excluded.proposicao_numero,
      excluded.proposicao_ano,
      excluded.proposicao_ementa,
      excluded.proposicao_id_casa,
      excluded.proposicao_url,
      excluded.placar_sim,
      excluded.placar_nao,
      excluded.placar_abstencao,
      excluded.url_fonte,
      excluded.url_api
    )
  returning (xmax = 0) as nova`;

const ATUALIZA_VOTO = `
  on conflict (votacao_id, parlamentar_id) do update set
    categoria = excluded.categoria,
    valor_original = excluded.valor_original,
    motivo = excluded.motivo,
    partido = excluded.partido,
    uf = excluded.uf
  where (public.voto.categoria, public.voto.valor_original, public.voto.motivo, public.voto.partido, public.voto.uf)
    is distinct from (excluded.categoria, excluded.valor_original, excluded.motivo, excluded.partido, excluded.uf)`;

const SQL_REMOVER_VOTOS_AUSENTES = `
  delete from public.voto v
  where v.votacao_id = any($1::text[])
    and not exists (
      select 1
      from unnest($2::text[], $3::text[]) as novos(votacao_id, parlamentar_id)
      where novos.votacao_id = v.votacao_id
        and novos.parlamentar_id = v.parlamentar_id
    )`;

/**
 * Remove apenas votos que deixaram de existir nas votações nominais recebidas.
 * Agrupa por votacao_id ao dividir em lotes para manter todos os votos de uma mesma
 * votação no mesmo comando DELETE.
 */
async function removerVotosAusentes(
  db: ConexaoSql,
  nominais: ReadonlySet<string>,
  votosNovos: readonly LinhaVoto[],
  tamanhoLote: number,
): Promise<void> {
  if (nominais.size === 0) return;
  const tamanho = Math.max(1, Math.floor(tamanhoLote));
  const votosPorVotacao = new Map<string, LinhaVoto[]>();
  for (const id of nominais) votosPorVotacao.set(id, []);
  for (const voto of votosNovos) votosPorVotacao.get(voto.votacao_id)?.push(voto);

  let loteVotacoes: string[] = [];
  let loteVotoVotacoes: string[] = [];
  let loteParlamentares: string[] = [];

  const executarLote = async (): Promise<void> => {
    if (loteVotacoes.length === 0) return;
    await db.query(SQL_REMOVER_VOTOS_AUSENTES, [loteVotacoes, loteVotoVotacoes, loteParlamentares]);
    loteVotacoes = [];
    loteVotoVotacoes = [];
    loteParlamentares = [];
  };

  for (const [votacaoId, votos] of votosPorVotacao) {
    if (loteVotacoes.length > 0 && (loteVotacoes.length >= tamanho || loteParlamentares.length + votos.length > tamanho)) {
      await executarLote();
    }
    loteVotacoes.push(votacaoId);
    for (const voto of votos) {
      loteVotoVotacoes.push(voto.votacao_id);
      loteParlamentares.push(voto.parlamentar_id);
    }
  }
  await executarLote();
}

async function contarVotacoesMantidas(db: ConexaoSql, naoNominais: readonly string[], tamanhoLote: number): Promise<number> {
  if (naoNominais.length === 0) return 0;
  const tamanho = Math.max(1, Math.floor(tamanhoLote));
  let total = 0;
  for (const lote of lotes(naoNominais, tamanho)) {
    const { rows } = await db.query('select count(*)::int as n from public.votacao where id = any($1::text[]) and nominal', [lote]);
    total += (rows[0] as { n: number } | undefined)?.n ?? 0;
  }
  return total;
}

/**
 * Grava uma coleta numa única transação (tudo ou nada) e pode ser repetida sem duplicar nem reescrever dados iguais:
 * - parlamentar: atualiza nome/partido/UF/referência só com dado de data igual ou mais recente e diferente;
 * - votação: atualiza só se mudou, e nunca rebaixa uma votação com votos individuais para "sem votos";
 * - voto: aplica diff upsert por (votacao_id, parlamentar_id) e remove só pares ausentes nas votações nominais recebidas.
 */
export async function gravarColeta(
  db: ConexaoSql,
  coleta: Coleta,
  opcoes: { tamanhoLote?: number } = {},
): Promise<ResultadoGravacao> {
  const tamanhoLote = opcoes.tamanhoLote ?? TAMANHO_LOTE_PADRAO;
  const linhas = paraLinhasBanco(coleta);
  const nominais = new Set(coleta.votacoes.filter((v) => v.nominal).map((v) => v.id));
  const naoNominais = linhas.votacao.filter((v) => !v.nominal).map((v) => v.id);
  const votosNovos = linhas.voto.filter((v) => nominais.has(v.votacao_id));

  return emTransacao(db, async () => {
    await emLotes(db, 'parlamentar', COLUNAS_PARLAMENTAR, linhas.parlamentar, ATUALIZA_PARLAMENTAR, tamanhoLote);
    const retorno = (await emLotes(db, 'votacao', COLUNAS_VOTACAO, linhas.votacao, ATUALIZA_VOTACAO, tamanhoLote)) as Array<{
      nova: boolean;
    }>;
    const votacoesMantidas = await contarVotacoesMantidas(db, naoNominais, tamanhoLote);
    await removerVotosAusentes(db, nominais, votosNovos, tamanhoLote);
    await emLotes(db, 'voto', COLUNAS_VOTO, votosNovos, ATUALIZA_VOTO, tamanhoLote);

    const novas = retorno.filter((r) => r.nova).length;
    return {
      parlamentares: linhas.parlamentar.length,
      votacoesNovas: novas,
      votacoesAtualizadas: retorno.length - novas,
      votacoesMantidas,
      votos: votosNovos.length,
    };
  });
}
