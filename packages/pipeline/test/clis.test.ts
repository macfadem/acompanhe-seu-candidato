import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executarCli } from '../src/cli.js';
import type { ConexaoPg, ConfigConexao } from '../src/conexao.js';
import type { Alvo } from '../src/spike/executar.js';
import { executarSpikeCli } from '../src/spike-noticias.js';
import type { Coleta } from '../src/tipos.js';
import { executarTseCli } from '../src/tse-cli.js';
import { ErroFormato } from '../src/validar.js';
import type { ParlamentarLista } from '../src/vinculo/listas.js';
import { executarVinculoCli } from '../src/vinculo-cli.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_TSE = path.join(AQUI, 'fixtures', 'tse-consulta-cand-2026-sintetico.csv');

const pastasTemporarias: string[] = [];

async function criarPastaTemp(prefixo: string): Promise<string> {
  const pasta = await mkdtemp(path.join(tmpdir(), prefixo));
  pastasTemporarias.push(pasta);
  return pasta;
}

afterEach(async () => {
  while (pastasTemporarias.length > 0) {
    const pasta = pastasTemporarias.pop();
    if (pasta) await rm(pasta, { recursive: true, force: true });
  }
});

function coletaBase(avisos: Coleta['avisos'] = []): Coleta {
  return {
    parlamentares: [
      {
        id: 'camara:1001',
        casa: 'camara',
        idCasa: '1001',
        nome: 'Ana da Saúde',
        partido: 'PXA',
        uf: 'MG',
        referenciaData: '2026-10-01',
      },
      {
        id: 'senado:5001',
        casa: 'senado',
        idCasa: '5001',
        nome: 'Gabi',
        partido: 'PXC',
        uf: 'SP',
        referenciaData: '2026-10-01',
      },
    ],
    votacoes: [
      {
        id: 'camara:9001-1',
        casa: 'camara',
        idCasa: '9001-1',
        data: '2026-10-01',
        dataHora: '2026-10-01T18:00:00',
        orgao: 'PLEN',
        descricao: 'Aprovado o PL 9001/2026.',
        resultado: 'aprovada',
        secreta: false,
        nominal: true,
        proposicao: {
          sigla: 'PL',
          numero: '9001',
          ano: 2026,
          ementa: 'Projeto de exemplo.',
          idCasa: '9001',
          url: 'https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=9001',
        },
        placar: { sim: 1, nao: 0, abstencao: 0 },
        urlFonte: 'https://dadosabertos.camara.leg.br/',
        urlApi: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/9001-1',
      },
    ],
    votos: [
      {
        votacaoId: 'camara:9001-1',
        parlamentarId: 'camara:1001',
        categoria: 'sim',
        valorOriginal: 'Sim',
        motivo: null,
        partido: 'PXA',
        uf: 'MG',
      },
    ],
    avisos,
  };
}

function conexaoFalsa(): { db: ConexaoPg; fechou: () => boolean } {
  let fechado = false;
  return {
    db: {
      async query() {
        return { rows: [] };
      },
      async fechar() {
        fechado = true;
      },
    },
    fechou: () => fechado,
  };
}

const CONFIG_CONEXAO_FALSA: ConfigConexao = {
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: '',
  database: 'postgres',
  ssl: false,
  application_name: 'teste',
  connectionTimeoutMillis: 1_000,
  statement_timeout: 1_000,
};

describe('importação sem efeitos colaterais', () => {
  it('importar cli.ts e spike-noticias.ts não altera process.exitCode nem dispara execução', () => {
    expect(typeof executarCli).toBe('function');
    expect(typeof executarSpikeCli).toBe('function');
    expect(typeof executarTseCli).toBe('function');
    expect(typeof executarVinculoCli).toBe('function');
    expect(process.exitCode).toBeUndefined();
  });
});

