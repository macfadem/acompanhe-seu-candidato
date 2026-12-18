/**
 * O que o site lê. O modelo é o mesmo do pipeline (packages/pipeline/src/tipos.ts):
 * o app não reinterpreta votos, só mostra o que a coleta normalizou.
 */
import type { Casa, Parlamentar, Voto } from '@acompanhe/pipeline/tipos';
import type { IdTema, OUTROS_ASSUNTOS, TipoDeVotacao } from '@acompanhe/pipeline/classificacao';
import type { ColetaLida } from './formato';

export type Votacao = ColetaLida['votacoes'][number];
export type { Casa, Parlamentar, Voto };

export const CASAS = ['camara', 'senado'] as const satisfies readonly Casa[];

export function ehCasa(valor: string): valor is Casa {
  return (CASAS as readonly string[]).includes(valor);
}

/** Um voto do parlamentar junto com a votação a que pertence. */
export interface VotoNaVotacao {
  votacao: Votacao;
  voto: Voto;
}

export interface PaginaDeVotos {
  /** Mais recentes primeiro. */
  itens: VotoNaVotacao[];
  /** Quantos votos o parlamentar tem no total, além dos desta página. */
  total: number;
}

/** Um voto junto com quem votou (na página da votação). */
export interface VotoComParlamentar {
  voto: Omit<Voto, 'valorOriginal' | 'motivo'>;
  parlamentar: Parlamentar;
}

export interface DetalheDaVotacao {
  votacao: Votacao;
  /** Em ordem alfabética do nome. */
  votos: VotoComParlamentar[];
  /**
   * Todas as votações da mesma proposição na mesma casa (inclusive esta), da mais antiga para a
   * mais recente: urgência, texto, destaques, redação final. Vazia quando não há proposição.
   */
  daMesmaProposicao: Votacao[];
}

/**
 * Filtros da lista de votações. As regras de tipo e de tema são as de
 * `@acompanhe/pipeline/classificacao`, iguais para todas as fontes de dados.
 */
export interface FiltroDeVotacoes {
  casa?: Casa;
  /** Sem esta opção, todos os tipos. */
  tipos?: readonly TipoDeVotacao[];
  /** Um tema, ou `outros` para as votações sem tema reconhecido. */
  tema?: IdTema | typeof OUTROS_ASSUNTOS;
  /** Número ou palavras da proposição, da ementa ou da descrição; sem diferenciar acento e maiúscula. */
  busca?: string;
}

/** Uma votação da casa do parlamentar e o registro dele nela (`null` = a fonte não traz registro). */
export interface RegistroNaVotacao {
  votacao: Votacao;
  voto: Voto | null;
}

/** Uma votação da casa do parlamentar e apenas a categoria do registro dele nela (`null` = sem registro). */
export interface RegistroResumidoNaVotacao {
  votacao: Votacao;
  voto: Pick<Voto, 'categoria'> | null;
}

export interface PaginaDeVotacoes {
  /** Mais recentes primeiro. */
  itens: Votacao[];
  total: number;
  /**
   * Total de votações que casam com os demais filtros (casa, tema, busca) ignorando `tipos`.
   * Preenchido apenas quando `contarSemTipos: true` é passado a `listarVotacoes`.
   */
  totalSemTipos?: number;
}

/** De onde vieram os dados — o site mostra isso para quem lê. */
export type OrigemDosDados =
  | { tipo: 'exemplo' }
  | { tipo: 'arquivo'; caminho: string; geradoEm: string | null; intervalo: { de: string; ate: string } | null }
  | { tipo: 'supabase'; url: string };

/**
 * Porta de leitura do site. Há duas implementações: a do arquivo da coleta (desenvolvimento e dados
 * de exemplo) e a do Supabase (`supabase.ts`), que lê o banco só com a chave publicável.
 */
export interface FonteDeDados {
  readonly origem: OrigemDosDados;
  /** Câmara primeiro; dentro de cada casa, em ordem alfabética. */
  listarParlamentares(): Promise<Parlamentar[]>;
  buscarParlamentar(casa: Casa, idCasa: string): Promise<Parlamentar | null>;
  votosDoParlamentar(parlamentarId: string, opcoes?: { limite?: number }): Promise<PaginaDeVotos>;
  /**
   * Todas as votações **nominais** da casa do parlamentar, da mais antiga para a mais recente, com o
   * registro dele. As simbólicas ficam de fora: nelas a fonte não registra o voto de ninguém.
   */
  registrosDoParlamentar(parlamentarId: string): Promise<RegistroNaVotacao[]>;
  /**
   * Como `registrosDoParlamentar`, mas devolve apenas a categoria do voto (usado na comparação lado
   * a lado, sem transferir colunas extras do banco).
   */
  registrosResumidosDoParlamentar(parlamentarId: string): Promise<RegistroResumidoNaVotacao[]>;
  /** Mais recentes primeiro; `deslocamento` pula as primeiras (paginação). */
  listarVotacoes(
    opcoes?: FiltroDeVotacoes & { limite?: number; deslocamento?: number; contarSemTipos?: boolean },
  ): Promise<PaginaDeVotacoes>;
  buscarResumoVotacao(casa: Casa, idCasa: string): Promise<Votacao | null>;
  buscarVotacao(casa: Casa, idCasa: string): Promise<DetalheDaVotacao | null>;
}
