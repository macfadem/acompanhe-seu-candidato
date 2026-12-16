import { type PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ArquivoColetaCompleto } from '../src/arquivo-coleta.js';
import {
  COLUNAS,
  LinhaParlamentar,
  LinhaVotacao,
  LinhaVoto,
  paraLinhasBanco,
  parlamentarDaLinha,
  votacaoDaLinha,
  votoDaLinha,
} from '../src/linhas.js';
import type { Coleta } from '../src/tipos.js';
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
