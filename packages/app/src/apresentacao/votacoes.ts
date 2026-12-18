/**
 * Como o site apresenta as votações: o tipo (o que estava em votação), os temas, a conta por
 * partido e os filtros da página do Congresso. As regras de tipo e tema vêm de
 * `@acompanhe/pipeline/classificacao` e são as mesmas para todas as votações.
 */
import {
  ehIdTema,
  OUTROS_ASSUNTOS,
  TEMAS,
  temasDaVotacao,
  tipoDaVotacao,
  type IdTema,
  type TipoDeVotacao,
} from '@acompanhe/pipeline/classificacao';
import type { Casa, CategoriaVoto, Voto } from '@acompanhe/pipeline/tipos';
import { MINIMO_DA_BUSCA_DE_VOTACOES, paraBusca } from '@/fontes/coleta';
import { ehCasa, type Votacao } from '@/fontes/modelo';

export { MINIMO_DA_BUSCA_DE_VOTACOES, OUTROS_ASSUNTOS, TEMAS, temasDaVotacao, tipoDaVotacao };
export type { IdTema, TipoDeVotacao };

export const ROTULO_TIPO = {
  decisao: 'Decide a proposta',
  autoridade: 'Escolha de autoridade',
  procedimento: 'Pedido ou procedimento',
} as const satisfies Record<TipoDeVotacao, string>;

export const EXPLICACAO_TIPO = {
  decisao:
    'Votação sobre o conteúdo da proposta: o texto principal, um substitutivo, uma emenda, um destaque, um turno de PEC ou a admissibilidade de uma medida provisória.',
  autoridade: 'Votação que aprova ou rejeita uma pessoa indicada para um cargo, como embaixador ou ministro do TCU.',
  procedimento:
    'Votação de um pedido ou de um passo do processo, não do conteúdo: urgência, adiamento, retirada de pauta, preferência, recurso, redação final ou emenda de redação.',
} as const satisfies Record<TipoDeVotacao, string>;

/** O que a página do Congresso mostra quando ninguém escolheu "tudo". */
export const TIPOS_PADRAO: readonly TipoDeVotacao[] = ['decisao', 'autoridade'];

const NOMES = new Map<string, string>(TEMAS.map((t) => [t.id, t.nome]));

export function nomeDoTema(id: IdTema | typeof OUTROS_ASSUNTOS): string {
  return id === OUTROS_ASSUNTOS ? 'Outros assuntos' : (NOMES.get(id) ?? id);
}

/** Uma palavra da lista de temas, para gente ler: "hospita*" → "hospita…"; "^denomina*" → "denomina… (só no começo da ementa)". */
export function descreverPalavra(palavra: string): string {
  const noComeco = palavra.startsWith('^');
  const texto = palavra.slice(noComeco ? 1 : 0).replace(/\*$/, '…');
  return noComeco ? `${texto} (só no começo da ementa)` : texto;
}

/** Todas as colunas da conta por partido. */
export const COLUNAS_POR_PARTIDO = ['sim', 'nao', 'abstencaoOuObstrucao', 'secreto', 'naoVotou', 'outros'] as const;
export type ColunaPorPartido = (typeof COLUNAS_POR_PARTIDO)[number];

/** As colunas que a tabela mostra: na votação secreta, só a participação é pública. */
export function colunasDaVotacao(votacao: Pick<Votacao, 'secreta'>): readonly ColunaPorPartido[] {
  return votacao.secreta ? ['secreto', 'naoVotou', 'outros'] : ['sim', 'nao', 'abstencaoOuObstrucao', 'naoVotou', 'outros'];
}

export const ROTULO_COLUNA = {
  sim: 'Sim',
  nao: 'Não',
  abstencaoOuObstrucao: 'Abstenção ou obstrução',
  secreto: 'Votou (secreta)',
  naoVotou: 'Não votou',
  outros: 'Outros',
} as const satisfies Record<ColunaPorPartido, string>;

/** Ausência, licença, presença sem voto e "não compareceu" contam como "não votou"; quem presidia e código não mapeado, como "outros". */
const COLUNA_DA_CATEGORIA = {
  sim: 'sim',
  nao: 'nao',
  abstencao: 'abstencaoOuObstrucao',
  obstrucao: 'abstencaoOuObstrucao',
  ausente_justificado: 'naoVotou',
  licenca: 'naoVotou',
  presente_sem_voto: 'naoVotou',
  nao_compareceu: 'naoVotou',
  presidente: 'outros',
  secreto: 'secreto',
  outro: 'outros',
} as const satisfies Record<CategoriaVoto, ColunaPorPartido>;

export interface LinhaDoPartido extends Record<ColunaPorPartido, number> {
  /** Sigla na data da votação; "Sem partido informado" quando a fonte não traz. */
  partido: string;
  total: number;
}

/**
 * Quantos registros de cada partido caíram em cada coluna, com o partido de cada um **na data da
 * votação**. Partidos em ordem do número de registros (maior primeiro), empate em ordem alfabética.
 */
