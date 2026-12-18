import { z } from 'zod';
import { data, ufOpcional } from './arquivo-coleta.js';
import { classificarVotoCamara } from './categorias.js';
import { janelasMensais } from './datas.js';
import { type ClienteHttp, ErroHttp, limitador } from './http.js';
import { coletaVazia, juntarColetas } from './juntar.js';
import { limpar, montarVotos } from './montar.js';
import { contarPlacar, formatarPlacar, placarDoTexto, placaresIguais } from './placar.js';
import type { Aviso, Coleta, Placar, Proposicao, Resultado, Votacao } from './tipos.js';
import { ErroFormato, validar } from './validar.js';

export const CAMARA_API = 'https://dadosabertos.camara.leg.br/api/v2';
export const ORIGEM_CAMARA = new URL(CAMARA_API).origin;
/** id do órgão "Plenário" (siglaOrgao = PLEN). */
export const ID_PLENARIO_CAMARA = 180;
const ITENS_POR_PAGINA = 100;
const LIMITE_PAGINAS = 500;

// --- Formatos da API (só os campos usados; o resto é ignorado) ---

const Link = z.object({ rel: z.string(), href: z.string() });

export const VotacaoItemCamara = z.object({
  id: z.string(),
  data,
  dataHoraRegistro: z.string().nullish(),
  siglaOrgao: z.string(),
  descricao: z.string().nullish(),
  aprovacao: z.number().nullish(),
  proposicaoObjeto: z.string().nullish(),
  uriProposicaoObjeto: z.string().nullish(),
});
export type VotacaoItemCamara = z.infer<typeof VotacaoItemCamara>;

export const RespostaListaCamara = z.object({
  dados: z.array(VotacaoItemCamara),
  links: z.array(Link).nullish(),
});

const ProposicaoAfetada = z.object({
  id: z.number(),
  siglaTipo: z.string(),
  numero: z.number(),
  ano: z.number(),
  ementa: z.string().nullish(),
});

export const RespostaDetalheCamara = z.object({
  dados: z.object({
    id: z.string(),
    proposicoesAfetadas: z.array(ProposicaoAfetada).nullish(),
  }),
});
export type DetalheCamara = z.infer<typeof RespostaDetalheCamara>['dados'];

const VotoCamara = z.object({
  /** null em votação secreta: só a participação é pública (ex.: escolha de ministro do TCU). */
  tipoVoto: z.string().nullable(),
  deputado_: z.object({
    id: z.number(),
    nome: z.string(),
    siglaPartido: z.string().nullish(),
    siglaUf: ufOpcional,
  }),
});
export type VotoCamara = z.infer<typeof VotoCamara>;
export const RespostaVotosCamara = z.object({ dados: z.array(VotoCamara) });

// --- URLs ---

export function urlListaVotacoesCamara(de: string, ate: string): string {
  const params = new URLSearchParams({
    idOrgao: String(ID_PLENARIO_CAMARA),
    dataInicio: de,
    dataFim: ate,
    itens: String(ITENS_POR_PAGINA),
    ordem: 'ASC',
    ordenarPor: 'dataHoraRegistro',
  });
  return `${CAMARA_API}/votacoes?${params}`;
}
export const urlVotacaoCamara = (id: string) => `${CAMARA_API}/votacoes/${encodeURIComponent(id)}`;
export const urlVotosCamara = (id: string) => `${urlVotacaoCamara(id)}/votos`;
export const urlPaginaProposicaoCamara = (id: number | string) =>
  `https://www.camara.leg.br/propostas-legislativas/${id}`;

// --- Regras ---

/** Valida que um link de paginação da Câmara permanece em https://dadosabertos.camara.leg.br/api/v2/. */
export function validarUrlPaginacaoCamara(href: string): string {
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    throw new ErroFormato(`Link de paginação da Câmara inválido: ${href}`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== ORIGEM_CAMARA ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    !parsed.pathname.startsWith('/api/v2/')
  ) {
    throw new ErroFormato(`Link de paginação da Câmara fora da origem permitida: ${href}`);
  }
  return parsed.href;
}

export function proximaPagina(links: ReadonlyArray<{ rel: string; href: string }> | null | undefined): string | null {
  const href = links?.find((l) => l.rel === 'next')?.href;
  return href !== undefined ? validarUrlPaginacaoCamara(href) : null;
}

const resultadoCamara = (aprovacao: number | null | undefined): Resultado =>
  aprovacao === 1 ? 'aprovada' : aprovacao === 0 ? 'rejeitada' : 'indefinido';

/**
 * Proposição principal da votação: a primeira "proposição afetada" (ex.: o PL), e não o
 * objeto votado (ex.: o requerimento de urgência). Sem isso, usa o objeto ("REQ 3557/2026").
 */
