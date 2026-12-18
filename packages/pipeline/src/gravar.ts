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

export interface OpcoesUpsert<K extends string> {
  /** Colunas da cláusula `on conflict (...)` (automaticamente excluídas do `do update set`). */
  conflito: readonly [K, ...K[]];
  /** Colunas imutáveis da tabela (excluídas do `do update set` além das de conflito). */
  imutaveis?: readonly K[];
  /** Atribuições extras no `do update set` (ex.: `atualizado_em: 'now()'`, `coletado_em: 'now()'`). */
  extras?: Readonly<Record<string, string>>;
  /** Condição da cláusula `where` do `do update` (sem a palavra-chave `where`). */
  onde?: string;
  /**
   * Nome qualificado da tabela (ex.: `'public.votacao'`) para incluir automaticamente a guarda
   * `(tabela.col1, ...) is distinct from (excluded.col1, ...)` sobre todas as colunas mutáveis.
   */
  soSeMudou?: string;
  /** Expressão da cláusula `returning` (sem a palavra-chave `returning`). */
  retornando?: string;
}

/**
 * Gera a cláusula `on conflict (...) do update set ...` a partir do mapa tipado de colunas,
 * derivando `col = excluded.col` para toda coluna que não seja de conflito nem imutável.
 */
export function sqlUpsert<T extends Record<string, TipoColunaPg>>(
  colunas: T,
  opcoes: OpcoesUpsert<keyof T & string>,
): string {
  const excluidas = new Set<string>([...opcoes.conflito, ...(opcoes.imutaveis ?? [])]);
  for (const col of excluidas) {
    if (!(col in colunas)) {
      throw new Error(`sqlUpsert: coluna desconhecida "${col}"`);
    }
  }
  const mutaveis = Object.keys(colunas).filter((col) => !excluidas.has(col));
  const atribuicoes = mutaveis.map((col) => `${col} = excluded.${col}`);
  if (opcoes.extras) {
    for (const [col, expr] of Object.entries(opcoes.extras)) {
      atribuicoes.push(`${col} = ${expr}`);
    }
  }
  if (atribuicoes.length === 0) {
    throw new Error('sqlUpsert requer ao menos uma coluna atualizável ou atribuição extra.');
  }
  const partes = [`on conflict (${opcoes.conflito.join(', ')}) do update set ${atribuicoes.join(', ')}`];
  const condicoes: string[] = [];
  if (opcoes.onde) condicoes.push(opcoes.soSeMudou ? `(${opcoes.onde})` : opcoes.onde);
  if (opcoes.soSeMudou) {
    if (mutaveis.length === 0) {
      throw new Error('sqlUpsert com soSeMudou requer ao menos uma coluna mutável.');
    }
    const atuais = mutaveis.map((col) => `${opcoes.soSeMudou}.${col}`).join(', ');
    const novos = mutaveis.map((col) => `excluded.${col}`).join(', ');
    condicoes.push(`(${atuais}) is distinct from (${novos})`);
  }
  if (condicoes.length > 0) partes.push(`where ${condicoes.join(' and ')}`);
  if (opcoes.retornando) partes.push(`returning ${opcoes.retornando}`);
  return partes.join(' ');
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

const ATUALIZA_PARLAMENTAR = sqlUpsert(COLUNAS_PARLAMENTAR, {
  conflito: ['id'],
  imutaveis: ['casa', 'id_casa'],
  extras: { atualizado_em: 'now()' },
  onde: 'excluded.referencia_data >= public.parlamentar.referencia_data',
  soSeMudou: 'public.parlamentar',
});

const ATUALIZA_VOTACAO = sqlUpsert(COLUNAS_VOTACAO, {
  conflito: ['id'],
  imutaveis: ['casa', 'id_casa'],
  extras: { coletado_em: 'now()' },
  onde: 'excluded.nominal or not public.votacao.nominal',
  soSeMudou: 'public.votacao',
  retornando: '(xmax = 0) as nova',
});

const ATUALIZA_VOTO = sqlUpsert(COLUNAS_VOTO, {
  conflito: ['votacao_id', 'parlamentar_id'],
  soSeMudou: 'public.voto',
});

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
