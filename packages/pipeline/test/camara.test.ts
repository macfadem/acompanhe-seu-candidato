import { describe, expect, it } from 'vitest';
import {
  coletarCamara,
  escolherProposicaoCamara,
  listarVotacoesPlenarioCamara,
  normalizarVotacaoCamara,
  proximaPagina,
  RespostaDetalheCamara,
  RespostaListaCamara,
  RespostaVotosCamara,
  urlListaVotacoesCamara,
  urlVotacaoCamara,
  urlVotosCamara,
  validarUrlPaginacaoCamara,
  VotacaoItemCamara,
  type VotoCamara,
} from '../src/camara.js';
import { ErroHttp } from '../src/http.js';
import type { Aviso } from '../src/tipos.js';
import { ErroFormato, validar } from '../src/validar.js';
import { clienteFalso, fixture } from './apoio.js';

const lista = validar(RespostaListaCamara, fixture('camara-votacoes-lista-2026-06.json'), 'lista');
const detalhe97 = validar(RespostaDetalheCamara, fixture('camara-votacao-2382675-97.json'), 'detalhe').dados;
const votosTrecho = validar(RespostaVotosCamara, fixture('camara-votos-2633410-8-trecho.json'), 'votos').dados;

function item(id: string): VotacaoItemCamara {
  const achado = lista.dados.find((x) => x.id === id);
  if (!achado) throw new Error(`item ${id} não está na fixture`);
  return achado;
}

const IDS_PLENARIO = [
  '2525254-18',
  '2633410-8',
  '2610975-25',
  '2610975-23',
  '2610975-20',
  '2610975-19',
  '2610975-15',
  '2382675-100',
  '2382675-97',
];