export function escolherProposicaoCamara(item: VotacaoItemCamara, detalhe: DetalheCamara | null): Proposicao | null {
  const afetada = detalhe?.proposicoesAfetadas?.[0];
  if (afetada) {
    return {
      sigla: afetada.siglaTipo,
      numero: String(afetada.numero),
      ano: afetada.ano,
      ementa: limpar(afetada.ementa),
      idCasa: String(afetada.id),
      url: urlPaginaProposicaoCamara(afetada.id),
    };
  }
  const m = item.proposicaoObjeto ? /^([A-Z]+)\s+(\d+)\/(\d{4})$/.exec(item.proposicaoObjeto.trim()) : null;
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const id = item.uriProposicaoObjeto?.match(/\/proposicoes\/(\d+)$/)?.[1] ?? null;
  return {
    sigla: m[1],
    numero: m[2],
    ano: Number(m[3]),
    ementa: null,
    idCasa: id,
    url: id ? urlPaginaProposicaoCamara(id) : null,
  };
}

/** Converte uma votação de plenário da Câmara para o modelo comum. */
export function normalizarVotacaoCamara(
  item: VotacaoItemCamara,
  detalhe: DetalheCamara | null,
  votosFonte: readonly VotoCamara[],
): Coleta {
  const votacaoId = `camara:${item.id}`;
  const descricao = item.descricao?.trim() ?? '';
  // A API não marca votação secreta: nela, todos os registros vêm com tipoVoto null e só a
  // participação é pública (ex.: PDL 995/2026, escolha de ministro do TCU, 02/09/2026 — 466
  // registros = Sim 404 + Não 61 + Abstenção 1).
  const secreta = votosFonte.length > 0 && votosFonte.every((v) => v.tipoVoto === null);
  const { votos, parlamentares, avisos } = montarVotos(
    'camara',
    votacaoId,
    item.data,
    votosFonte.map((v) => ({
      idCasa: String(v.deputado_.id),
      nome: v.deputado_.nome,
      partido: limpar(v.deputado_.siglaPartido),
      uf: limpar(v.deputado_.siglaUf),
      valorOriginal: v.tipoVoto,
      motivo: null,
      classificacao: secreta ? { categoria: 'secreto', conhecido: true } : classificarVotoCamara(v.tipoVoto),
    })),
  );

  const nominal = votos.length > 0;
  const oficial = placarDoTexto(descricao);
  let placar: Placar | null = null;
  if (secreta) {
    // Só os totais oficiais são públicos; confere se batem com o número de participantes.
    placar = oficial;
    const soma = oficial ? oficial.sim + oficial.nao + oficial.abstencao : null;
    if (soma !== null && soma !== votos.length) {
      avisos.push({
        tipo: 'placar_divergente',
        votacaoId,
        detalhe: `${votos.length} registros de participação × soma do texto oficial ${soma}`,
      });
    }
  } else if (nominal) {
    placar = contarPlacar(votos);
    if (oficial && !placaresIguais(placar, oficial)) {
      avisos.push({
        tipo: 'placar_divergente',
        votacaoId,
        detalhe: `contado: ${formatarPlacar(placar)} × texto oficial: ${formatarPlacar(oficial)}`,
      });
    }
  }

  const proposicao = escolherProposicaoCamara(item, detalhe);
  // Só importa nas votações com voto individual (as que aparecem na página de cada deputado).
  // Registros sem votos, como "Alteração do Regime de Tramitação…", ficam sem proposição e sem aviso.
  if (!proposicao && nominal) {
    avisos.push({ tipo: 'proposicao_nao_identificada', votacaoId, detalhe: descricao.slice(0, 160) });
  }

  const votacao: Votacao = {
    id: votacaoId,
    casa: 'camara',
    idCasa: item.id,
    data: item.data,
    dataHora: limpar(item.dataHoraRegistro),
    orgao: item.siglaOrgao,
    descricao,
    resultado: resultadoCamara(item.aprovacao),
    secreta,
    nominal,
    proposicao,
    placar,
    urlFonte: proposicao?.url ?? urlVotacaoCamara(item.id),
    urlApi: urlVotacaoCamara(item.id),
  };
  return { votacoes: [votacao], parlamentares, votos, avisos };
}

// --- Coleta ---

