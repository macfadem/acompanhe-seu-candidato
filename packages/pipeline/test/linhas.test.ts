import { type PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ArquivoColetaCompleto } from '../src/arquivo-coleta.js';
import {
  COLUNAS,
  LinhaCandidatoTse,
  LinhaParlamentar,
  LinhaVinculoParlamentar,
  LinhaVotacao,
  LinhaVoto,
  paraLinhasBanco,
  parlamentarDaLinha,
  parlamentaresDasLinhas,
  votacaoDaLinha,
  votacoesDasLinhas,
  votoDaLinha,
  votosDasLinhas,
} from '../src/linhas.js';
import { CASAS, CATEGORIAS_VOTO, type Coleta, RESULTADOS } from '../src/tipos.js';
import { bancoEmMemoria, coletaSenado } from './banco-apoio.js';

const PARSERS_POSTGREST = {
  [types.DATE]: (v: string) => v,
  [types.TIMESTAMP]: (v: string) => v.replace(' ', 'T'),
};

const linhaParlamentarValida: LinhaParlamentar = {
  id: 'camara:101',
  casa: 'camara',
  id_casa: '101',
  nome: 'Ana Silva',
  partido: 'PEX',
  uf: 'SP',
  referencia_data: '2026-06-15',
};

const linhaVotacaoValida: LinhaVotacao = {
  id: 'camara:500-1',
  casa: 'camara',
  id_casa: '500-1',
  data: '2026-06-15',
  data_hora: '2026-06-15T18:30:00',
  orgao: 'PLEN',
  descricao: 'Aprovado o PL 100/2026.',
  resultado: 'aprovada',
  secreta: false,
  nominal: true,
  proposicao_sigla: 'PL',
  proposicao_numero: '100',
  proposicao_ano: 2026,
  proposicao_ementa: 'Dispõe sobre transparência.',
  proposicao_id_casa: '999',
  proposicao_url: 'https://dadosabertos.camara.leg.br/proposicoes/999',
  placar_sim: 300,
  placar_nao: 120,
  placar_abstencao: 10,
  url_fonte: 'https://dadosabertos.camara.leg.br/votacoes/500-1',
  url_api: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/500-1',
};

const linhaVotoValido: LinhaVoto = {
  votacao_id: 'camara:500-1',
  parlamentar_id: 'camara:101',
  categoria: 'sim',
  valor_original: 'Sim',
  motivo: null,
  partido: 'PEX',
  uf: 'SP',
};

const linhaCandidatoTseValida: LinhaCandidatoTse = {
  sq_candidato: '130000000001',
  ano: 2026,
  cargo: 'deputado_federal',
  uf: 'MG',
  numero: 1111,
  nome_urna: 'ANA DA SAÚDE',
  nome_civil: 'ANA FICTÍCIA DE SOUZA',
  partido: 'PXA',
  federacao: 'FED X',
  cd_situacao_totalizacao: 2,
  situacao_totalizacao: 'ELEITO POR QP',
  gerado_em_tse: '2026-10-07T09:59:27',
};

const linhaVinculoValido: LinhaVinculoParlamentar = {
  sq_candidato: '130000000001',
  parlamentar_id: 'camara:1001',
  casa: 'camara',
  metodo: 'nome_civil_uf',
};