describe('Câmara — lista de votações', () => {
  it('mesmo se o filtro da API falhar, só ficam votações de plenário (PLEN) e emite avisos estruturados para outros órgãos', async () => {
    const proxima = lista.links?.find((l) => l.rel === 'next')?.href ?? '';
    const cliente = clienteFalso({
      [urlListaVotacoesCamara('2026-06-01', '2026-06-30')]: fixture('camara-votacoes-lista-2026-06.json'),
      [proxima]: { dados: [], links: [] },
    });
    const avisos: Aviso[] = [];
    const itens = await listarVotacoesPlenarioCamara(cliente, '2026-06-01', '2026-06-30', 3, avisos);
    expect(itens.map((i) => i.id).sort()).toEqual([...IDS_PLENARIO].sort());
    expect(cliente.chamadas).toHaveLength(2); // seguiu a paginação até o fim
    expect(avisos).toHaveLength(6);
    expect(avisos.every((a) => a.tipo === 'formato_inesperado')).toBe(true);
    expect(avisos).toContainEqual(
      expect.objectContaining({
        tipo: 'formato_inesperado',
        votacaoId: 'camara:2611652-7',
        detalhe: expect.stringContaining('siglaOrgao="CN"'),
      }),
    );
  });

  it('rejeita data fora de AAAA-MM-DD em VotacaoItemCamara e UF inválida em VotoCamara, normalizando UF em branco para null', () => {
    const baseItem = item('2382675-97');
    expect(() => validar(VotacaoItemCamara, { ...baseItem, data: '17/06/2026' }, 'item')).toThrow(ErroFormato);
    expect(() => validar(VotacaoItemCamara, { ...baseItem, data: '2026-6-17' }, 'item')).toThrow(ErroFormato);

    const baseVoto = votosTrecho[0]!;
    expect(() =>
      validar(
        RespostaVotosCamara,
        { dados: [{ ...baseVoto, deputado_: { ...baseVoto.deputado_, siglaUf: 'sp' } }] },
        'votos',
      ),
    ).toThrow(ErroFormato);
    expect(() =>
      validar(
        RespostaVotosCamara,
        { dados: [{ ...baseVoto, deputado_: { ...baseVoto.deputado_, siglaUf: 'SAO' } }] },
        'votos',
      ),
    ).toThrow(ErroFormato);

    const comUfBranca = validar(
      RespostaVotosCamara,
      {
        dados: [
          { ...baseVoto, deputado_: { ...baseVoto.deputado_, id: 1, siglaUf: '' } },
          { ...baseVoto, deputado_: { ...baseVoto.deputado_, id: 2, siglaUf: '   ' } },
          { ...baseVoto, deputado_: { ...baseVoto.deputado_, id: 3, siglaUf: null } },
        ],
      },
      'votos',
    );
    expect(comUfBranca.dados.map((v) => v.deputado_.siglaUf)).toEqual([null, null, null]);
  });

  it('a URL pede só o plenário (idOrgao=180), em ordem cronológica', () => {
    const url = new URL(urlListaVotacoesCamara('2026-06-01', '2026-06-30'));
    expect(url.searchParams.get('idOrgao')).toBe('180');
    expect(url.searchParams.get('ordem')).toBe('ASC');
    expect(url.searchParams.get('dataInicio')).toBe('2026-06-01');
  });

  it('proximaPagina aceita link válido da Câmara e rejeita origens/esquemas inválidos com ErroFormato', () => {
    const valido = 'https://dadosabertos.camara.leg.br/api/v2/votacoes?pagina=2';
    expect(proximaPagina([{ rel: 'next', href: valido }])).toBe(valido);
    expect(proximaPagina([{ rel: 'self', href: valido }])).toBeNull();
    expect(validarUrlPaginacaoCamara(valido)).toBe(valido);

    const invalidos = [
      'http://dadosabertos.camara.leg.br/api/v2/votacoes?pagina=2',
      'http://127.0.0.1:8080/api/v2/votacoes',
      'https://127.0.0.1/api/v2/votacoes',
      'https://169.254.169.254/latest/meta-data/',
      'https://evil.test/api/v2/votacoes?pagina=2',
      'https://dadosabertos.camara.leg.br.evil.test/api/v2/votacoes?pagina=2',
      'https://dadosabertos.camara.leg.br/arquivos/deputados/csv/deputados.csv',
      'https://dadosabertos.camara.leg.br/api/v2/../segredo',
      'https://user:pass@dadosabertos.camara.leg.br/api/v2/votacoes',
      '/api/v2/votacoes?pagina=2',
      'nao-e-url',
    ];
    for (const href of invalidos) {
      expect(() => proximaPagina([{ rel: 'next', href }])).toThrow(ErroFormato);
    }
  });

  it('listarVotacoesPlenarioCamara falha com ErroFormato e não chama link next fora da Câmara', async () => {
    const url1 = urlListaVotacoesCamara('2026-06-01', '2026-06-01');
    const cliente = clienteFalso({
      [url1]: { dados: [], links: [{ rel: 'next', href: 'https://dadosabertos.camara.leg.br.evil.test/api/v2/votacoes' }] },
    });
    await expect(listarVotacoesPlenarioCamara(cliente, '2026-06-01', '2026-06-01')).rejects.toThrow(ErroFormato);
    expect(cliente.chamadas).toEqual([url1]);
  });
});

describe('Câmara — proposição principal', () => {
  it('usa a proposição afetada (PL 4133/2023), não o objeto votado', () => {
    expect(escolherProposicaoCamara(item('2382675-97'), detalhe97)).toEqual({
      sigla: 'PL',
      numero: '4133',
      ano: 2023,
      ementa:
        'Dispõe sobre diretrizes para a formulação da política industrial, tecnológica e de comércio exterior brasileira.',
      idCasa: '2382675',
      url: 'https://www.camara.leg.br/propostas-legislativas/2382675',
    });
  });

  it('sem proposição afetada, usa o objeto votado (REQ 3557/2026)', () => {
    expect(escolherProposicaoCamara(item('2633410-8'), null)).toEqual({
      sigla: 'REQ',
      numero: '3557',
      ano: 2026,
      ementa: null,
      idCasa: '2633410',
      url: 'https://www.camara.leg.br/propostas-legislativas/2633410',
    });
  });
});