export function votosPorPartido(votos: readonly { voto: Pick<Voto, 'categoria' | 'partido'> }[]): LinhaDoPartido[] {
  const linhas = new Map<string, LinhaDoPartido>();
  for (const { voto } of votos) {
    const partido = voto.partido ?? 'Sem partido informado';
    const linha = linhas.get(partido) ?? { partido, sim: 0, nao: 0, abstencaoOuObstrucao: 0, secreto: 0, naoVotou: 0, outros: 0, total: 0 };
    linha[COLUNA_DA_CATEGORIA[voto.categoria]] += 1;
    linha.total += 1;
    linhas.set(partido, linha);
  }
  return [...linhas.values()].sort((a, b) => b.total - a.total || a.partido.localeCompare(b.partido, 'pt-BR'));
}

// Filtros da página do Congresso ---------------------------------------------------------------

export type Mostrar = 'decisoes' | 'tudo';

export interface FiltrosDoCongresso {
  casa: Casa | null;
  tema: IdTema | typeof OUTROS_ASSUNTOS | null;
  mostrar: Mostrar;
  busca: string;
  pagina: number;
}

type Parametros = Record<string, string | string[] | undefined>;

const primeiro = (valor: string | string[] | undefined): string => (Array.isArray(valor) ? (valor[0] ?? '') : (valor ?? '')).trim();

/** Lê os filtros do endereço. Valor desconhecido vira o padrão, nunca erro. */
export function lerFiltrosDoCongresso(parametros: Parametros): FiltrosDoCongresso {
  const casa = primeiro(parametros.casa);
  const tema = primeiro(parametros.tema);
  const pagina = Number(primeiro(parametros.pagina));
  return {
    casa: ehCasa(casa) ? casa : null,
    tema: tema === OUTROS_ASSUNTOS || ehIdTema(tema) ? tema : null,
    mostrar: primeiro(parametros.mostrar) === 'tudo' ? 'tudo' : 'decisoes',
    busca: primeiro(parametros.q).slice(0, 80),
    pagina: Number.isInteger(pagina) && pagina >= 1 && pagina <= 10_000 ? pagina : 1,
  };
}

/** Endereço da página do Congresso com estes filtros (só os que não são o padrão). */
export function caminhoDoCongresso(filtros: Partial<FiltrosDoCongresso>): string {
  const params = new URLSearchParams();
  if (filtros.busca) params.set('q', filtros.busca);
  if (filtros.casa) params.set('casa', filtros.casa);
  if (filtros.tema) params.set('tema', filtros.tema);
  if (filtros.mostrar === 'tudo') params.set('mostrar', 'tudo');
  if (filtros.pagina && filtros.pagina > 1) params.set('pagina', String(filtros.pagina));
  const query = params.toString();
  return query ? `/congresso?${query}` : '/congresso';
}

export const ERRO_MINIMO_DA_BUSCA_DE_VOTACOES = `Digite pelo menos ${MINIMO_DA_BUSCA_DE_VOTACOES} letras ou números para filtrar por texto.`;

/**
 * Valida a busca de votações contra `MINIMO_DA_BUSCA_DE_VOTACOES` usando a mesma normalização
 * de `coleta.ts`. Campo vazio é válido (a busca é opcional); retorna mensagem só quando há texto
 * digitado com menos de 2 letras ou números.
 */
export function erroDaBuscaDeVotacoes(busca: string): string | undefined {
  if (busca.trim() === '') return undefined;
  const letras = paraBusca(busca).replace(/ /g, '').length;
  return letras < MINIMO_DA_BUSCA_DE_VOTACOES ? ERRO_MINIMO_DA_BUSCA_DE_VOTACOES : undefined;
}

export function temFiltro(filtros: FiltrosDoCongresso): boolean {
  const buscaAtiva = filtros.busca !== '' && !erroDaBuscaDeVotacoes(filtros.busca);
  return filtros.casa !== null || filtros.tema !== null || filtros.mostrar === 'tudo' || buscaAtiva;
}

// Datas e horas ---------------------------------------------------------------------------------

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'] as const;

/** "2026-12-02" → "quarta-feira". Conta em UTC a partir do texto, sem depender do fuso do servidor. */
export function diaDaSemana(data: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!m) throw new Error(`data fora do formato AAAA-MM-DD: ${data}`);
  return DIAS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()] ?? '';
}

/** "2026-12-02T21:56:10" → "21:56"; sem hora na fonte → null. A hora já vem no horário de Brasília. */
export function horaDaVotacao(votacao: Pick<Votacao, 'dataHora'>): string | null {
  const m = /T(\d{2}):(\d{2})/.exec(votacao.dataHora ?? '');
  return m ? `${m[1]}:${m[2]}` : null;
}

/** Como a votação foi decidida, em poucas palavras, para listas. */
export function formaDaVotacao(votacao: Pick<Votacao, 'nominal' | 'secreta'>): string | null {
  if (votacao.secreta) return 'votação secreta';
  if (!votacao.nominal) return 'votação simbólica';
  return null;
}
