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
  where excluded.referencia_data >= public.parlamentar.referencia_data`;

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
  where excluded.nominal or not public.votacao.nominal
  returning (xmax = 0) as nova`;

/**
 * Grava uma coleta numa única transação (tudo ou nada) e pode ser repetida sem duplicar nada:
 * - parlamentar: atualiza nome/partido/UF só com dado de data igual ou mais recente;
 * - votação: atualiza, mas nunca rebaixa uma votação com votos individuais para "sem votos";
 * - voto: substitui os votos de cada votação nominal recebida (correções da fonte entram).
 */
export async function gravarColeta(
  db: ConexaoSql,
  coleta: Coleta,
  opcoes: { tamanhoLote?: number } = {},
): Promise<ResultadoGravacao> {
  const tamanhoLote = opcoes.tamanhoLote ?? TAMANHO_LOTE_PADRAO;
  const linhas = paraLinhasBanco(coleta);
  const nominais = new Set(coleta.votacoes.filter((v) => v.nominal).map((v) => v.id));
  const votosNovos = linhas.voto.filter((v) => nominais.has(v.votacao_id));

  return emTransacao(db, async () => {
    await emLotes(db, 'parlamentar', COLUNAS_PARLAMENTAR, linhas.parlamentar, ATUALIZA_PARLAMENTAR, tamanhoLote);
    const retorno = (await emLotes(db, 'votacao', COLUNAS_VOTACAO, linhas.votacao, ATUALIZA_VOTACAO, tamanhoLote)) as Array<{
      nova: boolean;
    }>;
    if (nominais.size > 0) {
      await db.query('delete from public.voto where votacao_id = any($1::text[])', [[...nominais]]);
    }
    await emLotes(db, 'voto', COLUNAS_VOTO, votosNovos, '', tamanhoLote);

    const novas = retorno.filter((r) => r.nova).length;
    return {
      parlamentares: linhas.parlamentar.length,
      votacoesNovas: novas,
      votacoesAtualizadas: retorno.length - novas,
      votacoesMantidas: linhas.votacao.length - retorno.length,
      votos: votosNovos.length,
    };
  });
}