describe('cli.ts (votacoes)', () => {
  it('imprime --ajuda sem chamar coletar nem gravar arquivos', async () => {
    const saida: string[] = [];
    const coletar = vi.fn();
    await executarCli(['--ajuda'], { coletar, stdout: (l) => saida.push(l) });
    expect(coletar).not.toHaveBeenCalled();
    expect(saida.join('\n')).toContain('Uso: npm run votacoes -- [opções]');
  });

  it('rejeita flags desconhecidas, --casa inválida e --concorrencia fora da faixa', async () => {
    await expect(executarCli(['--desconhecida'], { coletar: vi.fn() })).rejects.toThrow();
    await expect(executarCli(['--casa', 'assembleia'], { coletar: vi.fn() })).rejects.toThrow(/--casa inválida/);
    await expect(executarCli(['--concorrencia', '9'], { coletar: vi.fn() })).rejects.toThrow(/--concorrencia deve ser um inteiro/);
  });

  it('grava o JSON normalizado e gera resumo e anotações no GitHub Actions', async () => {
    const pasta = await criarPastaTemp('cli-votacoes-');
    const resumoPath = path.join(pasta, 'summary.md');
    const saida: string[] = [];
    const erros: string[] = [];
    const codigos: number[] = [];
    const coletar = vi.fn(async () =>
      coletaBase([{ tipo: 'codigo_voto_desconhecido', votacaoId: 'camara:9001-1', detalhe: 'Valor novo "X"' }]),
    );

    await executarCli(['--de', '2026-10-01', '--ate', '2026-10-07', '--casa', 'camara', '--saida', pasta, '--concorrencia', '2'], {
      coletar,
      agora: () => new Date('2026-10-08T12:00:00.000Z'),
      env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: resumoPath },
      stdout: (l) => saida.push(l),
      stderr: (l) => erros.push(l),
      definirCodigoSaida: (c) => codigos.push(c),
    });

    expect(coletar).toHaveBeenCalledWith({
      de: '2026-10-01',
      ate: '2026-10-07',
      casas: ['camara'],
      concorrencia: 2,
    });
    expect(codigos).toEqual([]);
    expect(erros).toEqual([]);

    const arquivo = path.join(pasta, 'votacoes_2026-10-01_2026-10-07.json');
    const salvo = JSON.parse(await readFile(arquivo, 'utf8')) as Record<string, unknown>;
    expect(salvo).toMatchObject({
      geradoEm: '2026-10-08T12:00:00.000Z',
      intervalo: { de: '2026-10-01', ate: '2026-10-07' },
      casas: ['camara'],
    });
    expect(saida.some((l) => l.startsWith('::warning '))).toBe(true);

    const resumo = await readFile(resumoPath, 'utf8');
    expect(resumo).toContain('2026-10-01');
    expect(resumo).toContain('2026-10-07');
  });

  it('define código de saída 1 quando há aviso formato_inesperado, mas ainda grava o JSON', async () => {
    const pasta = await criarPastaTemp('cli-formato-');
    const saida: string[] = [];
    const erros: string[] = [];
    const codigos: number[] = [];
    const coletar = vi.fn(async () =>
      coletaBase([{ tipo: 'formato_inesperado', votacaoId: 'senado:2026-10-01', detalhe: 'Campo novo' }]),
    );

    await executarCli(['--de', '2026-10-01', '--ate', '2026-10-02', '--saida', pasta], {
      coletar,
      stdout: (l) => saida.push(l),
      stderr: (l) => erros.push(l),
      definirCodigoSaida: (c) => codigos.push(c),
    });

    expect(codigos).toEqual([1]);
    expect(erros.join('\n')).toContain('1 votação(ões) ficaram de fora');
    const arquivo = path.join(pasta, 'votacoes_2026-10-01_2026-10-02.json');
    const salvo = JSON.parse(await readFile(arquivo, 'utf8')) as { avisos: unknown[] };
    expect(salvo.avisos).toHaveLength(1);
  });

  it('falha sem gravar arquivo quando o payload viola ArquivoColetaCompleto ou conferirReferencias', async () => {
    const pastaSchema = await criarPastaTemp('cli-schema-invalido-');
    const invalidaSchema = coletaBase();
    invalidaSchema.votacoes[0]!.data = '01/10/2026';

    await expect(
      executarCli(['--de', '2026-10-01', '--ate', '2026-10-02', '--saida', pastaSchema], {
        coletar: async () => invalidaSchema,
        stdout: () => {},
      }),
    ).rejects.toThrow(ErroFormato);
    expect(await readdir(pastaSchema)).toEqual([]);

    const pastaRef = await criarPastaTemp('cli-ref-invalida-');
    const invalidaRef = coletaBase();
    invalidaRef.votos[0]!.votacaoId = 'camara:inexistente';

    await expect(
      executarCli(['--de', '2026-10-01', '--ate', '2026-10-02', '--saida', pastaRef], {
        coletar: async () => invalidaRef,
        stdout: () => {},
      }),
    ).rejects.toThrow(/referências inválidas/);
    expect(await readdir(pastaRef)).toEqual([]);
  });

  it('janela vazia legítima (sem votações nem avisos) grava JSON válido e sai com código 0', async () => {
    const pasta = await criarPastaTemp('cli-vazia-');
    const codigos: number[] = [];
    await executarCli(['--de', '2026-07-20', '--ate', '2026-07-31', '--saida', pasta], {
      coletar: async () => ({ votacoes: [], parlamentares: [], votos: [], avisos: [] }),
      stdout: () => {},
      definirCodigoSaida: (c) => codigos.push(c),
    });
    expect(codigos).toEqual([]);
    const arquivo = path.join(pasta, 'votacoes_2026-07-20_2026-07-31.json');
    const salvo = JSON.parse(await readFile(arquivo, 'utf8')) as { votacoes: unknown[] };
    expect(salvo.votacoes).toEqual([]);
  });
});