describe('Câmara — aviso de proposição não identificada', () => {
  // Forma real vista na coleta de jul–out/2026: registro de plenário sem votos e sem proposição afetada.
  const registro: VotacaoItemCamara = {
    id: '9999999-3',
    data: '2026-08-12',
    dataHoraRegistro: null,
    siglaOrgao: 'PLEN',
    descricao: 'Alteração do Regime de Tramitação desta proposição em virtude da Aprovação do REQ 3803/2026.',
    aprovacao: null,
    proposicaoObjeto: null,
    uriProposicaoObjeto: null,
  };

  it('registro sem votos (ex.: alteração de regime de tramitação) não gera aviso', () => {
    const coleta = normalizarVotacaoCamara(registro, null, []);
    expect(coleta.votacoes[0]?.proposicao).toBeNull();
    expect(coleta.avisos).toEqual([]);
  });

  it('votação com voto individual sem proposição identificável gera aviso', () => {
    const coleta = normalizarVotacaoCamara(registro, null, votosTrecho);
    expect(coleta.avisos.map((a) => a.tipo)).toEqual(['proposicao_nao_identificada']);
  });
});

describe('Câmara — votos', () => {
  it('converte os votos reais e acusa divergência quando só há um trecho deles', () => {
    const coleta = normalizarVotacaoCamara(item('2633410-8'), null, votosTrecho);
    expect(coleta.votos).toHaveLength(10);
    expect(coleta.votacoes[0]?.placar).toEqual({ sim: 5, nao: 4, abstencao: 1 });
    // O texto oficial diz 273 × 160 × 4: a conferência pega a diferença.
    expect(coleta.avisos.map((a) => a.tipo)).toEqual(['placar_divergente']);
    expect(coleta.parlamentares.find((p) => p.id === 'camara:235776')).toMatchObject({
      nome: 'Sérgio Turra',
      partido: 'PP',
      uf: 'RS',
    });
  });

  it('votação coerente (sintética, com os mesmos votos) não gera aviso', () => {
    const sintetica: VotacaoItemCamara = {
      id: '9999999-1',
      data: '2026-06-17',
      dataHoraRegistro: '2026-06-17T21:00:00',
      siglaOrgao: 'PLEN',
      descricao: 'Votação sintética de teste. Sim: 5; Não: 4; Abstenção: 1; Total: 10.',
      aprovacao: 1,
      proposicaoObjeto: 'PL 1/2026',
      uriProposicaoObjeto: null,
    };
    const coleta = normalizarVotacaoCamara(sintetica, null, votosTrecho);
    expect(coleta.avisos).toEqual([]);
    expect(coleta.votacoes[0]).toMatchObject({ resultado: 'aprovada', nominal: true, placar: { sim: 5, nao: 4, abstencao: 1 } });
  });

  it('Obstrução e quem preside (Art. 17) não entram no placar (sintético)', () => {
    const base = votosTrecho[0]!;
    const votos: VotoCamara[] = [
      { ...base, tipoVoto: 'Obstrução', deputado_: { ...base.deputado_, id: 1 } },
      { ...base, tipoVoto: 'Art. 17', deputado_: { ...base.deputado_, id: 2 } },
      { ...base, tipoVoto: 'Sim', deputado_: { ...base.deputado_, id: 3 } },
    ];
    const coleta = normalizarVotacaoCamara(item('2610975-20'), null, votos);
    expect(coleta.votos.map((v) => v.categoria)).toEqual(['obstrucao', 'presidente', 'sim']);
    expect(coleta.votacoes[0]?.placar).toEqual({ sim: 1, nao: 0, abstencao: 0 });
  });

  it('votação simbólica: sem votos individuais e sem placar', () => {
    const coleta = normalizarVotacaoCamara(item('2610975-19'), null, []);
    expect(coleta.votacoes[0]).toMatchObject({ nominal: false, placar: null, resultado: 'aprovada' });
  });
});

