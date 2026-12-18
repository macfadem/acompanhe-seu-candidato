/**
 * Fonte de dados do Supabase. O site só lê, pela Data API (PostgREST) e com a chave publicável
 * (papel `anon`): quem decide o que é público é o RLS + os GRANTs das migrações. Nenhuma chave
 * secreta (`sb_secret_…` ou JWT `service_role`) é aceita aqui, nem por engano.
 *
 * Como lê: parlamentares e votações (alguns milhares de linhas) ficam em memória por alguns
 * minutos e passam pelas mesmas regras de validação, tipo e tema da fonte do arquivo
 * (`criarFonteDaColeta`). Os votos, que são a maior tabela, vêm sob demanda — os de um
 * parlamentar ou os de uma votação — com cache LRU limitado, revalidação em segundo plano (SWR)
 * e coalescência de requisições simultâneas.
 */
import { lerTextoLimitado, MAX_BYTES_PADRAO } from '@acompanhe/pipeline/http';
import {
  COLUNAS,
  LinhaParlamentar,
  LinhaVotacao,
  LinhaVoto,
  type OpcoesValidacaoVotacao,
  parlamentarDaLinha,
  parlamentaresDasLinhas,
  votacaoDaLinha,
  votacoesDasLinhas,
  votoDaLinha,
  votosDasLinhas,
} from '@acompanhe/pipeline/linhas';
import { z } from 'zod';
import {
  compararMaisRecentePrimeiro,
  compararVotacoes,
  criarFonteDaColeta,
  type CacheDerivadoDeVotacoes,
} from './coleta';
import { ehLinkHttp, link, type ColetaLida } from './formato';
import type {
  Casa,
  DetalheDaVotacao,
  FonteDeDados,
  OrigemDosDados,
  PaginaDeVotos,
  RegistroNaVotacao,
  VotoComParlamentar,
  VotoNaVotacao,
} from './modelo';

type Ambiente = Readonly<Record<string, string | undefined>>;