describe('spike-noticias.ts', () => {
  it('imprime --ajuda (sem erro) e define código 1 quando falta --arquivo', async () => {
    const saidaAjuda: string[] = [];
    const codigosAjuda: number[] = [];
    await executarSpikeCli(['--ajuda'], {
      stdout: (l) => saidaAjuda.push(l),
      definirCodigoSaida: (c) => codigosAjuda.push(c),
    });
    expect(saidaAjuda.join('\n')).toContain('Uso: npm run spike:noticias');
    expect(codigosAjuda).toEqual([]);

    const saidaSemArquivo: string[] = [];
    const codigosSemArquivo: number[] = [];
    await executarSpikeCli([], {
      stdout: (l) => saidaSemArquivo.push(l),
      definirCodigoSaida: (c) => codigosSemArquivo.push(c),
    });
    expect(saidaSemArquivo.join('\n')).toContain('Uso: npm run spike:noticias');
    expect(codigosSemArquivo).toEqual([1]);
  });

  it('rejeita flags inválidas e --intervalo menor que 5', async () => {
    const pasta = await criarPastaTemp('spike-invalido-');
    const entrada = path.join(pasta, 'coleta.json');
    await writeFile(entrada, JSON.stringify(coletaBase()), 'utf8');

    await expect(executarSpikeCli(['--nao-existe'])).rejects.toThrow();
    await expect(executarSpikeCli(['--arquivo', entrada, '--intervalo', '2'])).rejects.toThrow(/--intervalo deve ser um inteiro ≥ 5/);
  });

  it('grava CSV e resumo Markdown e publica resumo/anotações no GitHub Actions', async () => {
    const pasta = await criarPastaTemp('spike-ok-');
    const entrada = path.join(pasta, 'votacoes_2026-10-01_2026-10-07.json');
    const saidaPasta = path.join(pasta, 'out');
    const resumoPath = path.join(pasta, 'summary.md');
    await writeFile(entrada, JSON.stringify(coletaBase()), 'utf8');

    const saida: string[] = [];
    const avisos: string[] = [];
    const clienteMock = { getJson: vi.fn(), getTexto: vi.fn() };
    const executarSpikeMock = vi.fn(async (alvos: readonly Alvo[], _cliente, opts) => {
      for (let idx = 0; idx < alvos.length; idx += 1) opts?.aoProgredir?.(idx);
      return alvos.map((alvo) => ({
        alvo,
        materias: [
          {
            titulo: 'Matéria de exemplo',
            url: 'https://exemplo.com/noticia',
            veiculo: 'exemplo.com',
            data: '2026-10-02',
          },
        ],
        erro: null,
      }));
    });

    await executarSpikeCli(
      [
        '--arquivo',
        entrada,
        '--deputados',
        '1',
        '--senadores',
        '1',
        '--votacoes',
        '1',
        '--intervalo',
        '5',
        '--saida',
        saidaPasta,
        '--artefato',
        'spike-teste',
      ],
      {
        criarCliente: () => clienteMock,
        executarSpike: executarSpikeMock,
        hojeEmBrasilia: () => '2026-10-07',
        agora: () => new Date('2026-10-07T15:00:00.000Z'),
        env: {
          GITHUB_ACTIONS: 'true',
          GITHUB_STEP_SUMMARY: resumoPath,
          GITHUB_SERVER_URL: 'https://github.com',
          GITHUB_REPOSITORY: 'macfadem/acompanhe-seu-candidato',
          GITHUB_RUN_ID: '12345',
        },
        stdout: (l) => saida.push(l),
        warn: (l) => avisos.push(l),
      },
    );

    expect(executarSpikeMock).toHaveBeenCalledTimes(1);
    expect(avisos).toEqual([]);

    const csv = await readFile(path.join(saidaPasta, 'spike-noticias_2026-10-07.csv'), 'utf8');
    const md = await readFile(path.join(saidaPasta, 'spike-noticias_2026-10-07.md'), 'utf8');
    expect(csv).toContain('Matéria de exemplo');
    expect(md).toContain('votacoes\\_2026-10-01\\_2026-10-07.json');
    expect(saida.some((l) => l.startsWith('::notice '))).toBe(true);

    const summary = await readFile(resumoPath, 'utf8');
    expect(summary).toContain('spike-teste');
    expect(summary).toContain('https://github.com/macfadem/acompanhe-seu-candidato/actions/runs/12345');
  });
});

