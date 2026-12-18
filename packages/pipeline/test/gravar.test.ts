import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizarVotacaoCamara } from '../src/camara.js';
import { type ConexaoSql, gravarColeta } from '../src/gravar.js';
import { normalizarRespostaSenado, RespostaVotacoesSenado } from '../src/senado.js';
import type { Coleta } from '../src/tipos.js';
import { gravarCandidatos } from '../src/tse/gravar-candidatos.js';
import { validar } from '../src/validar.js';
import { gravarVinculos } from '../src/vinculo/gravar-vinculos.js';
import { fixture } from './apoio.js';
import { bancoEmMemoria, contar } from './banco-apoio.js';

const coletaSenado = (): Coleta =>
  normalizarRespostaSenado(validar(RespostaVotacoesSenado, fixture('senado-votacao-2026-06.json'), 'fixture'));

describe('gravarColeta (Postgres em memória com as migrações)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await bancoEmMemoria();
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await db.exec('truncate public.voto, public.votacao, public.parlamentar');
  });

  it('grava tudo numa transação e informa o que entrou', async () => {
    const resultado = await gravarColeta(db, coletaSenado(), { tamanhoLote: 50 });
    expect(resultado).toEqual({
      parlamentares: 81,
      votacoesNovas: 3,
      votacoesAtualizadas: 0,
      votacoesMantidas: 0,
      votos: 243,
    });
    expect(await contar(db, 'voto')).toBe(243);
  });

  it('pode rodar de novo sem duplicar nada', async () => {
    await gravarColeta(db, coletaSenado());
    const segunda = await gravarColeta(db, coletaSenado());
    expect(segunda).toMatchObject({ votacoesNovas: 0, votacoesAtualizadas: 0, votacoesMantidas: 0 });
    expect(await contar(db, 'parlamentar')).toBe(81);
    expect(await contar(db, 'votacao')).toBe(3);
    expect(await contar(db, 'voto')).toBe(243);
  });

  it('não reescreve linhas idênticas na repetição e incrementa votacoesAtualizadas quando há mudança', async () => {
    type StatsTabela = { relname: string; ins: number; upd: number; del: number };
    const lerStats = async (): Promise<Record<string, { ins: number; upd: number; del: number }>> => {
      await db.query('select pg_stat_force_next_flush()');
      const { rows } = await db.query<StatsTabela>(
        `select relname, n_tup_ins::int as ins, n_tup_upd::int as upd, n_tup_del::int as del
         from pg_stat_user_tables
         where schemaname = 'public' and relname in ('parlamentar', 'votacao', 'voto')`,
      );
      return Object.fromEntries(rows.map((r) => [r.relname, { ins: r.ins, upd: r.upd, del: r.del }]));
    };

    await gravarColeta(db, coletaSenado(), { tamanhoLote: 50 });
    const antesReplay = await lerStats();

    // Repetição idêntica (mesmo com tamanhoLote menor que os 81 votos de cada votação):
    // zero inserts, zero updates e zero deletes nas três tabelas.
    const replay = await gravarColeta(db, coletaSenado(), { tamanhoLote: 50 });
    expect(replay).toEqual({
      parlamentares: 81,
      votacoesNovas: 0,
      votacoesAtualizadas: 0,
      votacoesMantidas: 0,
      votos: 243,
    });
    const depoisReplay = await lerStats();
    for (const tabela of ['parlamentar', 'votacao', 'voto'] as const) {
      expect(depoisReplay[tabela]).toEqual(antesReplay[tabela]);
    }

    // Alterando 1 votação, 1 voto (incluindo coluna anulável), removendo 1 voto e avançando 1 referencia_data:
    const alterada = coletaSenado();
    const votacao = alterada.votacoes.find((v) => v.id === 'senado:7092')!;
    votacao.descricao = `${votacao.descricao} (retificada)`;
    const parlamentar = alterada.parlamentares.find((p) => p.id === 'senado:5672')!;
    parlamentar.referenciaData = '2026-06-20';
    alterada.votos = alterada.votos.filter((v) => !(v.votacaoId === 'senado:7092' && v.parlamentarId === 'senado:5672'));
    const votoAlterado = alterada.votos.find((v) => v.votacaoId === 'senado:7092' && v.parlamentarId === 'senado:5982')!;
    votoAlterado.motivo = 'Justificativa retificada';

    const resultadoAlterada = await gravarColeta(db, alterada, { tamanhoLote: 50 });
    expect(resultadoAlterada).toEqual({
      parlamentares: 81,
      votacoesNovas: 0,
      votacoesAtualizadas: 1,
      votacoesMantidas: 0,
      votos: 242,
    });

    const depoisAlterada = await lerStats();
    expect(depoisAlterada.parlamentar!.upd - depoisReplay.parlamentar!.upd).toBe(1);
    expect(depoisAlterada.votacao!.upd - depoisReplay.votacao!.upd).toBe(1);
    expect(depoisAlterada.voto!.ins - depoisReplay.voto!.ins).toBe(0);
    expect(depoisAlterada.voto!.upd - depoisReplay.voto!.upd).toBe(1);
    expect(depoisAlterada.voto!.del - depoisReplay.voto!.del).toBe(1);

    // Como referencia_data avançou para 2026-06-20, um replay com data antiga (2026-06-16) não sobrescreve partido.
    const antiga = coletaSenado();
    const parlamentarAntigo = antiga.parlamentares.find((p) => p.id === 'senado:5672')!;
    parlamentarAntigo.partido = 'PARTIDO_VELHO';
    await gravarColeta(db, antiga);
    expect(await contar(db, 'parlamentar', `id = 'senado:5672' and partido = 'REPUBLICANOS'`)).toBe(1);
  });

  it('se algo falha no meio, nada é gravado (rollback)', async () => {
    const quebrada = coletaSenado();
    quebrada.parlamentares = quebrada.parlamentares.filter((p) => p.id !== 'senado:5672'); // voto sem parlamentar
    await expect(gravarColeta(db, quebrada)).rejects.toThrow(/foreign key|violates/);
    expect(await contar(db, 'parlamentar')).toBe(0);
    expect(await contar(db, 'votacao')).toBe(0);
  });

  it('substitui os votos de uma votação quando a fonte corrige', async () => {
    await gravarColeta(db, coletaSenado());
    const corrigida = coletaSenado();
    corrigida.votos = corrigida.votos.filter(
      (v) => !(v.votacaoId === 'senado:7092' && v.parlamentarId === 'senado:5672'),
    );
    const voto = corrigida.votos.find((v) => v.votacaoId === 'senado:7092' && v.parlamentarId === 'senado:5982')!;
    voto.categoria = 'nao';
    voto.valorOriginal = 'Não';
    await gravarColeta(db, corrigida);
    expect(await contar(db, 'voto', `votacao_id = 'senado:7092'`)).toBe(80);
    const { rows } = await db.query<{ categoria: string }>(
      `select categoria from public.voto where votacao_id = 'senado:7092' and parlamentar_id = 'senado:5982'`,
    );
    expect(rows[0]?.categoria).toBe('nao');
  });

  it('não apaga votos se uma coleta posterior vier sem eles (ex.: 404 passageiro)', async () => {
    await gravarColeta(db, coletaSenado());
    const semVotos = coletaSenado();
    const v = semVotos.votacoes.find((x) => x.id === 'senado:7092')!;
    v.nominal = false;
    v.placar = null;
    semVotos.votos = semVotos.votos.filter((x) => x.votacaoId !== 'senado:7092');
    const resultado = await gravarColeta(db, semVotos);
    expect(resultado.votacoesMantidas).toBe(1);
    expect(await contar(db, 'voto', `votacao_id = 'senado:7092'`)).toBe(81);
    expect(await contar(db, 'votacao', `id = 'senado:7092' and nominal`)).toBe(1);
  });

  it('votação secreta da Câmara: participação gravada com valor original vazio (null)', async () => {
    const coleta = normalizarVotacaoCamara(
      {
        id: '9999999-2',
        data: '2026-09-02',
        dataHoraRegistro: null,
        siglaOrgao: 'PLEN',
        descricao: 'Votação secreta sintética. Sim: 2; Não: 1; Abstenção: 0; Total: 3.',
        aprovacao: 1,
        proposicaoObjeto: 'PDL 1/2026',
        uriProposicaoObjeto: null,
      },
      null,
      [1, 2, 3].map((i) => ({
        tipoVoto: null,
        deputado_: { id: 900_000 + i, nome: `Deputado Fictício ${i}`, siglaPartido: 'PARTIDO', siglaUf: 'DF' },
      })),
    );
    await gravarColeta(db, coleta);
    expect(await contar(db, 'votacao', `secreta and placar_sim = 2 and placar_nao = 1`)).toBe(1);
    expect(await contar(db, 'voto', `categoria = 'secreto' and valor_original is null`)).toBe(3);
  });

  it('partido/UF só mudam com informação mais recente', async () => {
    await gravarColeta(db, coletaSenado()); // referência: 16/06/2026
    const antiga = coletaSenado();
    const alan = antiga.parlamentares.find((p) => p.id === 'senado:5672')!;
    alan.partido = 'PARTIDO_ANTIGO';
    alan.referenciaData = '2026-06-01';
    await gravarColeta(db, antiga);
    expect(await contar(db, 'parlamentar', `id = 'senado:5672' and partido = 'REPUBLICANOS'`)).toBe(1);

    const nova = coletaSenado();
    const alanNovo = nova.parlamentares.find((p) => p.id === 'senado:5672')!;
    alanNovo.partido = 'PARTIDO_NOVO';
    alanNovo.referenciaData = '2026-07-01';
    await gravarColeta(db, nova);
    expect(await contar(db, 'parlamentar', `id = 'senado:5672' and partido = 'PARTIDO_NOVO'`)).toBe(1);
  });

  it('usa unnest tipado com 1 parâmetro por coluna e envia mais de 1.000 linhas em um único lote', async () => {
    await db.exec('truncate public.vinculo_parlamentar, public.candidato_tse cascade');
    const consultas: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const espiao: ConexaoSql = {
      async query(sql, params) {
        consultas.push({ sql, params });
        return db.query(sql, params);
      },
    };

    const parlamentares = Array.from({ length: 100 }, (_, i) => ({
      id: `camara:${i + 1}`,
      casa: 'camara' as const,
      idCasa: String(i + 1),
      nome: i === 0 ? 'Nome, com "aspas", \\barra\\, {chaves} e NULL' : `Parlamentar ${i + 1}`,
      partido: i % 2 === 0 ? 'PXA' : null,
      uf: i % 2 === 0 ? 'SP' : null,
      referenciaData: '2026-06-16',
    }));
    const votacoes = Array.from({ length: 25 }, (_, i) => ({
      id: `camara:v${i + 1}`,
      casa: 'camara' as const,
      idCasa: `v${i + 1}`,
      data: '2026-06-16',
      dataHora: null,
      orgao: 'PLEN',
      descricao: `Votação ${i + 1}`,
      resultado: 'aprovada' as const,
      secreta: false,
      nominal: true,
      proposicao: null,
      placar: { sim: 100, nao: 0, abstencao: 0 },
      urlFonte: 'https://example.invalid/fonte',
      urlApi: 'https://example.invalid/api',
    }));
    const votos = votacoes.flatMap((v) =>
      parlamentares.map((p) => ({
        votacaoId: v.id,
        parlamentarId: p.id,
        categoria: 'sim' as const,
        valorOriginal: 'Sim',
        motivo: null,
        partido: p.partido,
        uf: p.uf,
      })),
    );

    const resultado = await gravarColeta(espiao, { parlamentares, votacoes, votos, avisos: [] });
    expect(resultado).toEqual({
      parlamentares: 100,
      votacoesNovas: 25,
      votacoesAtualizadas: 0,
      votacoesMantidas: 0,
      votos: 2500,
    });

    // BEGIN + parlamentar (1) + votacao (1) + delete voto (1) + voto (1) + COMMIT = 6 consultas
    // (com o limite antigo de 1.000 linhas, 2.500 votos exigiriam 3 lotes = 8 consultas).
    expect(consultas).toHaveLength(6);
    const insertsColeta = consultas.filter((c) => c.sql.startsWith('insert into '));
    expect(insertsColeta).toHaveLength(3);
    expect(insertsColeta[0]?.sql).toContain('select * from unnest(');
    expect(insertsColeta[0]?.params).toHaveLength(7); // parlamentar: 7 colunas
    expect(insertsColeta[1]?.params).toHaveLength(21); // votacao: 21 colunas
    expect(insertsColeta[2]?.params).toHaveLength(7); // voto: 7 colunas

    // Confere preservação de caracteres especiais e colunas totalmente nulas.
    const { rows: rowsParl } = await db.query<{ nome: string; partido: string | null }>(
      `select nome, partido from public.parlamentar where id = 'camara:1'`,
    );
    expect(rowsParl[0]?.nome).toBe('Nome, com "aspas", \\barra\\, {chaves} e NULL');
    expect(await contar(db, 'votacao', 'data_hora is null')).toBe(25);
    expect(await contar(db, 'voto', 'motivo is null')).toBe(2500);

    // Também verifica gravarCandidatos e gravarVinculos acima de 1.000 linhas.
    consultas.length = 0;
    const candidatos = Array.from({ length: 1200 }, (_, i) => ({
      sqCandidato: String(130000000000 + i),
      ano: 2026,
      cargo: 'deputado_federal' as const,
      uf: 'SP',
      numero: 1000 + i,
      nomeUrna: `CANDIDATO ${i}`,
      nomeCivil: `CANDIDATO CIVIL ${i}`,
      partido: 'PXA',
      federacao: null,
      cdSituacaoTotalizacao: null,
      situacaoTotalizacao: null,
      geradoEmTse: '2026-10-07T09:59:27',
    }));
    const resCand = await gravarCandidatos(espiao, candidatos);
    expect(resCand).toEqual({ novos: 1200, atualizados: 0, mantidos: 0 });
    expect(consultas).toHaveLength(3); // BEGIN + 1 insert unnest + COMMIT
    expect(consultas[1]?.params).toHaveLength(12); // candidato_tse: 12 colunas

    consultas.length = 0;
    const vinculos = candidatos.map((c, i) => ({
      sqCandidato: c.sqCandidato,
      parlamentarId: `camara:${i + 1}`,
      casa: 'camara' as const,
      metodo: 'nome_civil_uf' as const,
    }));
    const resVinc = await gravarVinculos(espiao, 2026, vinculos);
    expect(resVinc).toEqual({ antes: 0, depois: 1200 });
    expect(consultas).toHaveLength(4); // BEGIN + delete + 1 insert unnest + COMMIT
    expect(consultas[2]?.params).toHaveLength(4); // vinculo_parlamentar: 4 colunas

    // Entrada vazia não dispara insert.
    consultas.length = 0;
    expect(await gravarCandidatos(espiao, [])).toEqual({ novos: 0, atualizados: 0, mantidos: 0 });
    expect(consultas.filter((c) => c.sql.startsWith('insert into '))).toHaveLength(0);
  });
});
