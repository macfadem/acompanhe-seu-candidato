import { describe, expect, it, vi } from 'vitest';
vi.mock('@acompanhe/pipeline/classificacao', async (importOriginal) => {
  const original = await importOriginal<typeof import('@acompanhe/pipeline/classificacao')>();
  return {
    ...original,
    tipoDaVotacao: vi.fn(original.tipoDaVotacao),
    temasDaVotacao: vi.fn(original.temasDaVotacao),
    normalizarTexto: vi.fn(original.normalizarTexto),
  };
});

import * as classificacao from '@acompanhe/pipeline/classificacao';
import {
  casaComBusca,
  compararMaisRecentePrimeiro,
  criarFonteDaColeta,
  LIMITE_PADRAO,
  lerColeta,
  type CacheDerivadoDeVotacoes,
} from '../src/fontes/coleta';
import { conferirReferencias } from '../src/fontes/formato';
import { coleta, parlamentar, votacao, voto } from './apoio';

const origem = { tipo: 'exemplo' } as const;

describe('lerColeta', () => {
  it('aceita um arquivo no formato da coleta e descarta o que o site não usa (como os avisos)', () => {
    const lida = lerColeta(
      {
        ...coleta({ parlamentares: [parlamentar('camara:1', 'Ana')], votacoes: [votacao('camara:10-1', '2026-10-01')] }),
        votos: [voto('camara:10-1', 'camara:1')],
        avisos: [{ tipo: 'placar_divergente', votacaoId: 'camara:10-1', detalhe: 'x' }],
      },
      'teste.json',
    );
    expect(lida.votos).toHaveLength(1);
    expect(lida).not.toHaveProperty('avisos');
  });

  it('recusa arquivo fora do formato e diz o arquivo e o campo', () => {
    expect(() => lerColeta({ parlamentares: [], votacoes: [], votos: [{}] }, 'teste.json')).toThrow(
      /^teste\.json não está no formato da coleta — votos\.0\.votacaoId/,
    );
  });

  it('recusa link que não é http(s), porque ele vira href na página', () => {
    const arquivo = coleta({ votacoes: [votacao('camara:10-1', '2026-10-01', { urlFonte: 'javascript:alert(1)' })] });
    expect(() => lerColeta(arquivo, 'teste.json')).toThrow(/votacoes\.0\.urlFonte: link precisa ser http\(s\)/);
  });

  it('recusa voto que aponta para votação ou parlamentar que não estão no arquivo', () => {
    const arquivo = coleta({ parlamentares: [parlamentar('camara:1', 'Ana')], votos: [voto('camara:99-1', 'camara:2')] });
    expect(() => lerColeta(arquivo, 'teste.json')).toThrow(
      'teste.json tem referências quebradas — voto aponta para votação ausente: camara:99-1; voto aponta para parlamentar ausente: camara:2',
    );
  });
});