export interface ConfiguracaoDoSupabase {
  /** Só a origem (esquema + host), sem caminho: `https://<ref>.supabase.co`. */
  url: string;
  chave: string;
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Reconhece o erro esperado do Next.js quando `after()` é chamado fora de um escopo de requisição
 * (por exemplo, em testes unitários ou scripts fora do servidor HTTP).
 */
export function ehErroForaDeEscopoDeRequisicao(erro: unknown): boolean {
  const mensagem = erro instanceof Error ? erro.message : typeof erro === 'string' ? erro : '';
  const normalizada = mensagem.toLowerCase();
  return (
    normalizada.includes('outside a request scope') ||
    normalizada.includes('outside request scope') ||
    normalizada.includes('next-dynamic-api-wrong-context')
  );
}

/** O papel que um JWT legado declara (`anon`, `service_role`…); null se não for um JWT legível. */
function papelDoJwt(chave: string): string | null {
  const partes = chave.split('.');
  const payload = partes[1];
  if (partes.length !== 3 || payload === undefined) return null;
  try {
    const carga = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { role?: unknown };
    return typeof carga.role === 'string' ? carga.role : null;
  } catch {
    return null;
  }
}

/**
 * Lê `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY`. Nenhuma das duas → `null` (o site usa outra fonte).
 * Só uma → erro. Chave secreta → erro. As mensagens nunca repetem a chave.
 */
export function configuracaoDoSupabase(ambiente: Ambiente): ConfiguracaoDoSupabase | null {
  const url = ambiente.SUPABASE_URL?.trim() ?? '';
  const chave = ambiente.SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
  if (!url && !chave) return null;
  if (!url || !chave) throw new Error('Supabase: defina SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY juntas (falta uma delas).');

  let origem: URL;
  try {
    origem = new URL(url);
  } catch {
    throw new Error('SUPABASE_URL não é um endereço válido (ex.: https://<projeto>.supabase.co).');
  }
  if (origem.protocol !== 'https:' && !(origem.protocol === 'http:' && LOCAL.has(origem.hostname))) {
    throw new Error('SUPABASE_URL precisa ser https (http só em localhost).');
  }
  if (chave.startsWith('sb_secret_') || papelDoJwt(chave) === 'service_role') {
    throw new Error(
      'SUPABASE_PUBLISHABLE_KEY recebeu uma chave secreta (service_role / sb_secret_…). ' +
        'O site só usa a chave publicável (sb_publishable_…); a secreta nunca sai dos jobs.',
    );
  }
  return { url: origem.origin, chave };
}

// Linhas das tabelas (supabase/migrations) ---------------------------------------------------

export const linhaVotacao = LinhaVotacao.safeExtend({
  proposicao_url: link.nullable(),
  url_fonte: link,
});

export const opcoesValidacaoVotacao: OpcoesValidacaoVotacao = { validarLink: ehLinkHttp };

const linhasParlamentar = z.array(LinhaParlamentar);
const linhasVotacao = z.array(linhaVotacao);
const linhasVoto = z.array(LinhaVoto);

type Tabela = keyof typeof COLUNAS;
type Parlamentar = ColetaLida['parlamentares'][number];
type Votacao = ColetaLida['votacoes'][number];
type Voto = ColetaLida['votos'][number];

// Leitura ----------------------------------------------------------------------------------------

export interface OpcoesDoSupabase {
  /** Para os testes: troca a rede e o relógio. */
  fetch?: typeof fetch;
  agora?: () => number;
  /** Quanto tempo parlamentares, votações e listas de votos ficam válidos em memória. Padrão: 5 minutos. */
  validadeEmMs?: number;
  /** Espera inicial antes de tentar atualizar de novo após uma falha em segundo plano. Padrão: 30 segundos. */
  esperaAposFalhaEmMs?: number;
  /** Teto da espera exponencial após falhas consecutivas em segundo plano. Padrão: `validadeEmMs` (ou 5 minutos). */
  maxEsperaAposFalhaEmMs?: number;
  /** Agendador opcional para manter a atualização em segundo plano viva (ex.: `after()` do Next.js). */
  agendarEmSegundoPlano?: (tarefa: () => Promise<void>) => void;
  /** Linhas por requisição (o Supabase limita a 1000). */
  tamanhoDaPagina?: number;
  /** Limite máximo em bytes por página de resposta do PostgREST (padrão: 10 MiB). */
  maxBytesPorPagina?: number;
  /** Máximo de listas de votos (por parlamentar ou votação) mantidas em memória (LRU). Padrão: 256. */
  maxEntradasDeVotos?: number;
}

const LIMITE_DE_PAGINAS = 1000;
const ordemDaCasa = { camara: 0, senado: 1 } as const;
const MAX_ENTRADAS_DE_VOTOS_PADRAO = 256;

function conferirLimite(limite: number): void {
  if (!Number.isInteger(limite) || limite < 1) throw new RangeError(`limite inválido: ${limite}`);
}

export function criarFonteDoSupabase(config: ConfiguracaoDoSupabase, opcoes: OpcoesDoSupabase = {}): FonteDeDados {
  const buscar = opcoes.fetch ?? fetch;
  const agora = opcoes.agora ?? Date.now;
  const validade = opcoes.validadeEmMs ?? 5 * 60_000;
  const esperaAposFalha = opcoes.esperaAposFalhaEmMs ?? 30_000;
  const maxEsperaAposFalha = opcoes.maxEsperaAposFalhaEmMs ?? Math.max(validade, esperaAposFalha);
  const agendarEmSegundoPlano = opcoes.agendarEmSegundoPlano;
  const tamanho = opcoes.tamanhoDaPagina ?? 1000;
  const maxBytesPorPagina = opcoes.maxBytesPorPagina ?? MAX_BYTES_PADRAO;
  const maxEntradasDeVotos = opcoes.maxEntradasDeVotos ?? MAX_ENTRADAS_DE_VOTOS_PADRAO;
  conferirLimite(maxBytesPorPagina);
  conferirLimite(maxEntradasDeVotos);
  const origem: OrigemDosDados = { tipo: 'supabase', url: config.url };

  // A chave publicável vai só em `apikey`; a legada (JWT `anon`) também no Authorization.
  const cabecalhos: Record<string, string> = { apikey: config.chave, Accept: 'application/json' };
  if (papelDoJwt(config.chave) !== null) cabecalhos.Authorization = `Bearer ${config.chave}`;

  async function lerTabela(tabela: Tabela, filtro: string, ordem: string): Promise<unknown[]> {
    const linhas: unknown[] = [];
    let ultimo: string | undefined;
    for (let pagina = 0; pagina < LIMITE_DE_PAGINAS; pagina++) {
      const cursor = ultimo === undefined ? '' : `&${ordem}=gt.${encodeURIComponent(ultimo)}`;
      const caminho = `${config.url}/rest/v1/${tabela}?select=${COLUNAS[tabela]}${filtro}&order=${ordem}.asc&limit=${tamanho}${cursor}`;
      const resposta = await buscar(caminho, { headers: cabecalhos, signal: AbortSignal.timeout(20_000) });
      if (!resposta.ok) {
        await resposta.body?.cancel().catch(() => {});
        const dica = resposta.status === 401 || resposta.status === 403 ? ' (chave recusada)' : '';
        throw new Error(`Supabase: a tabela ${tabela} respondeu HTTP ${resposta.status}${dica}. Confira SUPABASE_URL, a chave e os GRANTs das migrações.`);
      }
      const texto = await lerTextoLimitado(resposta, maxBytesPorPagina, `Supabase: a tabela ${tabela}`);
      let corpo: unknown;
      try {
        corpo = JSON.parse(texto) as unknown;
      } catch (erro) {
        throw new Error(`Supabase: a tabela ${tabela} não devolveu JSON válido`, { cause: erro });
      }
      if (!Array.isArray(corpo)) throw new Error(`Supabase: a tabela ${tabela} não devolveu uma lista`);
      linhas.push(...corpo);
      if (corpo.length < tamanho) return linhas;
      const ultimaLinha = corpo[corpo.length - 1];
      const proximo =
        typeof ultimaLinha === 'object' && ultimaLinha !== null ? (ultimaLinha as Record<string, unknown>)[ordem] : undefined;
      if (typeof proximo !== 'string' || proximo.length === 0) {
        throw new Error(`Supabase: a tabela ${tabela} não devolveu cursor válido em ${ordem}`);
      }
      if (ultimo !== undefined && proximo <= ultimo) {
        throw new Error(`Supabase: a tabela ${tabela} não avançou o cursor em ${ordem}`);
      }
      ultimo = proximo;
    }
    throw new Error(`Supabase: a tabela ${tabela} passou de ${LIMITE_DE_PAGINAS} páginas`);
  }

  const lerLinhas = <T extends z.ZodType>(esquema: z.ZodArray<T>, tabela: Tabela, linhas: unknown[]): Array<z.infer<T>> => {
    const r = esquema.safeParse(linhas);
    if (!r.success) {
      const problema = r.error.issues[0];
      const [indice, ...campo] = problema?.path ?? [];
      throw new Error(`Supabase: ${tabela}[${String(indice ?? 0)}] fora do formato — ${campo.join('.')}: ${problema?.message}`);
    }
    return r.data;
  };

  function calcularAtrasoDeFalha(falhas: number): number {
    return esperaAposFalha <= 0 ? 0 : Math.min(esperaAposFalha * 2 ** Math.min(falhas - 1, 30), maxEsperaAposFalha);
  }

  function agendarTarefaEmSegundoPlano(tarefa: Promise<void>): void {
    if (!agendarEmSegundoPlano) return;
    try {
      agendarEmSegundoPlano(() => tarefa);
    } catch (erro) {
      if (!ehErroForaDeEscopoDeRequisicao(erro)) {
        console.error('Supabase: falha inesperada ao agendar atualização em segundo plano:', erro);
      }
      // Fora de um escopo de requisição (ex.: testes ou scripts), a atualização segue em memória.
    }
  }

  /**
   * Cache em memória independente por tabela: no início a frio bloqueia até carregar; depois da
   * primeira carga, devolve os dados em cache sem bloquear e dispara no máximo uma atualização em
   * segundo plano (com espera exponencial se o Supabase falhar).
   */
  function criarCacheSwr<T>(carregar: (anterior: T | undefined) => Promise<T>): () => Promise<T> {
    let guardado: { quando: number; dados: T } | undefined;
    let carregando: Promise<T> | undefined;
    let falhasConsecutivas = 0;
    let proximaTentativa = -Infinity;

    function iniciarCarregamento(): Promise<T> {
      if (carregando) return carregando;
      const promessa = carregar(guardado?.dados)
        .then((novos) => {
          guardado = { quando: agora(), dados: novos };
          falhasConsecutivas = 0;
          proximaTentativa = -Infinity;
          return novos;
        })
        .finally(() => {
          if (carregando === promessa) carregando = undefined;
        });
      carregando = promessa;
      return promessa;
    }

    function atualizarEmSegundoPlano(): void {
      const tarefa = iniciarCarregamento()
        .then(() => undefined)
        .catch(() => {
          falhasConsecutivas += 1;
          proximaTentativa = agora() + calcularAtrasoDeFalha(falhasConsecutivas);
        });
      agendarTarefaEmSegundoPlano(tarefa);
    }

    return async function obter(): Promise<T> {
      if (!guardado) return await iniciarCarregamento();
      if (agora() - guardado.quando < validade) return guardado.dados;
      if (!carregando && agora() >= proximaTentativa) atualizarEmSegundoPlano();
      return guardado.dados;
    };
  }

  interface CacheParlamentares {
    ordenados: Parlamentar[];
    porId: Map<string, Parlamentar>;
  }

  interface CacheVotacoes {
    fonte: FonteDeDados;
    cacheDerivado: CacheDerivadoDeVotacoes;
    votacoes: Map<string, Votacao>;
    nominaisCronologicasPorCasa: Record<Casa, Votacao[]>;
  }

  const cacheParlamentares = criarCacheSwr<CacheParlamentares>(async () => {
    const brutosP = await lerTabela('parlamentar', '', 'id');
    const parlamentares =
      parlamentaresDasLinhas(brutosP) ?? lerLinhas(linhasParlamentar, 'parlamentar', brutosP).map(parlamentarDaLinha);
    const ordenados = [...parlamentares].sort(
      (a, b) => ordemDaCasa[a.casa] - ordemDaCasa[b.casa] || a.nome.localeCompare(b.nome, 'pt-BR'),
    );
    return {
      ordenados,
      porId: new Map(parlamentares.map((p) => [p.id, p])),
    };
  });

  const cacheVotacoes = criarCacheSwr<CacheVotacoes>(async (anterior) => {
    const brutosV = await lerTabela('votacao', '', 'id');
    const votacoes =
      votacoesDasLinhas(brutosV, opcoesValidacaoVotacao) ??
      lerLinhas(linhasVotacao, 'votacao', brutosV).map(votacaoDaLinha);
    const coleta: ColetaLida = {
      parlamentares: [],
      votacoes,
      votos: [],
    };
    const cacheDerivado: CacheDerivadoDeVotacoes = anterior ? new Map(anterior.cacheDerivado) : new Map();
    const nominaisCronologicasPorCasa: Record<Casa, Votacao[]> = { camara: [], senado: [] };
    for (const v of [...votacoes].sort(compararVotacoes).reverse()) {
      if (v.nominal) nominaisCronologicasPorCasa[v.casa].push(v);
    }
    return {
      fonte: criarFonteDaColeta(coleta, origem, { cacheDerivado }),
      cacheDerivado,
      votacoes: new Map(votacoes.map((v) => [v.id, v])),
      nominaisCronologicasPorCasa,
    };
  });

  interface EntradaDeVotos {
    quando: number;
    votos: readonly Voto[];
    falhasConsecutivas: number;
    proximaTentativa: number;
  }
  const cacheVotos = new Map<string, EntradaDeVotos>();
  const votosCarregando = new Map<string, Promise<readonly Voto[]>>();

  async function lerVotosValidados(coluna: 'parlamentar_id' | 'votacao_id', id: string): Promise<readonly Voto[]> {
    const ordem = coluna === 'parlamentar_id' ? 'votacao_id' : 'parlamentar_id';
    const brutos = await lerTabela('voto', `&${coluna}=eq.${encodeURIComponent(id)}`, ordem);
    return votosDasLinhas(brutos) ?? lerLinhas(linhasVoto, 'voto', brutos).map(votoDaLinha);
  }

  function gravarCacheDeVotos(chave: string, votos: readonly Voto[]): void {
    cacheVotos.delete(chave);
    cacheVotos.set(chave, {
      quando: agora(),
      votos,
      falhasConsecutivas: 0,
      proximaTentativa: -Infinity,
    });
    while (cacheVotos.size > maxEntradasDeVotos) {
      const maisAntiga = cacheVotos.keys().next().value;
      if (maisAntiga === undefined) break;
      cacheVotos.delete(maisAntiga);
    }
  }

  function iniciarCarregamentoDeVotos(
    chave: string,
    coluna: 'parlamentar_id' | 'votacao_id',
    id: string,
  ): Promise<readonly Voto[]> {
    const emAndamento = votosCarregando.get(chave);
    if (emAndamento) return emAndamento;
    const promessa = lerVotosValidados(coluna, id)
      .then((votos) => {
        gravarCacheDeVotos(chave, votos);
        return votos;
      })
      .finally(() => {
        if (votosCarregando.get(chave) === promessa) votosCarregando.delete(chave);
      });
    votosCarregando.set(chave, promessa);
    return promessa;
  }

  function atualizarVotosEmSegundoPlano(
    chave: string,
    coluna: 'parlamentar_id' | 'votacao_id',
    id: string,
  ): void {
    const tarefa = iniciarCarregamentoDeVotos(chave, coluna, id)
      .then(() => undefined)
      .catch(() => {
        const atual = cacheVotos.get(chave);
        if (!atual) return;
        atual.falhasConsecutivas += 1;
        atual.proximaTentativa = agora() + calcularAtrasoDeFalha(atual.falhasConsecutivas);
      });
    agendarTarefaEmSegundoPlano(tarefa);
  }

  async function votosDo(coluna: 'parlamentar_id' | 'votacao_id', id: string): Promise<readonly Voto[]> {
    const chave = `${coluna}:${id}`;
    const entrada = cacheVotos.get(chave);
    if (!entrada) return await iniciarCarregamentoDeVotos(chave, coluna, id);
    // Promove a entrada para mais recentemente usada (LRU).
    cacheVotos.delete(chave);
    cacheVotos.set(chave, entrada);
    if (agora() - entrada.quando < validade) return entrada.votos;
    if (!votosCarregando.has(chave) && agora() >= entrada.proximaTentativa) {
      atualizarVotosEmSegundoPlano(chave, coluna, id);
    }
    return entrada.votos;
  }

  return {
    origem,
    async listarParlamentares() {
      return (await cacheParlamentares()).ordenados;
    },
    async buscarParlamentar(casa, idCasa) {
      return (await cacheParlamentares()).porId.get(`${casa}:${idCasa}`) ?? null;
    },
    async listarVotacoes(opcoesDaLista) {
      return (await cacheVotacoes()).fonte.listarVotacoes(opcoesDaLista);
    },
    async votosDoParlamentar(parlamentarId, { limite = 50 } = {}): Promise<PaginaDeVotos> {
      conferirLimite(limite);
      const [{ votacoes }, votos] = await Promise.all([cacheVotacoes(), votosDo('parlamentar_id', parlamentarId)]);
      const itens: VotoNaVotacao[] = [];
      for (const voto of votos) {
        const votacao = votacoes.get(voto.votacaoId);
        if (votacao) itens.push({ votacao, voto });
      }
      itens.sort(compararMaisRecentePrimeiro);
      return { itens: itens.slice(0, limite), total: itens.length };
    },
    async registrosDoParlamentar(parlamentarId): Promise<RegistroNaVotacao[]> {
      const [parlamentares, votacoes, votos] = await Promise.all([
        cacheParlamentares(),
        cacheVotacoes(),
        votosDo('parlamentar_id', parlamentarId),
      ]);
      const parlamentar = parlamentares.porId.get(parlamentarId);
      if (!parlamentar) return [];
      const porVotacao = new Map(votos.map((v) => [v.votacaoId, v]));
      return votacoes.nominaisCronologicasPorCasa[parlamentar.casa].map((votacao) => ({
        votacao,
        voto: porVotacao.get(votacao.id) ?? null,
      }));
    },
    async buscarResumoVotacao(casa, idCasa) {
      return (await cacheVotacoes()).votacoes.get(`${casa}:${idCasa}`) ?? null;
    },
    async buscarVotacao(casa, idCasa): Promise<DetalheDaVotacao | null> {
      const { fonte } = await cacheVotacoes();
      const base = await fonte.buscarVotacao(casa, idCasa);
      if (!base) return null;
      if (!base.votacao.nominal) return base;
      const [{ porId: parlamentares }, votosBrutos] = await Promise.all([
        cacheParlamentares(),
        votosDo('votacao_id', base.votacao.id),
      ]);
      const votos: VotoComParlamentar[] = [];
      for (const voto of votosBrutos) {
        const parlamentar = parlamentares.get(voto.parlamentarId);
        if (parlamentar) votos.push({ voto, parlamentar });
      }
      votos.sort((a, b) => a.parlamentar.nome.localeCompare(b.parlamentar.nome, 'pt-BR'));
      return { ...base, votos };
    },
  };
}
