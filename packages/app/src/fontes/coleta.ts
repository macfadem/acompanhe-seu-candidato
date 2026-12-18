/**
 * Fonte de dados a partir de um arquivo da coleta (`npm run votacoes`). Serve para
 * desenvolver o site sem banco e para os dados de exemplo. Valida o arquivo inteiro
 * antes de usar: arquivo fora do formato não abre.
 */
import {
  normalizarTexto,
  OUTROS_ASSUNTOS,
  temasDaVotacao,
  tipoDaVotacao,
  type IdTema,
  type TipoDeVotacao,
} from '@acompanhe/pipeline/classificacao';
import { ColetaLida, conferirReferencias } from './formato';
import type {
  Casa,
  FonteDeDados,
  OrigemDosDados,
  Parlamentar,
  Votacao,
  VotoComParlamentar,
  VotoNaVotacao,
} from './modelo';

export const LIMITE_PADRAO = 50;

/** Valida o conteúdo de um arquivo da coleta. `descricao` aparece na mensagem de erro. */
export function lerColeta(conteudo: unknown, descricao: string): ColetaLida {
  const r = ColetaLida.safeParse(conteudo);
  if (!r.success) {
    const problemas = r.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
      .join('; ');
    throw new Error(`${descricao} não está no formato da coleta — ${problemas}`);
  }
  const referencias = conferirReferencias(r.data);
  if (referencias.length > 0) throw new Error(`${descricao} tem referências quebradas — ${referencias.join('; ')}`);
  return r.data;
}

/** Mais recente primeiro: data, depois hora (sem hora vai por último no dia), depois id. */
export function compararMaisRecentePrimeiro(a: VotoNaVotacao, b: VotoNaVotacao): number {
  return compararVotacoes(a.votacao, b.votacao);
}

type Ordenavel = Pick<Votacao, 'id' | 'data' | 'dataHora'>;

export function compararVotacoes(va: Ordenavel, vb: Ordenavel): number {
  if (va.data !== vb.data) return va.data < vb.data ? 1 : -1;
  if (va.dataHora !== vb.dataHora) {
    if (va.dataHora === null) return 1;
    if (vb.dataHora === null) return -1;
    return va.dataHora < vb.dataHora ? 1 : -1;
  }
  return va.id < vb.id ? 1 : va.id > vb.id ? -1 : 0;
}

const ordemDaCasa = { camara: 0, senado: 1 } as const;