describe('tse-cli.ts e vinculo-cli.ts (e round-trip)', () => {
  it('tse-cli: --ajuda, ausência de --arquivo (código 1) e --ano inválido', async () => {
    const saida: string[] = [];
    const codigos: number[] = [];
    await executarTseCli(['--ajuda'], { stdout: (l) => saida.push(l), definirCodigoSaida: (c) => codigos.push(c) });
    expect(saida.join('\n')).toContain('Uso: npm run candidatos');
    expect(codigos).toEqual([]);

    await executarTseCli([], { stdout: () => {}, definirCodigoSaida: (c) => codigos.push(c) });
    expect(codigos).toEqual([1]);

    await expect(executarTseCli(['--arquivo', FIXTURE_TSE, '--ano', '2028'])).rejects.toThrow(/inválido/);
  });

  it('vinculo-cli: --ajuda, ausência de --candidatos (código 1) e --legislatura-atual inválida', async () => {
    const saida: string[] = [];
    const codigos: number[] = [];
    await executarVinculoCli(['--ajuda'], { stdout: (l) => saida.push(l), definirCodigoSaida: (c) => codigos.push(c) });
    expect(saida.join('\n')).toContain('Uso: npm run vincular');
    expect(codigos).toEqual([]);

    await executarVinculoCli([], { stdout: () => {}, definirCodigoSaida: (c) => codigos.push(c) });
    expect(codigos).toEqual([1]);

    const pasta = await criarPastaTemp('vinculo-invalido-');
    const candidatosPath = path.join(pasta, 'candidatos.json');
    await writeFile(candidatosPath, JSON.stringify({ ano: 2026, candidatos: [] }), 'utf8');
    await expect(
      executarVinculoCli(['--candidatos', candidatosPath, '--legislatura-atual', '0'], {
        stdout: () => {},
      }),
    ).rejects.toThrow(/--legislatura-atual inválida/);
  });

  it('round-trip: saída de tse-cli.ts passa na validação de vinculo-cli.ts com listas mockadas, --gravar e resumo no Actions', async () => {
    const pasta = await criarPastaTemp('roundtrip-tse-vinculo-');
    const resumoTsePath = path.join(pasta, 'summary-tse.md');
    const resumoVinculoPath = path.join(pasta, 'summary-vinculo.md');
    const saidaTse: string[] = [];
    const avisosTse: string[] = [];
    const conexaoTse = conexaoFalsa();

    await executarTseCli(['--arquivo', FIXTURE_TSE, '--ano', '2026', '--saida', pasta, '--gravar'], {
      agora: () => new Date('2026-10-08T10:00:00.000Z'),
      lerConfigConexao: () => CONFIG_CONEXAO_FALSA,
      conectar: async () => conexaoTse.db,
      gravarCandidatos: async (_db, candidatos) => ({ novos: candidatos.length, atualizados: 0, mantidos: 0 }),
      env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: resumoTsePath },
      stdout: (l) => saidaTse.push(l),
      warn: (l) => avisosTse.push(l),
    });

    expect(conexaoTse.fechou()).toBe(true);
    expect(avisosTse.some((a) => a.includes('Eleitos diferentes do esperado'))).toBe(true);
    expect(saidaTse.some((l) => l.includes('::notice title=TSE 2026 — deputado federal por situação::'))).toBe(true);
    expect(saidaTse.some((l) => l.includes('::warning title=Candidatos TSE — conferência::'))).toBe(true);
    expect(await readFile(resumoTsePath, 'utf8')).toContain('## Candidatos do TSE 2026');

    const arquivoCandidatos = path.join(pasta, 'candidatos_tse_2026.json');
    const candidatosJson = JSON.parse(await readFile(arquivoCandidatos, 'utf8')) as {
      ano: number;
      candidatos: unknown[];
    };
    expect(candidatosJson.ano).toBe(2026);
    expect(candidatosJson.candidatos).toHaveLength(7);

    const camaraMock: ParlamentarLista[] = [
      {
        id: 'camara:1001',
        casa: 'camara',
        idCasa: '1001',
        nome: 'Ana da Saúde',
        nomeCivil: 'ANA FICTICIA DE SOUZA',
        uf: 'MG',
        partido: 'PXA',
        referencia: '57',
      },
      {
        id: 'camara:1002',
        casa: 'camara',
        idCasa: '1002',
        nome: 'Bruno do Povo',
        nomeCivil: 'BRUNO EXEMPLO DA SILVA JÚNIOR',
        uf: 'MG',
        partido: 'PXB',
        referencia: '57',
      },
      {
        id: 'camara:1003',
        casa: 'camara',
        idCasa: '1003',
        nome: 'Daniel',
        nomeCivil: 'DANIEL DE TAL',
        uf: 'SP',
        partido: 'PXA',
        referencia: '57',
      },
      {
        id: 'camara:1004',
        casa: 'camara',
        idCasa: '1004',
        nome: 'Fernando Exemplar',
        nomeCivil: 'FERNANDO EXEMPLAR',
        uf: 'MG',
        partido: 'PXA',
        referencia: '57',
      },
    ];
    const senadoMock: ParlamentarLista[] = [
      {
        id: 'senado:5001',
        casa: 'senado',
        idCasa: '5001',
        nome: 'Gabi',
        nomeCivil: 'Gabriela Modelo',
        uf: 'SP',
        partido: 'PXC',
        referencia: 'atual',
      },
    ];

    const saidaVinculo: string[] = [];
    const conexaoVinculo = conexaoFalsa();

    await executarVinculoCli(
      [
        '--candidatos',
        arquivoCandidatos,
        '--legislatura-atual',
        '57',
        '--legislaturas',
        '56,57',
        '--saida',
        pasta,
        '--gravar',
      ],
      {
        criarCliente: () => ({ getJson: vi.fn(), getTexto: vi.fn() }),
        listaCamara: async () => camaraMock,
        listaSenado: async () => senadoMock,
        lerConfigConexao: () => CONFIG_CONEXAO_FALSA,
        conectar: async () => conexaoVinculo.db,
        gravarVinculos: async (_db, _ano, vinculos) => ({ antes: 0, depois: vinculos.length }),
        agora: () => new Date('2026-10-08T11:00:00.000Z'),
        env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: resumoVinculoPath },
        stdout: (l) => saidaVinculo.push(l),
      },
    );

    expect(conexaoVinculo.fechou()).toBe(true);

    const arquivoVinculos = path.join(pasta, 'vinculos_tse_2026.json');
    const vinculosJson = JSON.parse(await readFile(arquivoVinculos, 'utf8')) as {
      ano: number;
      listas: { camara: number; senado: number };
      vinculos: Array<{ parlamentarId: string }>;
      sugestoes: Array<{ parlamentarId: string }>;
    };
    expect(vinculosJson.ano).toBe(2026);
    expect(vinculosJson.listas).toEqual({ camara: 4, senado: 1 });
    expect(vinculosJson.vinculos).toHaveLength(4);
    expect(vinculosJson.sugestoes).toHaveLength(1);
    expect(vinculosJson.sugestoes[0]?.parlamentarId).toBe('camara:1002');

    expect(saidaVinculo.some((l) => l.includes('::notice title=Vínculo TSE ↔ Câmara/Senado::'))).toBe(true);
    expect(saidaVinculo.some((l) => l.includes('::warning title=Vínculo — sugestões para revisar (1)::'))).toBe(true);
    const resumoVinculo = await readFile(resumoVinculoPath, 'utf8');
    expect(resumoVinculo).toContain('Banco: 4 vínculos gravados (antes: 0).');
  });

  it('tse-cli: sai com código 1 e não grava JSON quando CSV não vazio gera zero candidatos', async () => {
    const pasta = await criarPastaTemp('tse-sem-candidatos-');
    const resumoPath = path.join(pasta, 'summary.md');
    const saida: string[] = [];
    const avisos: string[] = [];
    const codigos: number[] = [];
    const gravarCandidatos = vi.fn();

    // Fixture tem linhas de 2026; pedir --ano 2030 deixa todas fora do escopo (linhas > 0, candidatos === 0).
    await executarTseCli(['--arquivo', FIXTURE_TSE, '--ano', '2030', '--saida', pasta, '--gravar'], {
      env: { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: resumoPath },
      stdout: (l) => saida.push(l),
      warn: (l) => avisos.push(l),
      definirCodigoSaida: (c) => codigos.push(c),
      gravarCandidatos,
    });

    expect(codigos).toEqual([1]);
    expect(avisos.some((a) => a.includes('Nenhum deputado federal ou senador encontrado para 2030'))).toBe(true);
    expect(saida.some((l) => l.startsWith('::error title=TSE 2030 — nenhum candidato::'))).toBe(true);
    expect(gravarCandidatos).not.toHaveBeenCalled();
    expect(await readdir(pasta)).toEqual(['summary.md']);
  });
});