describe('Câmara — votação secreta', () => {
  // Caso real (coleta de 07/10/2026): votação 2645346-18, PDL 995/2026 (escolha de ministro do
  // TCU), 02/09/2026. Todos os 466 registros vieram com tipoVoto null. Os números e a forma do
  // texto são os reais; os deputados abaixo são fictícios (só a participação é pública).
  const itemSecreta: VotacaoItemCamara = {
    id: '2645346-18',
    data: '2026-09-02',
    dataHoraRegistro: '2026-09-02T13:53:25',
    siglaOrgao: 'PLEN',
    descricao: 'Aprovado o Projeto de Decreto Legislativo nº 995, de 2026 (escolha de Ministro do Tribunal de Contas da União). Sim: 404; Não: 61; Abstenção: 1; Total: 466.',
    aprovacao: 1,
    proposicaoObjeto: 'PDL 995/2026',
    uriProposicaoObjeto: null,
  };
  const participantes = (n: number): VotoCamara[] =>
    Array.from({ length: n }, (_, i) => ({
      tipoVoto: null,
      deputado_: { id: 900_000 + i, nome: `Deputado Fictício ${i}`, siglaPartido: 'PARTIDO', siglaUf: 'DF' },
    }));

  it('a API aceita tipoVoto null (antes isso parava a coleta)', () => {
    expect(() => validar(RespostaVotosCamara, { dados: participantes(3) }, 'votos')).not.toThrow();
  });

  it('todos os votos null: votação secreta, voto "secreto" e placar do texto oficial', () => {
    const coleta = normalizarVotacaoCamara(itemSecreta, null, participantes(466));
    expect(coleta.avisos).toEqual([]);
    expect(coleta.votacoes[0]).toMatchObject({
      secreta: true,
      nominal: true,
      resultado: 'aprovada',
      placar: { sim: 404, nao: 61, abstencao: 1 },
      proposicao: { sigla: 'PDL', numero: '995', ano: 2026 },
    });
    expect(coleta.votos).toHaveLength(466);
    expect(new Set(coleta.votos.map((v) => v.categoria))).toEqual(new Set(['secreto']));
    expect(coleta.votos.every((v) => v.valorOriginal === null)).toBe(true);
  });

  it('número de participantes diferente da soma oficial gera aviso', () => {
    const coleta = normalizarVotacaoCamara(itemSecreta, null, participantes(465));
    expect(coleta.avisos).toEqual([
      expect.objectContaining({ tipo: 'placar_divergente', detalhe: expect.stringContaining('465 registros') }),
    ]);
  });

  it('voto null só para alguns (votação aberta) vira "outro" e gera aviso', () => {
    const votos: VotoCamara[] = votosTrecho.map((v, i) => (i === 0 ? { ...v, tipoVoto: null } : v));
    const coleta = normalizarVotacaoCamara(item('2633410-8'), null, votos);
    expect(coleta.votacoes[0]?.secreta).toBe(false);
    expect(coleta.votos[0]).toMatchObject({ categoria: 'outro', valorOriginal: null });
    expect(coleta.avisos).toContainEqual(
      expect.objectContaining({ tipo: 'codigo_voto_desconhecido', detalhe: expect.stringContaining('vazio') }),
    );
  });
});