/** Lista as votações de plenário no intervalo, seguindo a paginação. */
export async function listarVotacoesPlenarioCamara(
  cliente: ClienteHttp,
  de: string,
  ate: string,
  concorrencia: number | ReturnType<typeof limitador> = 3,
  avisos: Aviso[] = [],
): Promise<VotacaoItemCamara[]> {
  const limitar = typeof concorrencia === 'number' ? limitador(concorrencia) : concorrencia;
  const porJanela = await Promise.all(
    janelasMensais(de, ate).map(async (janela) => {
      const encontrados: VotacaoItemCamara[] = [];
      const avisosJanela: Aviso[] = [];
      let url: string | null = urlListaVotacoesCamara(janela.de, janela.ate);
      for (let pagina = 1; url; pagina++) {
        if (pagina > LIMITE_PAGINAS) throw new Error(`Paginação não terminou em ${url}`);
        const urlPagina = url;
        const resposta = validar(
          RespostaListaCamara,
          await limitar(() => cliente.getJson(urlPagina)),
          `lista de votações da Câmara (${urlPagina})`,
        );
        for (const item of resposta.dados) {
          // O filtro idOrgao já traz só o plenário; este é um cinto de segurança.
          if (item.siglaOrgao === 'PLEN') {
            encontrados.push(item);
          } else {
            avisosJanela.push({
              tipo: 'formato_inesperado',
              votacaoId: `camara:${item.id}`,
              detalhe: `Votação ignorada na listagem de plenário (idOrgao=${ID_PLENARIO_CAMARA}): siglaOrgao="${item.siglaOrgao}" (esperado "PLEN")`,
            });
          }
        }
        url = proximaPagina(resposta.links);
      }
      return { encontrados, avisosJanela };
    }),
  );
  const itens = new Map<string, VotacaoItemCamara>();
  const avisosPorVotacao = new Map<string, Aviso>();
  for (const { encontrados, avisosJanela } of porJanela) {
    for (const item of encontrados) itens.set(item.id, item);
    for (const aviso of avisosJanela) avisosPorVotacao.set(aviso.votacaoId, aviso);
  }
  avisos.push(...avisosPorVotacao.values());
  return [...itens.values()];
}

async function buscarOuNulo<S extends z.ZodType>(
  cliente: ClienteHttp,
  url: string,
  schema: S,
  contexto: string,
): Promise<z.output<S> | null> {
  try {
    return validar(schema, await cliente.getJson(url), contexto);
  } catch (erro) {
    if (erro instanceof ErroHttp && erro.status === 404) return null;
    throw erro;
  }
}

async function coletarVotacaoCamara(
  cliente: ClienteHttp,
  item: VotacaoItemCamara,
  limitar: ReturnType<typeof limitador>,
): Promise<Coleta> {
  const votacaoId = `camara:${item.id}`;
  try {
    const avisos: Aviso[] = [];
    const [resVotos, resDetalhe] = await Promise.allSettled([
      limitar(() => buscarOuNulo(cliente, urlVotosCamara(item.id), RespostaVotosCamara, `votos ${item.id}`)),
      limitar(() => buscarOuNulo(cliente, urlVotacaoCamara(item.id), RespostaDetalheCamara, `votação ${item.id}`)),
    ]);
    if (resVotos.status === 'rejected' && resVotos.reason instanceof ErroFormato) throw resVotos.reason;
    if (resDetalhe.status === 'rejected' && resDetalhe.reason instanceof ErroFormato) throw resDetalhe.reason;
    if (resVotos.status === 'rejected') throw resVotos.reason;
    if (resDetalhe.status === 'rejected') throw resDetalhe.reason;
    const votos = resVotos.value;
    if (!votos) avisos.push({ tipo: 'votos_indisponiveis', votacaoId, detalhe: 'HTTP 404 em /votos' });
    const detalhe = resDetalhe.value;
    const coleta = normalizarVotacaoCamara(item, detalhe?.dados ?? null, votos?.dados ?? []);
    coleta.avisos.unshift(...avisos);
    return coleta;
  } catch (erro) {
    // Só esta votação fica de fora; as outras seguem.
    // - Formato inesperado: precisa ajustar o código (a CLI termina com erro para avisar).
    // - Falha pontual (rede, 5xx persistente): a coleta seguinte (últimos 7 dias) tenta de novo.
    const motivo = erro instanceof Error ? erro.message : String(erro);
    const tipo = erro instanceof ErroFormato ? 'formato_inesperado' : 'falha_coleta';
    return { ...coletaVazia(), avisos: [{ tipo, votacaoId, detalhe: motivo }] };
  }
}

/**
 * Coleta as votações de plenário da Câmara, com votos e proposição principal.
 * Votação sem votos individuais = simbólica (normal: a maioria das votações é simbólica).
 */
export async function coletarCamara(cliente: ClienteHttp, de: string, ate: string, concorrencia = 3): Promise<Coleta> {
  const limitar = limitador(concorrencia);
  const avisosLista: Aviso[] = [];
  const itens = await listarVotacoesPlenarioCamara(cliente, de, ate, limitar, avisosLista);
  const partes = await Promise.all(itens.map((item) => coletarVotacaoCamara(cliente, item, limitar)));
  const coleta = juntarColetas(...partes);
  coleta.avisos.unshift(...avisosLista);
  return coleta;
}