describe('criarFonteDaColeta', () => {
  const fonte = criarFonteDaColeta(
    coleta({
      parlamentares: [
        parlamentar('senado:5', 'Álvaro'),
        parlamentar('camara:3', 'Zeca'),
        parlamentar('camara:2', 'Érica'),
        parlamentar('camara:1', 'Eduardo'),
        parlamentar('camara:4', 'Álvaro'),
      ],
      votacoes: [
        votacao('camara:10-1', '2026-09-30'),
        votacao('camara:11-1', '2026-10-21', { dataHora: '2026-10-21T10:00:00' }),
        votacao('camara:12-1', '2026-10-21', { dataHora: '2026-10-21T18:30:00' }),
        votacao('camara:13-1', '2026-10-21', { dataHora: null }),
      ],
      votos: [
        voto('camara:10-1', 'camara:1'),
        voto('camara:11-1', 'camara:1'),
        voto('camara:12-1', 'camara:1'),
        voto('camara:13-1', 'camara:1'),
        voto('camara:12-1', 'camara:2', { categoria: 'nao', valorOriginal: 'Não' }),
      ],
    }),
    origem,
  );

  it('lista a Câmara antes do Senado e, em cada casa, em ordem alfabética com acentos', async () => {
    const nomes = (await fonte.listarParlamentares()).map((p) => `${p.casa}:${p.nome}`);
    expect(nomes).toEqual(['camara:Álvaro', 'camara:Eduardo', 'camara:Érica', 'camara:Zeca', 'senado:Álvaro']);
  });

  it('busca pelo par casa + id da casa', async () => {
    expect((await fonte.buscarParlamentar('camara', '2'))?.nome).toBe('Érica');
    expect(await fonte.buscarParlamentar('senado', '2')).toBeNull();
  });

  it('devolve os votos do mais recente para o mais antigo; no mesmo dia, sem hora vai por último', async () => {
    const { itens, total } = await fonte.votosDoParlamentar('camara:1');
    expect(itens.map((i) => i.votacao.id)).toEqual(['camara:12-1', 'camara:11-1', 'camara:13-1', 'camara:10-1']);
    expect(total).toBe(4);
  });

  it('limita a página e informa o total', async () => {
    const { itens, total } = await fonte.votosDoParlamentar('camara:1', { limite: 2 });
    expect(itens.map((i) => i.votacao.id)).toEqual(['camara:12-1', 'camara:11-1']);
    expect(total).toBe(4);
  });

  it('parlamentar sem votos: página vazia e total zero', async () => {
    expect(await fonte.votosDoParlamentar('camara:3')).toEqual({ itens: [], total: 0 });
  });

  it.each([0, -1, 1.5])('recusa limite inválido (%s)', async (limite) => {
    await expect(fonte.votosDoParlamentar('camara:1', { limite })).rejects.toThrow(RangeError);
  });

  it('registros: todas as votações nominais da casa, da mais antiga para a mais recente, com null onde não há registro', async () => {
    const registros = await fonte.registrosDoParlamentar('camara:2');
    expect(registros.map((r) => [r.votacao.id, r.voto?.categoria ?? null])).toEqual([
      ['camara:10-1', null],
      ['camara:13-1', null],
      ['camara:11-1', null],
      ['camara:12-1', 'nao'],
    ]);
    expect(await fonte.registrosDoParlamentar('senado:5')).toEqual([]);
    expect(await fonte.registrosDoParlamentar('camara:999')).toEqual([]);
  });

  it('registros: votação simbólica fica de fora, porque a fonte não registra o voto de ninguém nela', async () => {
    const comSimbolica = criarFonteDaColeta(
      coleta({
        parlamentares: [parlamentar('camara:1', 'Ana')],
        votacoes: [
          votacao('camara:20-1', '2026-10-01'),
          votacao('camara:21-1', '2026-10-02', { nominal: false, placar: null }),
          votacao('camara:22-1', '2026-10-03'),
        ],
        votos: [voto('camara:20-1', 'camara:1')],
      }),
      origem,
    );
    const registros = await comSimbolica.registrosDoParlamentar('camara:1');
    expect(registros.map((r) => [r.votacao.id, r.voto?.categoria ?? null])).toEqual([
      ['camara:20-1', 'sim'],
      ['camara:22-1', null],
    ]);
  });

  it('lista as votações da mais recente para a mais antiga, com filtro por casa e limite', async () => {
    const todas = await fonte.listarVotacoes();
    expect(todas.itens.map((v) => v.id)).toEqual(['camara:12-1', 'camara:11-1', 'camara:13-1', 'camara:10-1']);
    expect(await fonte.listarVotacoes({ casa: 'senado' })).toEqual({ itens: [], total: 0 });
    const pagina = await fonte.listarVotacoes({ casa: 'camara', limite: 1 });
    expect(pagina.itens.map((v) => v.id)).toEqual(['camara:12-1']);
    expect(pagina.total).toBe(4);
    await expect(fonte.listarVotacoes({ limite: 0 })).rejects.toThrow(RangeError);
  });

  it('resumo da votação: devolve a votação do catálogo ou null se não existir', async () => {
    const resumo = await fonte.buscarResumoVotacao('camara', '12-1');
    expect(resumo?.id).toBe('camara:12-1');
    expect(resumo).toEqual((await fonte.buscarVotacao('camara', '12-1'))?.votacao);
    expect(await fonte.buscarResumoVotacao('senado', '12-1')).toBeNull();
  });

  it('detalhe da votação: os votos com o parlamentar, em ordem alfabética', async () => {
    const detalhe = await fonte.buscarVotacao('camara', '12-1');
    expect(detalhe?.votos.map((v) => [v.parlamentar.nome, v.voto.categoria])).toEqual([
      ['Eduardo', 'sim'],
      ['Érica', 'nao'],
    ]);
    expect(await fonte.buscarVotacao('senado', '12-1')).toBeNull();
  });

  it('o limite padrão é 50', () => {
    expect(LIMITE_PADRAO).toBe(50);
  });
});

