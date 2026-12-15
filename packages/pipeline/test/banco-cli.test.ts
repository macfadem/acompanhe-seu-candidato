import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { arquivosDaPasta, lerArquivos, resumoGravacao } from '../src/banco-cli.js';
import { type ConexaoSql, gravarColeta } from '../src/gravar.js';
import { aplicarMigracoes, lerMigracoes, semTransacao } from '../src/migrar.js';
import { gravarCandidatos } from '../src/tse/gravar-candidatos.js';
import { gravarVinculos } from '../src/vinculo/gravar-vinculos.js';
import { arquivoDeColeta, bancoSoComPapeis, coletaSenado, conexaoPglite, contar, PASTA_MIGRACOES } from './banco-apoio.js';

describe('migrações', () => {
  it('aplica em ordem, registra no histórico do Supabase e não repete', async () => {
    const db = await bancoSoComPapeis();
    try {
      const conexao = conexaoPglite(db);
      const migracoes = await lerMigracoes(PASTA_MIGRACOES);
      expect(migracoes.length).toBeGreaterThan(0);

      const primeira = await aplicarMigracoes(conexao, migracoes);
      expect(primeira).toEqual(migracoes.map((m) => `${m.versao}_${m.nome}`));
      expect(await contar(db, 'votacao')).toBe(0);
      expect(await aplicarMigracoes(conexao, migracoes)).toEqual([]);
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from supabase_migrations.schema_migrations');
      expect(rows[0]?.n).toBe(migracoes.length);
    } finally {
      await db.close();
    }
  }, 60_000);

  it('migração com erro é desfeita e não entra no histórico', async () => {
    const db = await bancoSoComPapeis();
    try {
      const conexao = conexaoPglite(db);
      const ruim = [{ versao: '20990101000000', nome: 'quebrada', sql: 'create table public.t (id int); select * from tabela_que_nao_existe;' }];
      await expect(aplicarMigracoes(conexao, ruim)).rejects.toThrow(/20990101000000_quebrada/);
      const { rows } = await db.query<{ t: string | null }>("select to_regclass('public.t')::text as t");
      expect(rows[0]?.t).toBeNull();
      expect(await aplicarMigracoes(conexao, [])).toEqual([]);
    } finally {
      await db.close();
    }
  }, 60_000);

  it('reconhece a diretiva inicial -- no-transaction e mantém transação como padrão', () => {
    expect(semTransacao('-- no-transaction\ncreate index concurrently idx on t (a);')).toBe(true);
    expect(semTransacao('\uFEFF\n  -- Comentário\r\n  --   NO-TRANSACTION  \r\ncreate index concurrently idx on t (a);')).toBe(true);
    expect(semTransacao('create table t (id int);\n-- no-transaction')).toBe(false);
    expect(semTransacao('create table t (id int);')).toBe(false);
    expect(semTransacao('-- no-transaction-extra\ncreate table t (id int);')).toBe(false);
  });

  it('adquire trava consultiva antes de ler histórico, respeita -- no-transaction e libera trava no finally', async () => {
    const comandos: string[] = [];
    const mockDb: ConexaoSql = {
      async query(sql) {
        comandos.push(sql);
        if (sql.startsWith('select version from supabase_migrations.schema_migrations')) return { rows: [] };
        return { rows: [] };
      },
    };

    const aplicadas = await aplicarMigracoes(mockDb, [
      { versao: '20990101000001', nome: 'transacional', sql: 'create table public.a (id int);' },
      { versao: '20990101000002', nome: 'sem_tx', sql: '-- no-transaction\ncreate index concurrently idx_a on public.a (id);' },
    ]);

    expect(aplicadas).toEqual(['20990101000001_transacional', '20990101000002_sem_tx']);
    expect(comandos[0]).toMatch(/pg_advisory_lock/);
    expect(comandos.at(-1)).toMatch(/pg_advisory_unlock/);

    const idxTransacional = comandos.indexOf('create table public.a (id int);');
    expect(comandos[idxTransacional - 1]).toBe('begin');
    expect(comandos[idxTransacional + 2]).toBe('commit');

    const idxSemTx = comandos.indexOf('-- no-transaction\ncreate index concurrently idx_a on public.a (id);');
    expect(comandos[idxSemTx - 1]).toBe('commit');
    expect(comandos[idxSemTx + 1]).toMatch(/^insert into supabase_migrations\.schema_migrations/);
    expect(comandos[idxSemTx + 2]).toMatch(/pg_advisory_unlock/);
  });

  it('preserva o erro original da migração quando rollback e unlock também falham', async () => {
    const erroOriginal = new Error('falha de DDL original');
    const erroRollback = new Error('conexão encerrada no rollback');
    const erroUnlock = new Error('conexão encerrada no unlock');
    const spyErro = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const mockDb: ConexaoSql = {
        async query(sql) {
          if (sql.includes('create table x')) throw erroOriginal;
          if (sql === 'rollback') throw erroRollback;
          if (sql.includes('pg_advisory_unlock')) throw erroUnlock;
          return { rows: [] };
        },
      };

      const promessa = aplicarMigracoes(mockDb, [{ versao: '20990101000003', nome: 'quebra', sql: 'create table x (id int);' }]);
      await expect(promessa).rejects.toThrow(/20990101000003_quebra: falha de DDL original/);
      await promessa.catch((erro: unknown) => {
        expect((erro as Error).cause).toBe(erroOriginal);
      });
      expect(spyErro).toHaveBeenCalledWith(expect.stringContaining('conexão encerrada no rollback'));
      expect(spyErro).toHaveBeenCalledWith(expect.stringContaining('conexão encerrada no unlock'));
    } finally {
      spyErro.mockRestore();
    }
  });
});