describe('esquemas estritos de linhas (espelham CHECKs do Postgres)', () => {
  it('LinhaParlamentar rejeita UF minúscula, nome de estado por extenso e id divergente de casa:id_casa', () => {
    expect(LinhaParlamentar.safeParse(linhaParlamentarValida).success).toBe(true);
    expect(LinhaParlamentar.safeParse({ ...linhaParlamentarValida, uf: null }).success).toBe(true);

    const ufMinuscula = LinhaParlamentar.safeParse({ ...linhaParlamentarValida, uf: 'sp' });
    expect(ufMinuscula.success).toBe(false);
    expect(ufMinuscula.error?.issues[0]?.path).toEqual(['uf']);

    const ufExtenso = LinhaParlamentar.safeParse({ ...linhaParlamentarValida, uf: 'SAO PAULO' });
    expect(ufExtenso.success).toBe(false);
    expect(ufExtenso.error?.issues[0]?.path).toEqual(['uf']);

    const prefixoTrocado = LinhaParlamentar.safeParse({ ...linhaParlamentarValida, id: 'senado:101' });
    expect(prefixoTrocado.success).toBe(false);
    expect(prefixoTrocado.error?.issues[0]?.path).toEqual(['id']);

    const idDivergente = LinhaParlamentar.safeParse({ ...linhaParlamentarValida, id: 'camara:999' });
    expect(idDivergente.success).toBe(false);
    expect(idDivergente.error?.issues[0]?.path).toEqual(['id']);
  });

  it('LinhaVotacao rejeita id divergente e placar nulo em votação nominal aberta', () => {
    expect(LinhaVotacao.safeParse(linhaVotacaoValida).success).toBe(true);
    // Votação secreta ou simbólica pode ter placar nulo.
    expect(
      LinhaVotacao.safeParse({
        ...linhaVotacaoValida,
        secreta: true,
        placar_sim: null,
        placar_nao: null,
        placar_abstencao: null,
      }).success,
    ).toBe(true);
    expect(
      LinhaVotacao.safeParse({
        ...linhaVotacaoValida,
        nominal: false,
        secreta: false,
        placar_sim: null,
        placar_nao: null,
        placar_abstencao: null,
      }).success,
    ).toBe(true);

    const prefixoTrocado = LinhaVotacao.safeParse({ ...linhaVotacaoValida, id: 'senado:500-1' });
    expect(prefixoTrocado.success).toBe(false);
    expect(prefixoTrocado.error?.issues[0]?.path).toEqual(['id']);

    for (const campo of ['placar_sim', 'placar_nao', 'placar_abstencao'] as const) {
      const semPlacar = LinhaVotacao.safeParse({ ...linhaVotacaoValida, [campo]: null });
      expect(semPlacar.success, campo).toBe(false);
      expect(semPlacar.error?.issues[0]?.path).toEqual([campo]);
    }
  });

  it('LinhaVoto rejeita UF minúscula e nome de estado por extenso', () => {
    expect(LinhaVoto.safeParse(linhaVotoValido).success).toBe(true);
    expect(LinhaVoto.safeParse({ ...linhaVotoValido, uf: null }).success).toBe(true);

    const ufMinuscula = LinhaVoto.safeParse({ ...linhaVotoValido, uf: 'sp' });
    expect(ufMinuscula.success).toBe(false);
    expect(ufMinuscula.error?.issues[0]?.path).toEqual(['uf']);

    const ufExtenso = LinhaVoto.safeParse({ ...linhaVotoValido, uf: 'SAO PAULO' });
    expect(ufExtenso.success).toBe(false);
    expect(ufExtenso.error?.issues[0]?.path).toEqual(['uf']);
  });

  it('LinhaCandidatoTse valida todas as restrições da migração candidato_tse (e exclui foto_url)', () => {
    expect(LinhaCandidatoTse.safeParse(linhaCandidatoTseValida).success).toBe(true);
    expect(
      LinhaCandidatoTse.safeParse({
        ...linhaCandidatoTseValida,
        cargo: 'senador',
        federacao: null,
        cd_situacao_totalizacao: null,
        situacao_totalizacao: null,
      }).success,
    ).toBe(true);

    expect(COLUNAS.candidato_tse.split(',')).toEqual([
      'sq_candidato',
      'ano',
      'cargo',
      'uf',
      'numero',
      'nome_urna',
      'nome_civil',
      'partido',
      'federacao',
      'cd_situacao_totalizacao',
      'situacao_totalizacao',
      'gerado_em_tse',
    ]);
    expect(COLUNAS.candidato_tse).not.toContain('foto_url');

    const casosInvalidos: Array<[string, Partial<Record<keyof LinhaCandidatoTse, unknown>>, string]> = [
      ['sq_candidato não numérico', { sq_candidato: 'abc123' }, 'sq_candidato'],
      ['sq_candidato vazio', { sq_candidato: '' }, 'sq_candidato'],
      ['ano abaixo de 2018', { ano: 2017 }, 'ano'],
      ['ano acima de 2100', { ano: 2101 }, 'ano'],
      ['cargo inválido', { cargo: 'governador' }, 'cargo'],
      ['uf minúscula', { uf: 'mg' }, 'uf'],
      ['numero zero', { numero: 0 }, 'numero'],
      ['numero negativo', { numero: -10 }, 'numero'],
      ['nome_urna vazio', { nome_urna: '' }, 'nome_urna'],
      ['nome_civil vazio', { nome_civil: '' }, 'nome_civil'],
      ['partido vazio', { partido: '' }, 'partido'],
      ['gerado_em_tse vazio', { gerado_em_tse: '' }, 'gerado_em_tse'],
      ['só cd_situacao_totalizacao nulo', { cd_situacao_totalizacao: null }, 'cd_situacao_totalizacao'],
      ['só situacao_totalizacao nula', { situacao_totalizacao: null }, 'situacao_totalizacao'],
    ];

    for (const [rotulo, override, campo] of casosInvalidos) {
      const resultado = LinhaCandidatoTse.safeParse({ ...linhaCandidatoTseValida, ...override });
      expect(resultado.success, rotulo).toBe(false);
      expect(resultado.error?.issues[0]?.path, rotulo).toEqual([campo]);
    }
  });

  it('LinhaVinculoParlamentar valida todas as restrições da migração vinculo_parlamentar', () => {
    expect(LinhaVinculoParlamentar.safeParse(linhaVinculoValido).success).toBe(true);
    expect(
      LinhaVinculoParlamentar.safeParse({
        ...linhaVinculoValido,
        parlamentar_id: 'senado:5001',
        casa: 'senado',
        metodo: 'manual',
      }).success,
    ).toBe(true);

    expect(COLUNAS.vinculo_parlamentar.split(',')).toEqual(['sq_candidato', 'parlamentar_id', 'casa', 'metodo']);

    const casosInvalidos: Array<[string, Partial<Record<keyof LinhaVinculoParlamentar, unknown>>, string]> = [
      ['sq_candidato inválido', { sq_candidato: 'abc' }, 'sq_candidato'],
      ['parlamentar_id sem prefixo', { parlamentar_id: '1001' }, 'parlamentar_id'],
      ['parlamentar_id não numérico', { parlamentar_id: 'camara:abc' }, 'parlamentar_id'],
      ['casa inválida', { casa: 'assembleia' }, 'casa'],
      ['metodo inválido', { metodo: 'automatico' }, 'metodo'],
      ['parlamentar_id divergente da casa', { casa: 'senado', parlamentar_id: 'camara:1001' }, 'parlamentar_id'],
    ];

    for (const [rotulo, override, campo] of casosInvalidos) {
      const resultado = LinhaVinculoParlamentar.safeParse({ ...linhaVinculoValido, ...override });
      expect(resultado.success, rotulo).toBe(false);
      expect(resultado.error?.issues[0]?.path, rotulo).toEqual([campo]);
    }
  });

  it('ArquivoColetaCompleto aplica as mesmas restrições de uf, id e placar antes da gravação', () => {
    const parlamentarBase = parlamentarDaLinha(linhaParlamentarValida);
    const votacaoBase = votacaoDaLinha(linhaVotacaoValida);
    const votoBase = votoDaLinha(linhaVotoValido);
    const base = {
      parlamentares: [parlamentarBase],
      votacoes: [votacaoBase],
      votos: [votoBase],
      avisos: [],
    };
    expect(ArquivoColetaCompleto.safeParse(base).success).toBe(true);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        parlamentares: [{ ...parlamentarBase, uf: 'sp' }],
      }).success,
    ).toBe(false);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        parlamentares: [{ ...parlamentarBase, id: 'senado:101' }],
      }).success,
    ).toBe(false);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        votacoes: [{ ...votacaoBase, id: 'senado:500-1' }],
      }).success,
    ).toBe(false);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        votacoes: [{ ...votacaoBase, nominal: true, secreta: false, placar: null }],
      }).success,
    ).toBe(false);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        votacoes: [{ ...votacaoBase, nominal: true, secreta: true, placar: null }],
      }).success,
    ).toBe(true);

    expect(
      ArquivoColetaCompleto.safeParse({
        ...base,
        votos: [{ ...votoBase, uf: 'SAO PAULO' }],
      }).success,
    ).toBe(false);
  });
});