describe('Câmara — coleta completa (cliente falso)', () => {
  it('pagina, trata 404, respeita a concorrência e monta tudo', async () => {
    const plenario = lista.dados.filter((x) => x.siglaOrgao === 'PLEN');
    const urlPagina1 = urlListaVotacoesCamara('2026-06-17', '2026-06-17');
    const urlPagina2 = `${urlPagina1}&pagina=2`;
    const rotas: Record<string, unknown> = {
      [urlPagina1]: { dados: plenario.slice(0, 5), links: [{ rel: 'next', href: urlPagina2 }] },
      [urlPagina2]: { dados: plenario.slice(5), links: [{ rel: 'self', href: urlPagina2 }] },
    };
    for (const v of plenario) {
      rotas[urlVotosCamara(v.id)] = { dados: [] };
      rotas[urlVotacaoCamara(v.id)] = { dados: { id: v.id, proposicoesAfetadas: [] } };
    }
    rotas[urlVotosCamara('2633410-8')] = fixture('camara-votos-2633410-8-trecho.json');
    rotas[urlVotosCamara('2610975-23')] = new ErroHttp(404, urlVotosCamara('2610975-23'));
    rotas[urlVotacaoCamara('2382675-97')] = fixture('camara-votacao-2382675-97.json');

    const cliente = clienteFalso(rotas, 5);
    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17', 2);

    expect(coleta.votacoes).toHaveLength(9);
    expect(cliente.chamadas).toHaveLength(2 + 9 * 2); // 2 páginas + votos e detalhe de cada votação
    expect(cliente.maxSimultaneas).toBeLessThanOrEqual(2);
    expect(coleta.votos).toHaveLength(10);

    const pl4133 = coleta.votacoes.find((v) => v.id === 'camara:2382675-97');
    expect(pl4133?.proposicao).toMatchObject({ sigla: 'PL', numero: '4133', ano: 2023 });

    const semVotos = coleta.votacoes.find((v) => v.id === 'camara:2610975-23');
    expect(semVotos?.nominal).toBe(false);
    expect(coleta.avisos).toContainEqual(
      expect.objectContaining({ tipo: 'votos_indisponiveis', votacaoId: 'camara:2610975-23' }),
    );
  });

  const rotasDeUmaVotacao = (id: string, votos: unknown): Record<string, unknown> => ({
    [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [item(id), item('2382675-97')], links: [] },
    [urlVotosCamara(id)]: votos,
    [urlVotacaoCamara(id)]: { dados: { id, proposicoesAfetadas: [] } },
    [urlVotosCamara('2382675-97')]: { dados: [] },
    [urlVotacaoCamara('2382675-97')]: fixture('camara-votacao-2382675-97.json'),
  });

  it('falha pontual (ex.: HTTP 500 persistente) tira só aquela votação da rodada, com aviso', async () => {
    const cliente = clienteFalso(rotasDeUmaVotacao('2633410-8', new ErroHttp(500, urlVotosCamara('2633410-8'))));
    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17');
    expect(coleta.votacoes.map((v) => v.id)).toEqual(['camara:2382675-97']);
    expect(coleta.avisos).toContainEqual(expect.objectContaining({ tipo: 'falha_coleta', votacaoId: 'camara:2633410-8' }));
  });

  it('formato inesperado numa votação: só ela fica de fora, com o problema resumido', async () => {
    const quebrados = { dados: Array.from({ length: 50 }, () => ({ tipoVoto: 1 })) };
    const cliente = clienteFalso(rotasDeUmaVotacao('2633410-8', quebrados));
    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17');
    expect(coleta.votacoes.map((v) => v.id)).toEqual(['camara:2382675-97']);
    const aviso = coleta.avisos.find((a) => a.tipo === 'formato_inesperado');
    expect(aviso?.votacaoId).toBe('camara:2633410-8');
    expect(aviso?.detalhe).toMatch(/dados\[\*\]\.tipoVoto: .* — 50 ocorrências/);
    expect(aviso?.detalhe.split('\n').length).toBeLessThan(6); // 50 problemas iguais = poucas linhas
  });

  it('formato novo na lista de votações interrompe a coleta inteira', async () => {
    const cliente = clienteFalso({
      [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [{ id: 1 }], links: [] },
    });
    await expect(coletarCamara(cliente, '2026-06-17', '2026-06-17')).rejects.toThrow(/Formato inesperado/);
  });

  it('busca /votos e /votacoes/{id} em paralelo numa única votação respeitando a concorrência', async () => {
    const id = '2382675-97';
    const cliente = clienteFalso(
      {
        [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [item(id)], links: [] },
        [urlVotosCamara(id)]: { dados: [] },
        [urlVotacaoCamara(id)]: fixture('camara-votacao-2382675-97.json'),
      },
      20,
    );
    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17', 2);
    expect(coleta.votacoes).toHaveLength(1);
    expect(cliente.maxSimultaneas).toBe(2);
  });

  it('com concorrência 1, serializa /votos e /votacoes/{id} sem travar', async () => {
    const id = '2382675-97';
    const cliente = clienteFalso(
      {
        [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [item(id)], links: [] },
        [urlVotosCamara(id)]: { dados: [] },
        [urlVotacaoCamara(id)]: fixture('camara-votacao-2382675-97.json'),
      },
      5,
    );
    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17', 1);
    expect(coleta.votacoes).toHaveLength(1);
    expect(cliente.maxSimultaneas).toBe(1);
  });

  it('ErroFormato prevalece quando /votos e /votacoes/{id} falham juntos', async () => {
    const id = '2633410-8';
    const clienteDetalheQuebrado = clienteFalso({
      [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [item(id)], links: [] },
      [urlVotosCamara(id)]: new ErroHttp(500, urlVotosCamara(id)),
      [urlVotacaoCamara(id)]: { dados: { id: 123 } },
    });
    const coleta1 = await coletarCamara(clienteDetalheQuebrado, '2026-06-17', '2026-06-17');
    expect(coleta1.votacoes).toEqual([]);
    expect(coleta1.avisos).toEqual([
      expect.objectContaining({ tipo: 'formato_inesperado', votacaoId: `camara:${id}` }),
    ]);

    const clienteVotosQuebrados = clienteFalso({
      [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: { dados: [item(id)], links: [] },
      [urlVotosCamara(id)]: { dados: [{ tipoVoto: 1 }] },
      [urlVotacaoCamara(id)]: new ErroHttp(500, urlVotacaoCamara(id)),
    });
    const coleta2 = await coletarCamara(clienteVotosQuebrados, '2026-06-17', '2026-06-17');
    expect(coleta2.votacoes).toEqual([]);
    expect(coleta2.avisos).toEqual([
      expect.objectContaining({ tipo: 'formato_inesperado', votacaoId: `camara:${id}` }),
    ]);
  });

  it('listarVotacoesPlenarioCamara busca janelas mensais em paralelo com limite e deduplicação cronológica', async () => {
    const urlJan = urlListaVotacoesCamara('2026-01-01', '2026-01-31');
    const urlJanP2 = `${urlJan}&pagina=2`;
    const urlFev = urlListaVotacoesCamara('2026-02-01', '2026-02-28');
    const urlMar = urlListaVotacoesCamara('2026-03-01', '2026-03-31');
    const urlAbr = urlListaVotacoesCamara('2026-04-01', '2026-04-30');

    const base = item('2382675-97');
    const respostas: Record<string, unknown> = {
      [urlJan]: {
        dados: [{ ...base, id: '100-1', data: '2026-01-10', descricao: 'Jan' }],
        links: [{ rel: 'next', href: urlJanP2 }],
      },
      [urlJanP2]: {
        dados: [{ ...base, id: 'dup-1', data: '2026-01-31', descricao: 'Versão Jan' }],
        links: [],
      },
      [urlFev]: {
        dados: [{ ...base, id: 'dup-1', data: '2026-02-01', descricao: 'Versão Fev' }],
        links: [],
      },
      [urlMar]: {
        dados: [{ ...base, id: '300-1', data: '2026-03-10', descricao: 'Mar' }],
        links: [],
      },
      [urlAbr]: {
        dados: [{ ...base, id: '400-1', data: '2026-04-10', descricao: 'Abr' }],
        links: [],
      },
    };

    let ativas = 0;
    let maxSimultaneas = 0;
    const pendentes = new Map<string, () => void>();
    const cliente = {
      getJson(url: string) {
        ativas += 1;
        maxSimultaneas = Math.max(maxSimultaneas, ativas);
        return new Promise<unknown>((resolve, reject) => {
          pendentes.set(url, () => {
            pendentes.delete(url);
            ativas -= 1;
            if (!Object.hasOwn(respostas, url)) {
              reject(new Error(`URL inesperada: ${url}`));
              return;
            }
            resolve(structuredClone(respostas[url]));
          });
        });
      },
    };

    const promessa = listarVotacoesPlenarioCamara(cliente, '2026-01-01', '2026-04-30', 2);
    await new Promise((r) => setTimeout(r, 0));

    // Deve disparar 2 janelas em paralelo (falha se regredir para sequencial) e nunca passar de 2.
    expect(pendentes.size).toBe(2);
    expect([...pendentes.keys()]).toEqual([urlJan, urlFev]);

    // Resolve fevereiro antes de janeiro para testar ordem cronológica determinística.
    pendentes.get(urlFev)?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(pendentes.size).toBe(2);
    expect(pendentes.has(urlMar)).toBe(true);

    // Resolve janeiro p1 -> dispara p2 após liberar slot; libera restantes fora de ordem.
    pendentes.get(urlJan)?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(maxSimultaneas).toBe(2);

    while (pendentes.size > 0) {
      const ultima = [...pendentes.keys()].at(-1);
      if (ultima) pendentes.get(ultima)?.();
      await new Promise((r) => setTimeout(r, 0));
    }

    const itens = await promessa;
    expect(maxSimultaneas).toBe(2);
    expect(itens.map((x) => x.id)).toEqual(['100-1', 'dup-1', '300-1', '400-1']);
    expect(itens.find((x) => x.id === 'dup-1')?.descricao).toBe('Versão Fev');
  });

  it('listarVotacoesPlenarioCamara com concorrência 1 serializa janelas e páginas sem travar', async () => {
    const urlJan = urlListaVotacoesCamara('2026-01-01', '2026-01-31');
    const urlJanP2 = `${urlJan}&pagina=2`;
    const urlFev = urlListaVotacoesCamara('2026-02-01', '2026-02-28');
    const base = item('2382675-97');
    const cliente = clienteFalso(
      {
        [urlJan]: { dados: [{ ...base, id: '100-1' }], links: [{ rel: 'next', href: urlJanP2 }] },
        [urlJanP2]: { dados: [{ ...base, id: '100-2' }], links: [] },
        [urlFev]: { dados: [{ ...base, id: '200-1' }], links: [] },
      },
      5,
    );
    const itens = await listarVotacoesPlenarioCamara(cliente, '2026-01-01', '2026-02-28', 1);
    expect(itens.map((x) => x.id)).toEqual(['100-1', '100-2', '200-1']);
    expect(cliente.maxSimultaneas).toBe(1);
  });

  it('coletarCamara compartilha o limite de concorrência entre listagem mensal e detalhes', async () => {
    const base = item('2382675-97');
    const urlJan = urlListaVotacoesCamara('2026-01-01', '2026-01-31');
    const urlFev = urlListaVotacoesCamara('2026-02-01', '2026-02-28');
    const urlMar = urlListaVotacoesCamara('2026-03-01', '2026-03-31');
    const cliente = clienteFalso(
      {
        [urlJan]: { dados: [{ ...base, id: '100-1', data: '2026-01-10' }], links: [] },
        [urlFev]: { dados: [{ ...base, id: '200-1', data: '2026-02-10' }], links: [] },
        [urlMar]: { dados: [{ ...base, id: '300-1', data: '2026-03-10' }], links: [] },
        [urlVotosCamara('100-1')]: { dados: [] },
        [urlVotacaoCamara('100-1')]: { dados: { id: '100-1', proposicoesAfetadas: [] } },
        [urlVotosCamara('200-1')]: { dados: [] },
        [urlVotacaoCamara('200-1')]: { dados: { id: '200-1', proposicoesAfetadas: [] } },
        [urlVotosCamara('300-1')]: { dados: [] },
        [urlVotacaoCamara('300-1')]: { dados: { id: '300-1', proposicoesAfetadas: [] } },
      },
      10,
    );
    const coleta = await coletarCamara(cliente, '2026-01-01', '2026-03-31', 2);
    expect(coleta.votacoes).toHaveLength(3);
    expect(cliente.maxSimultaneas).toBe(2);
  });

  it('coletarCamara isola votação com UF inválida e propaga avisos de siglaOrgao diferente de PLEN', async () => {
    const base = item('2382675-97');
    const outra = item('2633410-8');
    const votoBase = votosTrecho[0]!;
    const cliente = clienteFalso({
      [urlListaVotacoesCamara('2026-06-17', '2026-06-17')]: {
        dados: [
          { ...base, id: '999-nao-plen', siglaOrgao: 'CCJC' },
          outra,
          base,
        ],
        links: [],
      },
      [urlVotosCamara(outra.id)]: {
        dados: [{ ...votoBase, deputado_: { ...votoBase.deputado_, siglaUf: 'INVALIDA' } }],
      },
      [urlVotacaoCamara(outra.id)]: { dados: { id: outra.id, proposicoesAfetadas: [] } },
      [urlVotosCamara(base.id)]: { dados: [] },
      [urlVotacaoCamara(base.id)]: fixture('camara-votacao-2382675-97.json'),
    });

    const coleta = await coletarCamara(cliente, '2026-06-17', '2026-06-17');
    expect(coleta.votacoes.map((v) => v.id)).toEqual([`camara:${base.id}`]);
    expect(coleta.avisos).toEqual([
      expect.objectContaining({
        tipo: 'formato_inesperado',
        votacaoId: 'camara:999-nao-plen',
        detalhe: expect.stringContaining('siglaOrgao="CCJC"'),
      }),
      expect.objectContaining({
        tipo: 'formato_inesperado',
        votacaoId: `camara:${outra.id}`,
        detalhe: expect.stringContaining('siglaUf'),
      }),
    ]);
  });
});