describe('guardas de rollback (preserva erro original quando rollback falha)', () => {
  it('gravarColeta, gravarCandidatos e gravarVinculos relançam o erro original se rollback rejeitar', async () => {
    const spyErro = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const criarMock = (erroOriginal: Error): ConexaoSql => ({
        async query(sql) {
          if (sql === 'begin') return { rows: [] };
          if (sql === 'rollback') throw new Error('conexão caída no rollback');
          throw erroOriginal;
        },
      });

      const erroColeta = new Error('erro original em gravarColeta');
      await expect(gravarColeta(criarMock(erroColeta), coletaSenado())).rejects.toBe(erroColeta);

      const erroCandidatos = new Error('erro original em gravarCandidatos');
      await expect(
        gravarCandidatos(criarMock(erroCandidatos), [
          {
            sqCandidato: '130000000001',
            ano: 2026,
            cargo: 'deputado_federal',
            uf: 'MG',
            numero: 1111,
            nomeUrna: 'TESTE',
            nomeCivil: 'TESTE CIVIL',
            partido: 'PX',
            federacao: null,
            cdSituacaoTotalizacao: null,
            situacaoTotalizacao: null,
            geradoEmTse: '2026-10-07T09:59:27',
          },
        ]),
      ).rejects.toBe(erroCandidatos);

      const erroVinculos = new Error('erro original em gravarVinculos');
      await expect(
        gravarVinculos(criarMock(erroVinculos), 2026, [
          { sqCandidato: '130000000001', parlamentarId: 'camara:1001', casa: 'camara', metodo: 'manual' },
        ]),
      ).rejects.toBe(erroVinculos);

      expect(spyErro).toHaveBeenCalledTimes(3);
      expect(spyErro).toHaveBeenCalledWith(expect.stringContaining('conexão caída no rollback'));
    } finally {
      spyErro.mockRestore();
    }
  });
});

describe('arquivos da coleta', () => {
  it('lê e valida o arquivo inteiro', async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), 'coleta-'));
    const caminho = await arquivoDeColeta(pasta);
    const [lido] = await lerArquivos([caminho]);
    expect(lido?.coleta.votacoes).toHaveLength(3);
    expect(lido?.coleta.votos).toHaveLength(243);
    expect(await arquivosDaPasta(pasta)).toEqual([caminho]);
    expect(await arquivosDaPasta(path.join(pasta, 'nao-existe'))).toEqual([]);
  });

  it('recusa arquivo fora do formato ou com referências quebradas, sem abrir conexão', async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), 'coleta-'));
    const coleta = coletaSenado();
    const categoriaInvalida = await arquivoDeColeta(pasta, 'votacoes_a.json', {
      ...coleta,
      votos: coleta.votos.map((v, i) => (i === 0 ? { ...v, categoria: 'talvez' } : v)),
    });
    await expect(lerArquivos([categoriaInvalida])).rejects.toThrow(/votos\[0\]\.categoria/);

    const orfao = await arquivoDeColeta(pasta, 'votacoes_b.json', {
      ...coleta,
      votos: [...coleta.votos, { ...coleta.votos[0]!, votacaoId: 'senado:999999' }],
    });
    await expect(lerArquivos([orfao])).rejects.toThrow(/votação ausente: senado:999999/);

    const quebrado = path.join(pasta, 'votacoes_c.json');
    await writeFile(quebrado, '{', 'utf8');
    await expect(lerArquivos([quebrado])).rejects.toThrow(/não é um JSON legível/);
  });

  it('resumo da gravação para a página da execução', () => {
    const md = resumoGravacao(
      [{ arquivo: 'dados/votacoes_x.json', resultado: { parlamentares: 81, votacoesNovas: 3, votacoesAtualizadas: 0, votacoesMantidas: 0, votos: 243 } }],
      ['20261007000000_votacoes'],
    );
    expect(md).toContain('| votacoes_x.json | 81 | 3 | 0 | 0 | 243 |');
    expect(md).toContain('`20261007000000_votacoes`');
  });
});