describe('round-trip completo: domínio → paraLinhasBanco → PGlite → SELECT COLUNAS → mappers inversos', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await bancoEmMemoria();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  async function inserir(tabela: string, linhas: ReadonlyArray<Record<string, unknown>>): Promise<void> {
    for (const linha of linhas) {
      const colunas = Object.keys(linha);
      const marcadores = colunas.map((_, i) => `$${i + 1}`).join(', ');
      await db.query(`insert into public.${tabela} (${colunas.join(', ')}) values (${marcadores})`, Object.values(linha));
    }
  }

  it('preserva todos os campos de parlamentares, votações e votos (inclusive nulos e votação secreta/simbólica)', async () => {
    const senado = coletaSenado();
    const extras: Coleta = {
      parlamentares: [
        ...senado.parlamentares,
        {
          id: 'camara:101',
          casa: 'camara',
          idCasa: '101',
          nome: 'Ana Sem UF',
          partido: null,
          uf: null,
          referenciaData: '2026-06-15',
        },
      ],
      votacoes: [
        ...senado.votacoes,
        {
          id: 'camara:500-1',
          casa: 'camara',
          idCasa: '500-1',
          data: '2026-06-15',
          dataHora: '2026-06-15T18:30:00',
          orgao: 'PLEN',
          descricao: 'Votação simbólica sem proposição.',
          resultado: 'aprovada',
          secreta: false,
          nominal: false,
          proposicao: null,
          placar: null,
          urlFonte: 'https://dadosabertos.camara.leg.br/votacoes/500-1',
          urlApi: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/500-1',
        },
        {
          id: 'camara:500-2',
          casa: 'camara',
          idCasa: '500-2',
          data: '2026-06-16',
          dataHora: null,
          orgao: 'PLEN',
          descricao: 'Votação secreta na Câmara.',
          resultado: 'indefinido',
          secreta: true,
          nominal: true,
          proposicao: {
            sigla: 'PDL',
            numero: '995',
            ano: 2026,
            ementa: null,
            idCasa: null,
            url: null,
          },
          placar: null,
          urlFonte: 'https://dadosabertos.camara.leg.br/votacoes/500-2',
          urlApi: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/500-2',
        },
      ],
      votos: [
        ...senado.votos,
        {
          votacaoId: 'camara:500-2',
          parlamentarId: 'camara:101',
          categoria: 'secreto',
          valorOriginal: null,
          motivo: null,
          partido: null,
          uf: null,
        },
      ],
      avisos: [],
    };

    const linhas = paraLinhasBanco(extras);
    for (const l of linhas.parlamentar) expect(LinhaParlamentar.safeParse(l).success).toBe(true);
    for (const l of linhas.votacao) expect(LinhaVotacao.safeParse(l).success).toBe(true);
    for (const l of linhas.voto) expect(LinhaVoto.safeParse(l).success).toBe(true);

    await inserir('parlamentar', linhas.parlamentar);
    await inserir('votacao', linhas.votacao);
    await inserir('voto', linhas.voto);

    await db.exec('set role anon');
    try {
      const pRows = await db.query(`select ${COLUNAS.parlamentar} from public.parlamentar order by id`, [], {
        parsers: PARSERS_POSTGREST,
      });
      const vRows = await db.query(`select ${COLUNAS.votacao} from public.votacao order by id`, [], {
        parsers: PARSERS_POSTGREST,
      });
      const vtRows = await db.query(`select ${COLUNAS.voto} from public.voto order by votacao_id, parlamentar_id`, [], {
        parsers: PARSERS_POSTGREST,
      });

      const parlamentares = pRows.rows.map((r) => parlamentarDaLinha(LinhaParlamentar.parse(r)));
      const votacoes = vRows.rows.map((r) => votacaoDaLinha(LinhaVotacao.parse(r)));
      const votos = vtRows.rows.map((r) => votoDaLinha(LinhaVoto.parse(r)));

      expect(parlamentares).toEqual([...extras.parlamentares].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
      expect(votacoes).toEqual([...extras.votacoes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
      expect(votos).toEqual(
        [...extras.votos].sort((a, b) =>
          a.votacaoId !== b.votacaoId
            ? a.votacaoId < b.votacaoId
              ? -1
              : 1
            : a.parlamentarId < b.parlamentarId
              ? -1
              : a.parlamentarId > b.parlamentarId
                ? 1
                : 0,
        ),
      );
    } finally {
      await db.exec('reset role');
    }
  });
});

describe('paridade entre validadores de passagem única e esquemas Zod', () => {
  const validarLinkHttp = (v: string) => /^https?:\/\//i.test(v) && URL.canParse(v);
  const linkSchema = z.string('link precisa ser http(s)').refine(validarLinkHttp, 'link precisa ser http(s)');
  const LinhaVotacaoComLink = LinhaVotacao.safeExtend({
    proposicao_url: linkSchema.nullable(),
    url_fonte: linkSchema,
  });

  it('parlamentaresDasLinhas concorda com LinhaParlamentar + parlamentarDaLinha em casos válidos e inválidos', () => {
    const validos: unknown[] = [
      linhaParlamentarValida,
      { ...linhaParlamentarValida, id: 'senado:5672', casa: 'senado', id_casa: '5672', partido: null, uf: null },
      { ...linhaParlamentarValida, partido: '', extra_ignorado: 123 },
    ];

    for (const linha of validos) {
      const zod = LinhaParlamentar.safeParse(linha);
      expect(zod.success).toBe(true);
      const rapido = parlamentaresDasLinhas([linha]);
      expect(rapido).toEqual([parlamentarDaLinha(zod.data!)]);
    }

    expect(parlamentaresDasLinhas([])).toEqual([]);
    expect(parlamentaresDasLinhas(validos)).toEqual(validos.map((l) => parlamentarDaLinha(LinhaParlamentar.parse(l))));

    const invalidos: Array<[string, unknown]> = [
      ['null', null],
      ['undefined', undefined],
      ['string', 'camara:101'],
      ['array', []],
      ['id vazio', { ...linhaParlamentarValida, id: '' }],
      ['id não string', { ...linhaParlamentarValida, id: 101 }],
      ['casa inválida', { ...linhaParlamentarValida, casa: 'assembleia', id: 'assembleia:101' }],
      ['id_casa vazio', { ...linhaParlamentarValida, id_casa: '', id: 'camara:' }],
      ['id_casa não string', { ...linhaParlamentarValida, id_casa: 101 }],
      ['id divergente (prefixo)', { ...linhaParlamentarValida, id: 'senado:101' }],
      ['id divergente (sufixo)', { ...linhaParlamentarValida, id: 'camara:999' }],
      ['id sem dois pontos', { ...linhaParlamentarValida, id: 'camara101' }],
      ['nome vazio', { ...linhaParlamentarValida, nome: '' }],
      ['nome não string', { ...linhaParlamentarValida, nome: null }],
      ['partido não string nem null', { ...linhaParlamentarValida, partido: 42 }],
      ['partido undefined', { ...linhaParlamentarValida, partido: undefined }],
      ['uf minúscula', { ...linhaParlamentarValida, uf: 'sp' }],
      ['uf extensa', { ...linhaParlamentarValida, uf: 'SAO PAULO' }],
      ['uf número', { ...linhaParlamentarValida, uf: 12 }],
      ['referencia_data inválida', { ...linhaParlamentarValida, referencia_data: '15/06/2026' }],
      ['referencia_data curta', { ...linhaParlamentarValida, referencia_data: '2026-06' }],
      ['referencia_data não string', { ...linhaParlamentarValida, referencia_data: null }],
    ];

    for (const [rotulo, linha] of invalidos) {
      expect(LinhaParlamentar.safeParse(linha).success, `Zod: ${rotulo}`).toBe(false);
      expect(parlamentaresDasLinhas([linha]), `rápido: ${rotulo}`).toBeNull();
      expect(parlamentaresDasLinhas([linhaParlamentarValida, linha]), `rápido[1]: ${rotulo}`).toBeNull();
    }
  });

  it('votacoesDasLinhas concorda com LinhaVotacao + votacaoDaLinha em casos válidos e inválidos (com e sem validarLink)', () => {
    const validos: unknown[] = [
      linhaVotacaoValida,
      {
        ...linhaVotacaoValida,
        id: 'senado:7092',
        casa: 'senado',
        id_casa: '7092',
        data_hora: null,
        orgao: '',
        descricao: '',
        resultado: 'rejeitada',
        secreta: true,
        nominal: true,
        proposicao_sigla: null,
        proposicao_numero: null,
        proposicao_ano: null,
        proposicao_ementa: null,
        proposicao_id_casa: null,
        proposicao_url: null,
        placar_sim: null,
        placar_nao: null,
        placar_abstencao: null,
      },
      {
        ...linhaVotacaoValida,
        resultado: 'indefinido',
        nominal: false,
        secreta: false,
        proposicao_sigla: 'PL',
        proposicao_numero: null,
        placar_sim: 0,
        placar_nao: null,
        placar_abstencao: 0,
      },
      {
        ...linhaVotacaoValida,
        proposicao_ano: -10,
        placar_sim: 0,
        placar_nao: Number.MAX_SAFE_INTEGER,
        placar_abstencao: 0,
        extra_ignorado: true,
      },
    ];

    for (const linha of validos) {
      const zod = LinhaVotacao.safeParse(linha);
      expect(zod.success).toBe(true);
      expect(votacoesDasLinhas([linha])).toEqual([votacaoDaLinha(zod.data!)]);
      expect(votacoesDasLinhas([linha], { validarLink: validarLinkHttp })).toEqual([votacaoDaLinha(zod.data!)]);
    }

    expect(votacoesDasLinhas([])).toEqual([]);
    expect(votacoesDasLinhas(validos)).toEqual(validos.map((l) => votacaoDaLinha(LinhaVotacao.parse(l))));

    const invalidosBase: Array<[string, unknown]> = [
      ['null', null],
      ['undefined', undefined],
      ['número', 42],
      ['array', []],
      ['id vazio', { ...linhaVotacaoValida, id: '' }],
      ['casa inválida', { ...linhaVotacaoValida, casa: 'congresso', id: 'congresso:500-1' }],
      ['id_casa vazio', { ...linhaVotacaoValida, id_casa: '', id: 'camara:' }],
      ['id divergente', { ...linhaVotacaoValida, id: 'senado:500-1' }],
      ['data inválida', { ...linhaVotacaoValida, data: '2026-06' }],
      ['data_hora número', { ...linhaVotacaoValida, data_hora: 123 }],
      ['orgao null', { ...linhaVotacaoValida, orgao: null }],
      ['descricao null', { ...linhaVotacaoValida, descricao: null }],
      ['resultado inválido', { ...linhaVotacaoValida, resultado: 'desconhecido' }],
      ['secreta string', { ...linhaVotacaoValida, secreta: 'false' }],
      ['nominal number', { ...linhaVotacaoValida, nominal: 1 }],
      ['proposicao_sigla número', { ...linhaVotacaoValida, proposicao_sigla: 1 }],
      ['proposicao_numero número', { ...linhaVotacaoValida, proposicao_numero: 100 }],
      ['proposicao_ano float', { ...linhaVotacaoValida, proposicao_ano: 2026.5 }],
      ['proposicao_ano unsafe int', { ...linhaVotacaoValida, proposicao_ano: Number.MAX_SAFE_INTEGER + 1 }],
      ['proposicao_ano NaN', { ...linhaVotacaoValida, proposicao_ano: Number.NaN }],
      ['proposicao_ementa número', { ...linhaVotacaoValida, proposicao_ementa: 99 }],
      ['proposicao_id_casa número', { ...linhaVotacaoValida, proposicao_id_casa: 999 }],
      ['proposicao_url número', { ...linhaVotacaoValida, proposicao_url: 999 }],
      ['placar_sim negativo', { ...linhaVotacaoValida, placar_sim: -1 }],
      ['placar_nao float', { ...linhaVotacaoValida, placar_nao: 1.5 }],
      ['placar_abstencao Infinity', { ...linhaVotacaoValida, placar_abstencao: Number.POSITIVE_INFINITY }],
      ['placar_sim unsafe int', { ...linhaVotacaoValida, placar_sim: Number.MAX_SAFE_INTEGER + 1 }],
      ['nominal aberta sem placar_sim', { ...linhaVotacaoValida, placar_sim: null }],
      ['nominal aberta sem placar_nao', { ...linhaVotacaoValida, placar_nao: null }],
      ['nominal aberta sem placar_abstencao', { ...linhaVotacaoValida, placar_abstencao: null }],
      ['url_fonte null', { ...linhaVotacaoValida, url_fonte: null }],
      ['url_api null', { ...linhaVotacaoValida, url_api: null }],
    ];

    for (const [rotulo, linha] of invalidosBase) {
      expect(LinhaVotacao.safeParse(linha).success, `Zod: ${rotulo}`).toBe(false);
      expect(votacoesDasLinhas([linha]), `rápido: ${rotulo}`).toBeNull();
      expect(votacoesDasLinhas([linhaVotacaoValida, linha]), `rápido[1]: ${rotulo}`).toBeNull();
    }

    const invalidosLink: Array<[string, unknown]> = [
      ['url_fonte javascript:', { ...linhaVotacaoValida, url_fonte: 'javascript:alert(1)' }],
      ['url_fonte malformada', { ...linhaVotacaoValida, url_fonte: 'https://[invalido' }],
      ['proposicao_url javascript:', { ...linhaVotacaoValida, proposicao_url: 'javascript:alert(1)' }],
      [
        'proposicao_url inválida mesmo com proposicao_sigla null',
        { ...linhaVotacaoValida, proposicao_sigla: null, proposicao_numero: null, proposicao_url: 'ftp://exemplo.gov.br' },
      ],
    ];

    for (const [rotulo, linha] of invalidosLink) {
      expect(LinhaVotacao.safeParse(linha).success, `LinhaVotacao sem link: ${rotulo}`).toBe(true);
      expect(votacoesDasLinhas([linha]), `rápido sem link: ${rotulo}`).not.toBeNull();
      expect(LinhaVotacaoComLink.safeParse(linha).success, `LinhaVotacaoComLink: ${rotulo}`).toBe(false);
      expect(votacoesDasLinhas([linha], { validarLink: validarLinkHttp }), `rápido com link: ${rotulo}`).toBeNull();
    }
  });

  it('votosDasLinhas concorda com LinhaVoto + votoDaLinha em casos válidos e inválidos', () => {
    const validos: unknown[] = [
      ...CATEGORIAS_VOTO.map((categoria) => ({ ...linhaVotoValido, categoria })),
      {
        ...linhaVotoValido,
        valor_original: null,
        motivo: null,
        partido: null,
        uf: null,
        extra_ignorado: 'ok',
      },
    ];

    for (const linha of validos) {
      const zod = LinhaVoto.safeParse(linha);
      expect(zod.success).toBe(true);
      expect(votosDasLinhas([linha])).toEqual([votoDaLinha(zod.data!)]);
    }

    expect(votosDasLinhas([])).toEqual([]);
    expect(votosDasLinhas(validos)).toEqual(validos.map((l) => votoDaLinha(LinhaVoto.parse(l))));

    const invalidos: Array<[string, unknown]> = [
      ['null', null],
      ['undefined', undefined],
      ['array', []],
      ['votacao_id vazio', { ...linhaVotoValido, votacao_id: '' }],
      ['votacao_id número', { ...linhaVotoValido, votacao_id: 1 }],
      ['parlamentar_id vazio', { ...linhaVotoValido, parlamentar_id: '' }],
      ['parlamentar_id null', { ...linhaVotoValido, parlamentar_id: null }],
      ['categoria inválida', { ...linhaVotoValido, categoria: 'talvez' }],
      ['categoria número', { ...linhaVotoValido, categoria: 0 }],
      ['valor_original número', { ...linhaVotoValido, valor_original: 1 }],
      ['motivo boolean', { ...linhaVotoValido, motivo: false }],
      ['partido objeto', { ...linhaVotoValido, partido: {} }],
      ['uf minúscula', { ...linhaVotoValido, uf: 'sp' }],
      ['uf extensa', { ...linhaVotoValido, uf: 'SAO PAULO' }],
      ['uf número', { ...linhaVotoValido, uf: 35 }],
    ];

    for (const [rotulo, linha] of invalidos) {
      expect(LinhaVoto.safeParse(linha).success, `Zod: ${rotulo}`).toBe(false);
      expect(votosDasLinhas([linha]), `rápido: ${rotulo}`).toBeNull();
      expect(votosDasLinhas([linhaVotoValido, linha]), `rápido[1]: ${rotulo}`).toBeNull();
    }
  });
});

describe('paridade por introspecção de shape (cobertura de chaves, tipos, nulidade e enums)', () => {
  const valoresCandidatos: Array<[string, unknown]> = [
    ['undefined', undefined],
    ['null', null],
    ['objeto vazio', {}],
    ['array vazio', []],
    ['symbol', Symbol('invalido')],
    ['boolean true', true],
    ['boolean false', false],
    ['string vazia', ''],
    ['string inválida', 'valor_invalido'],
    ['número zero', 0],
    ['número positivo', 123],
    ['número negativo', -1],
    ['float', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['unsafe integer', Number.MAX_SAFE_INTEGER + 1],
  ];

  function verificarParidadePorShape<S extends z.ZodObject<z.ZodRawShape>, T>(
    nome: string,
    esquema: S,
    validador: (linhas: readonly unknown[]) => T[] | null,
    mapper: (linha: z.infer<S>) => T,
    bases: ReadonlyArray<{ rotulo: string; linha: Record<string, unknown> }>,
  ) {
    const chavesDoEsquema = Object.keys(esquema.shape);
    expect(chavesDoEsquema.length, `${nome}: shape não vazio`).toBeGreaterThan(0);

    for (const { rotulo, linha: base } of bases) {
      expect(Object.keys(base).sort(), `${nome} (${rotulo}): base cobre todas as chaves do shape`).toEqual(
        [...chavesDoEsquema].sort(),
      );
      const baseZod = esquema.safeParse(base);
      expect(baseZod.success, `${nome} (${rotulo}): base válida no Zod`).toBe(true);
      expect(validador([base]), `${nome} (${rotulo}): base válida no validador rápido`).toEqual([mapper(baseZod.data!)]);

      for (const campo of chavesDoEsquema) {
        const semCampo = { ...base };
        delete semCampo[campo];
        const zodSemCampo = esquema.safeParse(semCampo);
        const rapidoSemCampo = validador([semCampo]);
        expect(rapidoSemCampo !== null, `${nome} (${rotulo}) sem ${campo}`).toBe(zodSemCampo.success);
        expect(zodSemCampo.success, `${nome} (${rotulo}) exige ${campo}`).toBe(false);

        for (const [rotuloValor, valor] of valoresCandidatos) {
          const candidato = { ...base, [campo]: valor };
          const zod = esquema.safeParse(candidato);
          const rapido = validador([candidato]);
          expect(rapido !== null, `${nome} (${rotulo}).${campo} = ${rotuloValor}`).toBe(zod.success);
          if (zod.success) {
            expect(rapido, `${nome} (${rotulo}).${campo} = ${rotuloValor} mapeamento`).toEqual([mapper(zod.data)]);
          }
        }
      }
    }
  }

  it('LinhaParlamentar: todas as chaves do shape têm paridade de cobertura, tipo, nulidade e enums', () => {
    verificarParidadePorShape('LinhaParlamentar', LinhaParlamentar, parlamentaresDasLinhas, parlamentarDaLinha, [
      { rotulo: 'padrão', linha: linhaParlamentarValida },
    ]);

    for (const casaValor of CASAS) {
      const linha = { ...linhaParlamentarValida, casa: casaValor, id: `${casaValor}:${linhaParlamentarValida.id_casa}` };
      expect(LinhaParlamentar.safeParse(linha).success, `Zod casa=${casaValor}`).toBe(true);
      expect(parlamentaresDasLinhas([linha]), `rápido casa=${casaValor}`).toEqual([
        parlamentarDaLinha(LinhaParlamentar.parse(linha)),
      ]);
    }
  });

  it('LinhaVotacao: todas as chaves do shape têm paridade de cobertura, tipo, nulidade e enums', () => {
    verificarParidadePorShape('LinhaVotacao', LinhaVotacao, votacoesDasLinhas, votacaoDaLinha, [
      { rotulo: 'nominal aberta', linha: linhaVotacaoValida },
      { rotulo: 'simbólica', linha: { ...linhaVotacaoValida, nominal: false, secreta: false } },
    ]);

    for (const casaValor of CASAS) {
      const linha = { ...linhaVotacaoValida, casa: casaValor, id: `${casaValor}:${linhaVotacaoValida.id_casa}` };
      expect(LinhaVotacao.safeParse(linha).success, `Zod casa=${casaValor}`).toBe(true);
      expect(votacoesDasLinhas([linha]), `rápido casa=${casaValor}`).toEqual([votacaoDaLinha(LinhaVotacao.parse(linha))]);
    }

    for (const resultadoValor of RESULTADOS) {
      const linha = { ...linhaVotacaoValida, resultado: resultadoValor };
      expect(LinhaVotacao.safeParse(linha).success, `Zod resultado=${resultadoValor}`).toBe(true);
      expect(votacoesDasLinhas([linha]), `rápido resultado=${resultadoValor}`).toEqual([
        votacaoDaLinha(LinhaVotacao.parse(linha)),
      ]);
    }
  });

  it('LinhaVoto: todas as chaves do shape têm paridade de cobertura, tipo, nulidade e enums', () => {
    verificarParidadePorShape('LinhaVoto', LinhaVoto, votosDasLinhas, votoDaLinha, [
      { rotulo: 'padrão', linha: linhaVotoValido },
    ]);

    for (const categoriaValor of CATEGORIAS_VOTO) {
      const linha = { ...linhaVotoValido, categoria: categoriaValor };
      expect(LinhaVoto.safeParse(linha).success, `Zod categoria=${categoriaValor}`).toBe(true);
      expect(votosDasLinhas([linha]), `rápido categoria=${categoriaValor}`).toEqual([votoDaLinha(LinhaVoto.parse(linha))]);
    }
  });
});