describe('filtros da lista de votações e votações da mesma proposição', () => {
  const pl = (numero: string, ementa: string | null) => ({ sigla: 'PL', numero, ano: 2026, ementa, idCasa: null, url: null });
  const fonte = criarFonteDaColeta(
    coleta({
      votacoes: [
        votacao('camara:1-1', '2026-10-01', { descricao: 'Aprovado o Requerimento de Urgência (Art. 155 do RICD).', proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.') }),
        votacao('camara:1-2', '2026-10-01', { dataHora: '2026-10-01T18:00:00', descricao: 'Aprovado o Projeto de Lei nº 2.338, de 2026.', proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.') }),
        votacao('camara:1-3', '2026-10-02', { descricao: 'Aprovada a Redação Final.', proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.') }),
        votacao('camara:2-1', '2026-10-03', { descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.', proposicao: pl('10', 'Cria vagas em escolas públicas.') }),
        votacao('camara:3-1', '2026-10-04', { descricao: 'Alteração do Regime de Tramitação desta proposição.', proposicao: null, nominal: false, placar: null }),
        votacao('senado:9', '2026-10-05', {
          descricao: 'Votação nominal da Mensagem nº 46, de 2025.',
          secreta: true,
          proposicao: { sigla: 'MSF', numero: '46', ano: 2025, ementa: 'Submete à apreciação do Senado Federal o nome do Senhor Fulano.', idCasa: null, url: null },
        }),
        votacao('senado:10', '2026-10-06', { descricao: 'Votação nominal do Projeto de Lei nº 2.338, de 2026.', proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.') }),
      ],
    }),
    origem,
  );
  const ids = async (filtro: Parameters<typeof fonte.listarVotacoes>[0]) => (await fonte.listarVotacoes(filtro)).itens.map((v) => v.id);

  it('filtra por tipo: o padrão do site deixa de fora pedidos e procedimentos', async () => {
    expect(await ids({ tipos: ['decisao', 'autoridade'] })).toEqual(['senado:10', 'senado:9', 'camara:2-1', 'camara:1-2']);
    expect(await ids({ tipos: ['procedimento'] })).toEqual(['camara:3-1', 'camara:1-3', 'camara:1-1']);
    expect(await ids({ tipos: ['autoridade'] })).toEqual(['senado:9']);
  });

  it('filtra por tema, inclusive "outros" (sem tema reconhecido)', async () => {
    expect(await ids({ tema: 'educacao' })).toEqual(['camara:2-1']);
    expect(await ids({ tema: 'tecnologia', casa: 'camara' })).toEqual(['camara:1-3', 'camara:1-2', 'camara:1-1']);
    expect(await ids({ tema: 'outros' })).toEqual(['senado:9', 'camara:3-1']);
  });

  it('busca por número (com ou sem o ponto dos milhares) e por palavra, sem acento', async () => {
    expect(await ids({ busca: 'PL 2338', casa: 'senado' })).toEqual(['senado:10']);
    expect(await ids({ busca: '2.338/2026', tipos: ['decisao'], casa: 'camara' })).toEqual(['camara:1-2']);
    expect(await ids({ busca: 'ESCOLA' })).toEqual(['camara:2-1']);
    expect(await ids({ busca: 'inteligencia artificial', tipos: ['decisao'] })).toEqual(['senado:10', 'camara:1-2']);
    expect(await ids({ busca: 'x' })).toHaveLength(7); // curta demais: não filtra
  });

  it('pagina com deslocamento e informa o total do filtro', async () => {
    const segunda = await fonte.listarVotacoes({ limite: 3, deslocamento: 3 });
    expect(segunda.itens.map((v) => v.id)).toEqual(['camara:2-1', 'camara:1-3', 'camara:1-2']);
    expect(segunda.total).toBe(7);
    expect(await fonte.listarVotacoes({ limite: 3, deslocamento: 9 })).toEqual({ itens: [], total: 7 });
    await expect(fonte.listarVotacoes({ deslocamento: -1 })).rejects.toThrow(RangeError);
    await expect(fonte.listarVotacoes({ deslocamento: 1.5 })).rejects.toThrow(RangeError);
  });

  it('fatia por casa sem outros filtros e devolve o total exato com limite 1 ou deslocamento além do fim', async () => {
    const camara1 = await fonte.listarVotacoes({ casa: 'camara', limite: 1 });
    expect(camara1.itens.map((v) => v.id)).toEqual(['camara:3-1']);
    expect(camara1.total).toBe(5);

    const senado1 = await fonte.listarVotacoes({ casa: 'senado', limite: 1 });
    expect(senado1.itens.map((v) => v.id)).toEqual(['senado:10']);
    expect(senado1.total).toBe(2);

    const camaraPagina2 = await fonte.listarVotacoes({ casa: 'camara', limite: 2, deslocamento: 2 });
    expect(camaraPagina2.itens.map((v) => v.id)).toEqual(['camara:1-3', 'camara:1-2']);
    expect(camaraPagina2.total).toBe(5);

    expect(await fonte.listarVotacoes({ casa: 'senado', limite: 2, deslocamento: 5 })).toEqual({ itens: [], total: 2 });
  });

  it('trata busca curta ou só pontuação como inativa e tipos vazio como zero resultados', async () => {
    expect((await fonte.listarVotacoes({ busca: 'x', casa: 'senado', limite: 1 })).total).toBe(2);
    expect((await fonte.listarVotacoes({ busca: '!!!', casa: 'camara' })).total).toBe(5);
    expect((await fonte.listarVotacoes({ busca: '   ' })).total).toBe(7);
    expect(await fonte.listarVotacoes({ tipos: [] })).toEqual({ itens: [], total: 0 });
    expect(await fonte.listarVotacoes({ tipos: [], busca: 'escola' })).toEqual({ itens: [], total: 0 });
  });

  it('normaliza o texto da busca apenas uma vez por consulta e mantém casaComBusca compatível', async () => {
    const normalizeSpy = vi.spyOn(String.prototype, 'normalize');
    try {
      const resultado = await fonte.listarVotacoes({ busca: 'inteligência artificial', limite: 10 });
      expect(resultado.itens.map((v) => v.id)).toEqual(['senado:10', 'camara:1-3', 'camara:1-2', 'camara:1-1']);
      expect(resultado.total).toBe(4);
      expect(normalizeSpy).toHaveBeenCalledTimes(1);
    } finally {
      normalizeSpy.mockRestore();
    }

    expect(casaComBusca('pl 2338 2026 inteligencia artificial', 'Inteligência Artificial')).toBe(true);
    expect(casaComBusca('pl 10 2026 escolas publicas', 'escola')).toBe(true);
    expect(casaComBusca('pl 10 2026 escolas publicas', 'saude')).toBe(false);
    expect(casaComBusca('pl 10 2026 escolas publicas', 'x')).toBe(true);
  });

  it('detalhe: as votações da mesma proposição na mesma casa, da mais antiga para a mais recente', async () => {
    const detalhe = await fonte.buscarVotacao('camara', '1-2');
    expect(detalhe?.daMesmaProposicao.map((v) => v.id)).toEqual(['camara:1-1', 'camara:1-2', 'camara:1-3']);
    expect((await fonte.buscarVotacao('camara', '2-1'))?.daMesmaProposicao.map((v) => v.id)).toEqual(['camara:2-1']);
    expect((await fonte.buscarVotacao('camara', '3-1'))?.daMesmaProposicao).toEqual([]);
  });
});

describe('compararMaisRecentePrimeiro', () => {
  it('desempata pelo id quando data e hora são iguais, para a ordem nunca variar', () => {
    const a = { votacao: votacao('camara:1-1', '2026-10-01'), voto: voto('camara:1-1', 'camara:1') };
    const b = { votacao: votacao('camara:2-1', '2026-10-01'), voto: voto('camara:2-1', 'camara:1') };
    expect([a, b].sort(compararMaisRecentePrimeiro).map((i) => i.votacao.id)).toEqual(['camara:2-1', 'camara:1-1']);
    expect([b, a].sort(compararMaisRecentePrimeiro).map((i) => i.votacao.id)).toEqual(['camara:2-1', 'camara:1-1']);
  });
});

describe('classificação preguiçosa e atalhos', () => {
  const criarColetaTeste = () =>
    coleta({
      parlamentares: [parlamentar('camara:1', 'Ana'), parlamentar('senado:2', 'Bruno')],
      votacoes: [
        votacao('camara:1-1', '2026-10-01', { descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.' }),
        votacao('camara:1-2', '2026-10-02', { descricao: 'Aprovada a Redação Final.' }),
        votacao('senado:2-1', '2026-10-03', { descricao: 'Votação nominal do Projeto de Lei nº 2.338, de 2026.' }),
      ],
    });

  it('não classifica nada na inicialização nem ao listar parlamentares', async () => {
    vi.clearAllMocks();
    const fonte = criarFonteDaColeta(criarColetaTeste(), origem);
    await fonte.listarParlamentares();
    expect(classificacao.tipoDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.normalizarTexto).not.toHaveBeenCalled();
  });

  it('filtra por casa sem classificar e por tipo sem calcular temas nem busca', async () => {
    vi.clearAllMocks();
    const fonte = criarFonteDaColeta(criarColetaTeste(), origem);

    await fonte.listarVotacoes({ casa: 'camara' });
    expect(classificacao.tipoDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.normalizarTexto).not.toHaveBeenCalled();

    await fonte.listarVotacoes({ casa: 'senado', tipos: ['decisao'] });
    expect(classificacao.tipoDaVotacao).toHaveBeenCalledTimes(1);
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.normalizarTexto).not.toHaveBeenCalled();

    await fonte.listarVotacoes({ tipos: ['decisao'] });
    // senado:2-1 já estava em cache; só calcula as 2 da câmara
    expect(classificacao.tipoDaVotacao).toHaveBeenCalledTimes(3);
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.normalizarTexto).not.toHaveBeenCalled();
  });

  it('normaliza o termo de busca uma vez por chamada e reutiliza o texto de busca memoizado', async () => {
    vi.clearAllMocks();
    const fonte = criarFonteDaColeta(criarColetaTeste(), origem);

    // 1 chamada de paraBusca para o termo + 3 chamadas para as 3 votações = 4
    await fonte.listarVotacoes({ busca: 'PL 2338' });
    expect(classificacao.normalizarTexto).toHaveBeenCalledTimes(4);
    expect(classificacao.tipoDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();

    // Na segunda chamada, só o novo termo é normalizado (1 chamada; as 3 votações vêm do cache)
    await fonte.listarVotacoes({ busca: 'Redacao' });
    expect(classificacao.normalizarTexto).toHaveBeenCalledTimes(5);
  });

  it('conferirReferencias retorna vazio imediatamente quando não há votos', () => {
    expect(conferirReferencias(criarColetaTeste())).toEqual([]);
  });
});

describe('reaproveitamento de cache derivado por assinatura de conteúdo', () => {
  const pl = (sigla: string, numero: string, ano: number | null, ementa: string | null) => ({
    sigla,
    numero,
    ano,
    ementa,
    idCasa: null,
    url: null,
  });

  it('reaproveita tipo, temas e texto de busca para votações inalteradas e remove IDs excluídos', async () => {
    const cacheDerivado: CacheDerivadoDeVotacoes = new Map();
    const v1 = votacao('camara:1-1', '2026-10-01', {
      descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.',
      proposicao: pl('PL', '10', 2026, 'Cria vagas em escolas públicas.'),
    });
    const v2 = votacao('camara:1-2', '2026-10-02', {
      descricao: 'Aprovada a Redação Final.',
      proposicao: pl('PL', '20', 2026, 'Dispõe sobre hospitais públicos.'),
    });
    const v3 = votacao('senado:2-1', '2026-10-03', {
      descricao: 'Votação nominal do Projeto de Lei nº 30, de 2026.',
      proposicao: pl('PL', '30', 2026, 'Dispõe sobre inteligência artificial.'),
    });

    const fonte1 = criarFonteDaColeta(coleta({ votacoes: [v1, v2] }), origem, { cacheDerivado });
    await fonte1.listarVotacoes({ tipos: ['decisao', 'autoridade'], tema: 'educacao', busca: 'escola', contarSemTipos: true });
    expect(cacheDerivado.size).toBe(2);

    vi.clearAllMocks();

    // Atualiza catálogo: v1 inalterada, v2 removida, v3 adicionada
    const fonte2 = criarFonteDaColeta(coleta({ votacoes: [v1, v3] }), origem, { cacheDerivado });
    expect(cacheDerivado.has('camara:1-2')).toBe(false);
    expect(cacheDerivado.size).toBe(1);

    const resultado = await fonte2.listarVotacoes({
      tipos: ['decisao', 'autoridade'],
      tema: 'tecnologia',
      busca: 'inteligencia',
      contarSemTipos: true,
    });
    expect(resultado.itens.map((v) => v.id)).toEqual(['senado:2-1']);
    expect(resultado.total).toBe(1);
    expect(resultado.totalSemTipos).toBe(1);

    // v1 veio 100% do cache; apenas v3 precisou calcular tipo, temas e textoDeBusca (+1 normalizarTexto da busca)
    expect(classificacao.tipoDaVotacao).toHaveBeenCalledTimes(1);
    expect(classificacao.temasDaVotacao).toHaveBeenCalledTimes(1);
    expect(classificacao.normalizarTexto).toHaveBeenCalledTimes(2);
    expect(cacheDerivado.size).toBe(2);
  });

  it.each([
    ['descricao', (v: ReturnType<typeof votacao>) => ({ ...v, descricao: 'Aprovada a Redação Final.' })],
    ['proposicao.sigla', (v: ReturnType<typeof votacao>) => ({ ...v, proposicao: { ...v.proposicao!, sigla: 'PEC' } })],
    ['proposicao.numero', (v: ReturnType<typeof votacao>) => ({ ...v, proposicao: { ...v.proposicao!, numero: '999' } })],
    ['proposicao.ano', (v: ReturnType<typeof votacao>) => ({ ...v, proposicao: { ...v.proposicao!, ano: 2025 } })],
    [
      'proposicao.ementa',
      (v: ReturnType<typeof votacao>) => ({ ...v, proposicao: { ...v.proposicao!, ementa: 'Dispõe sobre hospitais públicos.' } }),
    ],
    ['proposicao nula', (v: ReturnType<typeof votacao>) => ({ ...v, proposicao: null })],
  ])('invalida o cache quando %s muda', async (_campo, alterar) => {
    const cacheDerivado: CacheDerivadoDeVotacoes = new Map();
    const original = votacao('camara:1-1', '2026-10-01', {
      descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.',
      proposicao: pl('PL', '10', 2026, 'Cria vagas em escolas públicas.'),
    });

    const fonte1 = criarFonteDaColeta(coleta({ votacoes: [original] }), origem, { cacheDerivado });
    await fonte1.listarVotacoes({ tipos: ['decisao'], tema: 'educacao', busca: 'PL 10', contarSemTipos: true });
    expect(cacheDerivado.has('camara:1-1')).toBe(true);

    vi.clearAllMocks();
    const alterada = alterar(original);
    const fonte2 = criarFonteDaColeta(coleta({ votacoes: [alterada] }), origem, { cacheDerivado });
    expect(cacheDerivado.has('camara:1-1')).toBe(false);

    await fonte2.listarVotacoes({ tipos: ['decisao'], tema: 'saude', busca: 'PEC 999', contarSemTipos: true });
    expect(classificacao.temasDaVotacao).toHaveBeenCalledTimes(1);
  });
});

describe('contagem em passagem única (contarSemTipos)', () => {
  const pl = (numero: string, ementa: string | null) => ({ sigla: 'PL', numero, ano: 2026, ementa, idCasa: null, url: null });
  const criarColetaComProcedimentos = () =>
    coleta({
      votacoes: [
        votacao('camara:1-1', '2026-10-01', {
          descricao: 'Aprovado o Requerimento de Urgência (Art. 155 do RICD).',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
        votacao('camara:1-2', '2026-10-01', {
          dataHora: '2026-10-01T18:00:00',
          descricao: 'Aprovado o Projeto de Lei nº 2.338, de 2026.',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
        votacao('camara:1-3', '2026-10-02', {
          descricao: 'Aprovada a Redação Final.',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
        votacao('camara:2-1', '2026-10-03', {
          descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.',
          proposicao: pl('10', 'Cria vagas em escolas públicas.'),
        }),
        votacao('camara:3-1', '2026-10-04', {
          descricao: 'Alteração do Regime de Tramitação desta proposição.',
          proposicao: null,
          nominal: false,
          placar: null,
        }),
        votacao('senado:9', '2026-10-05', {
          descricao: 'Votação nominal da Mensagem nº 46, de 2025.',
          secreta: true,
          proposicao: {
            sigla: 'MSF',
            numero: '46',
            ano: 2025,
            ementa: 'Submete à apreciação do Senado Federal o nome do Senhor Fulano.',
            idCasa: null,
            url: null,
          },
        }),
        votacao('senado:10', '2026-10-06', {
          descricao: 'Votação nominal do Projeto de Lei nº 2.338, de 2026.',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
      ],
    });

  it('mantém paridade exata com a contagem em duas chamadas em todas as combinações de filtros', async () => {
    const fonte = criarFonteDaColeta(criarColetaComProcedimentos(), origem);
    const combinacoes = [
      {},
      { casa: 'camara' },
      { casa: 'senado' },
      { tipos: ['decisao', 'autoridade'] },
      { casa: 'camara', tipos: ['decisao', 'autoridade'] },
      { casa: 'senado', tipos: ['decisao', 'autoridade'] },
      { tipos: ['decisao', 'autoridade'], tema: 'tecnologia' },
      { tipos: ['decisao', 'autoridade'], tema: 'educacao' },
      { tipos: ['decisao', 'autoridade'], tema: 'outros' },
      { tipos: ['decisao', 'autoridade'], busca: 'PL 2338' },
      { tipos: ['decisao', 'autoridade'], busca: 'inteligencia artificial', casa: 'camara' },
      { tipos: ['decisao', 'autoridade'], tema: 'tecnologia', busca: '2.338' },
      { tipos: ['decisao', 'autoridade'], busca: 'x' },
      { tipos: ['decisao'], tema: 'tecnologia', limite: 1, deslocamento: 1 },
      { tipos: [] },
      { tipos: [], casa: 'camara' },
      { tipos: [], tema: 'tecnologia' },
      { tipos: [], busca: 'escola' },
      { tema: 'tecnologia' },
    ] as const;

    for (const filtro of combinacoes) {
      const semTiposFiltro = {
        casa: 'casa' in filtro ? filtro.casa : undefined,
        tema: 'tema' in filtro ? filtro.tema : undefined,
        busca: 'busca' in filtro ? filtro.busca : undefined,
      };
      const [umaPassagem, paginaSemFlag, comTudo] = await Promise.all([
        fonte.listarVotacoes({ ...filtro, contarSemTipos: true }),
        fonte.listarVotacoes(filtro),
        fonte.listarVotacoes({ ...semTiposFiltro, limite: 1 }),
      ]);
      expect(umaPassagem.itens).toEqual(paginaSemFlag.itens);
      expect(umaPassagem.total).toBe(paginaSemFlag.total);
      expect(umaPassagem.totalSemTipos).toBe(comTudo.total);
      expect(paginaSemFlag).not.toHaveProperty('totalSemTipos');
    }
  });

  it('mantém atalho O(1) sem tema nem busca e não classifica temas/busca para votações excluídas', async () => {
    vi.clearAllMocks();
    const fonte = criarFonteDaColeta(criarColetaComProcedimentos(), origem);

    const pagina = await fonte.listarVotacoes({ tipos: ['decisao', 'autoridade'], contarSemTipos: true });
    expect(pagina.total).toBe(4);
    expect(pagina.totalSemTipos).toBe(7);
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    expect(classificacao.normalizarTexto).not.toHaveBeenCalled();
  });

  it('sem contarSemTipos, não calcula temas nem texto de busca para votações descartadas por tipo', async () => {
    vi.clearAllMocks();
    const fonte = criarFonteDaColeta(criarColetaComProcedimentos(), origem);

    const pagina = await fonte.listarVotacoes({ tipos: ['autoridade'], tema: 'outros' });
    expect(pagina.itens.map((v) => v.id)).toEqual(['senado:9']);
    // Apenas senado:9 passa pelo filtro de tipo; as outras 6 não calculam temas
    expect(classificacao.temasDaVotacao).toHaveBeenCalledTimes(1);
    expect(pagina).not.toHaveProperty('totalSemTipos');
  });
});