/** Para a busca: sem acento, sem pontuação e sem o ponto dos milhares ("PL 2.338/2023" → "pl 2338 2023"). */
export function paraBusca(texto: string): string {
  return normalizarTexto(texto)
    .replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Busca com menos letras do que isso não filtra nada. */
export const MINIMO_DA_BUSCA_DE_VOTACOES = 2;

function termosDaBusca(busca: string): string[] | null {
  const normalizada = paraBusca(busca);
  if (!normalizada) return null;
  const palavras = normalizada.split(' ');
  let letras = 0;
  for (const palavra of palavras) letras += palavra.length;
  if (letras < MINIMO_DA_BUSCA_DE_VOTACOES) return null;
  return palavras.map((palavra) => ` ${palavra}`);
}

/** Cada palavra da busca precisa começar alguma palavra do texto ("escola" acha "escolas"). */
export function casaComBusca(texto: string, busca: string): boolean {
  const termos = termosDaBusca(busca);
  if (!termos) return true;
  const comEspaco = ` ${texto}`;
  return termos.every((termo) => comEspaco.includes(termo));
}

/** Mesma proposição na mesma casa: sigla, número e ano. */
function chaveDaProposicao(v: Votacao): string | null {
  const p = v.proposicao;
  return p ? `${v.casa}|${p.sigla}|${p.numero}|${p.ano ?? ''}` : null;
}

/** Assinatura dos campos que alimentam tipo, temas e texto de busca da votação. */
function assinaturaDaVotacao(v: Votacao): string {
  const p = v.proposicao;
  if (!p) return `0:${v.descricao}`;
  return `1:${p.sigla.length}:${p.sigla}:${p.numero.length}:${p.numero}:${p.ano ?? ''}:${p.ementa === null ? '-' : p.ementa.length}:${p.ementa ?? ''}:${v.descricao}`;
}

export interface EntradaCacheDerivadoVotacao {
  assinatura: string;
  tipo?: TipoDeVotacao;
  temas?: IdTema[];
  textoDeBusca?: string;
}

export type CacheDerivadoDeVotacoes = Map<string, EntradaCacheDerivadoVotacao>;

export interface OpcoesDaFonteDaColeta {
  /** Cache derivado por assinatura de conteúdo (reaproveita tipo, temas e texto de busca entre atualizações). */
  cacheDerivado?: CacheDerivadoDeVotacoes;
}

export function criarFonteDaColeta(
  coleta: ColetaLida,
  origem: OrigemDosDados,
  opcoes: OpcoesDaFonteDaColeta = {},
): FonteDeDados {
  const porId = new Map(coleta.parlamentares.map((p) => [p.id, p]));
  const votacoes = new Map(coleta.votacoes.map((v) => [v.id, v]));

  const votosPorParlamentar = new Map<string, VotoNaVotacao[]>();
  for (const voto of coleta.votos) {
    const votacao = votacoes.get(voto.votacaoId);
    if (!votacao) continue; // lerColeta já recusa referência quebrada
    const lista = votosPorParlamentar.get(voto.parlamentarId) ?? [];
    lista.push({ votacao, voto });
    votosPorParlamentar.set(voto.parlamentarId, lista);
  }
  for (const lista of votosPorParlamentar.values()) lista.sort(compararMaisRecentePrimeiro);

  const maisRecentes = [...coleta.votacoes].sort(compararVotacoes);
  const votosPorVotacao = new Map<string, VotoComParlamentar[]>();
  for (const voto of coleta.votos) {
    const parlamentar = porId.get(voto.parlamentarId);
    if (!parlamentar) continue;
    const lista = votosPorVotacao.get(voto.votacaoId) ?? [];
    lista.push({
      voto: {
        votacaoId: voto.votacaoId,
        parlamentarId: voto.parlamentarId,
        categoria: voto.categoria,
        partido: voto.partido,
        uf: voto.uf,
      },
      parlamentar,
    });
    votosPorVotacao.set(voto.votacaoId, lista);
  }
  for (const lista of votosPorVotacao.values()) {
    lista.sort((a, b) => a.parlamentar.nome.localeCompare(b.parlamentar.nome, 'pt-BR'));
  }

  const conferirLimite = (limite: number) => {
    if (!Number.isInteger(limite) || limite < 1) throw new RangeError(`limite inválido: ${limite}`);
  };
  const conferirDeslocamento = (deslocamento: number) => {
    if (!Number.isInteger(deslocamento) || deslocamento < 0) throw new RangeError(`deslocamento inválido: ${deslocamento}`);
  };

  const votacoesPorCasa: Record<Casa, Votacao[]> = { camara: [], senado: [] };
  for (const votacao of maisRecentes) {
    votacoesPorCasa[votacao.casa].push(votacao);
  }

  const cacheDerivado: CacheDerivadoDeVotacoes = opcoes.cacheDerivado ?? new Map();
  if (cacheDerivado.size > 0) {
    for (const [id, entrada] of cacheDerivado) {
      const votacao = votacoes.get(id);
      if (!votacao || entrada.assinatura !== assinaturaDaVotacao(votacao)) {
        cacheDerivado.delete(id);
      } else {
        cacheDerivado.set(id, {
          assinatura: entrada.assinatura,
          tipo: entrada.tipo,
          temas: entrada.temas,
          textoDeBusca: entrada.textoDeBusca,
        });
      }
    }
  }

  const entradaDe = (v: Votacao): EntradaCacheDerivadoVotacao => {
    let entrada = cacheDerivado.get(v.id);
    if (entrada === undefined) {
      entrada = { assinatura: assinaturaDaVotacao(v) };
      cacheDerivado.set(v.id, entrada);
    }
    return entrada;
  };

  const tipoDe = (v: Votacao): TipoDeVotacao => {
    const entrada = entradaDe(v);
    if (entrada.tipo === undefined) entrada.tipo = tipoDaVotacao(v);
    return entrada.tipo;
  };

  const temasDe = (v: Votacao): IdTema[] => {
    const entrada = entradaDe(v);
    if (entrada.temas === undefined) entrada.temas = temasDaVotacao(v);
    return entrada.temas;
  };

  const textoDeBuscaDe = (v: Votacao): string => {
    const entrada = entradaDe(v);
    if (entrada.textoDeBusca === undefined) {
      const p = v.proposicao;
      const identificacao = p ? `${p.sigla} ${p.numero} ${p.ano ?? ''}` : '';
      entrada.textoDeBusca = ` ${paraBusca(`${identificacao} ${p?.ementa ?? ''} ${v.descricao}`)}`;
    }
    return entrada.textoDeBusca;
  };

  const porProposicao = new Map<string, Votacao[]>();
  for (const v of [...maisRecentes].reverse()) {
    const chave = chaveDaProposicao(v);
    if (!chave) continue;
    const lista = porProposicao.get(chave) ?? [];
    lista.push(v);
    porProposicao.set(chave, lista);
  }

  const ordenados: Parlamentar[] = [...coleta.parlamentares].sort(
    (a, b) => ordemDaCasa[a.casa] - ordemDaCasa[b.casa] || a.nome.localeCompare(b.nome, 'pt-BR'),
  );

  return {
    origem,
    async listarParlamentares() {
      return ordenados;
    },
    async buscarParlamentar(casa, idCasa) {
      return porId.get(`${casa}:${idCasa}`) ?? null;
    },
    async votosDoParlamentar(parlamentarId, { limite = LIMITE_PADRAO } = {}) {
      conferirLimite(limite);
      const todos = votosPorParlamentar.get(parlamentarId) ?? [];
      return { itens: todos.slice(0, limite), total: todos.length };
    },
    async registrosDoParlamentar(parlamentarId) {
      const parlamentar = porId.get(parlamentarId);
      if (!parlamentar) return [];
      const votoPorVotacao = new Map((votosPorParlamentar.get(parlamentarId) ?? []).map((i) => [i.votacao.id, i.voto]));
      return maisRecentes
        // Só as nominais: na simbólica a fonte não registra o voto de ninguém, e contá-la como
        // "sem registro" faria parecer falta (com dados reais, a maioria das votações é simbólica).
        .filter((v) => v.casa === parlamentar.casa && v.nominal)
        .map((votacao) => ({ votacao, voto: votoPorVotacao.get(votacao.id) ?? null }))
        .reverse();
    },
    async registrosResumidosDoParlamentar(parlamentarId) {
      const parlamentar = porId.get(parlamentarId);
      if (!parlamentar) return [];
      const votoPorVotacao = new Map((votosPorParlamentar.get(parlamentarId) ?? []).map((i) => [i.votacao.id, i.voto]));
      return maisRecentes
        .filter((v) => v.casa === parlamentar.casa && v.nominal)
        .map((votacao) => {
          const voto = votoPorVotacao.get(votacao.id);
          return { votacao, voto: voto ? { categoria: voto.categoria } : null };
        })
        .reverse();
    },
    async listarVotacoes({ limite = LIMITE_PADRAO, deslocamento = 0, casa, tipos, tema, busca, contarSemTipos = false } = {}) {
      conferirLimite(limite);
      conferirDeslocamento(deslocamento);
      const termos = busca ? termosDaBusca(busca) : null;
      const candidatas = casa ? (votacoesPorCasa[casa] ?? []) : maisRecentes;
      const temFiltroDeConteudo = Boolean(tema) || termos !== null;
      if (tipos === undefined && !temFiltroDeConteudo) {
        const itens = candidatas.slice(deslocamento, deslocamento + limite);
        return contarSemTipos
          ? { itens, total: candidatas.length, totalSemTipos: candidatas.length }
          : { itens, total: candidatas.length };
      }
      if (tipos !== undefined && tipos.length === 0) {
        if (!contarSemTipos) return { itens: [], total: 0 };
        if (!temFiltroDeConteudo) return { itens: [], total: 0, totalSemTipos: candidatas.length };
      }
      const fim = deslocamento + limite;
      const itens: Votacao[] = [];
      let total = 0;
      let totalSemTipos = 0;
      if (contarSemTipos && tipos !== undefined && temFiltroDeConteudo) {
        for (const votacao of candidatas) {
          if (tema) {
            const temas = temasDe(votacao);
            if (tema === OUTROS_ASSUNTOS ? temas.length > 0 : !temas.includes(tema)) continue;
          }
          if (termos) {
            const textoDeBusca = textoDeBuscaDe(votacao);
            let casou = true;
            for (const termo of termos) {
              if (!textoDeBusca.includes(termo)) {
                casou = false;
                break;
              }
            }
            if (!casou) continue;
          }
          totalSemTipos++;
          if (tipos.length === 0 || !tipos.includes(tipoDe(votacao))) continue;
          if (total >= deslocamento && total < fim) itens.push(votacao);
          total++;
        }
        return { itens, total, totalSemTipos };
      }
      for (const votacao of candidatas) {
        if (tipos && !tipos.includes(tipoDe(votacao))) continue;
        if (tema) {
          const temas = temasDe(votacao);
          if (tema === OUTROS_ASSUNTOS ? temas.length > 0 : !temas.includes(tema)) continue;
        }
        if (termos) {
          const textoDeBusca = textoDeBuscaDe(votacao);
          let casou = true;
          for (const termo of termos) {
            if (!textoDeBusca.includes(termo)) {
              casou = false;
              break;
            }
          }
          if (!casou) continue;
        }
        if (total >= deslocamento && total < fim) itens.push(votacao);
        total++;
      }
      if (!contarSemTipos) return { itens, total };
      return { itens, total, totalSemTipos: temFiltroDeConteudo ? total : candidatas.length };
    },
    async buscarResumoVotacao(casa, idCasa) {
      return votacoes.get(`${casa}:${idCasa}`) ?? null;
    },
    async buscarVotacao(casa, idCasa) {
      const votacao = votacoes.get(`${casa}:${idCasa}`);
      if (!votacao) return null;
      const chave = chaveDaProposicao(votacao);
      return {
        votacao,
        votos: votosPorVotacao.get(votacao.id) ?? [],
        daMesmaProposicao: chave ? (porProposicao.get(chave) ?? []) : [],
      };
    },
  };
}
