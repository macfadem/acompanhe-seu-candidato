/**
 * Spike de notícias: mede se a GDELT encontra matérias sobre uma amostra de
 * parlamentares e de votações recentes. Roda no computador ou no GitHub Actions
 * (workflow "Spike de notícias"), onde também escreve o resumo na página da execução.
 *
 *   npm run votacoes -- --de 2026-07-10 --ate 2026-10-07
 *   npm run spike:noticias -- --arquivo dados/votacoes_2026-07-10_2026-10-07.json
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { hojeEmBrasilia } from './datas.js';
import { escreverResumoExecucao, noGithubActions, urlExecucao } from './github.js';
import { criarCliente } from './http.js';
import {
  anotacoesSpike,
  ArquivoColeta,
  executarSpike,
  instrucoesDownload,
  montarAlvos,
  paraCsv,
  paraResumo,
} from './spike/executar.js';
import { validar } from './validar.js';

const AJUDA = `Uso: npm run spike:noticias -- --arquivo dados/votacoes_<de>_<ate>.json [opções]

  --arquivo CAMINHO    saída de "npm run votacoes" (de preferência dos últimos 3 meses)
  --semente N          semente do sorteio (padrão: 20261007)
  --deputados N        quantos deputados sortear (padrão: 14)
  --senadores N        quantos senadores sortear (padrão: 6)
  --votacoes N         quantas votações sortear (padrão: 10)
  --intervalo S        segundos entre consultas (padrão: 6)
  --saida PASTA        onde gravar CSV e resumo (padrão: dados/spike)
  --prazo MIN          para de consultar depois de MIN minutos (padrão: 0 = sem prazo)
  --artefato NOME      nome do artefato no GitHub Actions, citado no resumo (padrão: spike-noticias)`;

export interface DependenciasSpikeCli {
  criarCliente?: typeof criarCliente;
  executarSpike?: typeof executarSpike;
  hojeEmBrasilia?: typeof hojeEmBrasilia;
  agora?: () => Date;
  env?: NodeJS.ProcessEnv;
  stdout?: (linha: string) => void;
  escreverStdout?: (texto: string) => void;
  warn?: (linha: string) => void;
  definirCodigoSaida?: (codigo: number) => void;
}

function inteiro(valor: string, nome: string, minimo: number): number {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < minimo) throw new Error(`--${nome} deve ser um inteiro ≥ ${minimo}`);
  return n;
}

export async function executarSpikeCli(
  argv: readonly string[] = process.argv.slice(2),
  deps: DependenciasSpikeCli = {},
): Promise<void> {
  const criarClienteHttp = deps.criarCliente ?? criarCliente;
  const rodarSpike = deps.executarSpike ?? executarSpike;
  const dataHoje = deps.hojeEmBrasilia ?? hojeEmBrasilia;
  const agora = deps.agora ?? (() => new Date());
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? ((linha: string) => console.log(linha));
  const escreverStdout =
    deps.escreverStdout ??
    ((texto: string) => {
      process.stdout.write(texto);
    });
  const warn = deps.warn ?? ((linha: string) => console.warn(linha));
  const definirCodigoSaida =
    deps.definirCodigoSaida ??
    ((codigo: number) => {
      process.exitCode = codigo;
    });

  const { values } = parseArgs({
    args: [...argv],
    options: {
      arquivo: { type: 'string' },
      semente: { type: 'string', default: '20261007' },
      deputados: { type: 'string', default: '14' },
      senadores: { type: 'string', default: '6' },
      votacoes: { type: 'string', default: '10' },
      intervalo: { type: 'string', default: '6' },
      saida: { type: 'string', default: path.join('dados', 'spike') },
      artefato: { type: 'string', default: 'spike-noticias' },
      prazo: { type: 'string', default: '0' },
      ajuda: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.ajuda || !values.arquivo) {
    stdout(AJUDA);
    if (!values.arquivo && !values.ajuda) definirCodigoSaida(1);
    return;
  }

  const opcoes = {
    semente: inteiro(values.semente, 'semente', 0),
    deputados: inteiro(values.deputados, 'deputados', 0),
    senadores: inteiro(values.senadores, 'senadores', 0),
    votacoes: inteiro(values.votacoes, 'votacoes', 0),
    intervaloMs: inteiro(values.intervalo, 'intervalo', 5) * 1000,
    hoje: dataHoje(),
  };
  const coleta = validar(ArquivoColeta, JSON.parse(await readFile(values.arquivo, 'utf8')), values.arquivo);
  const alvos = montarAlvos(coleta, opcoes);
  if (alvos.length === 0) throw new Error('Nenhum alvo: o arquivo não tem parlamentares nem votações recentes.');
  if (!alvos.some((a) => a.tipo === 'votacao')) {
    warn('Aviso: nenhuma votação dos últimos 85 dias no arquivo; rode a coleta de um período recente.');
  }

  const minutos = Math.ceil((alvos.length * opcoes.intervaloMs) / 60_000);
  stdout(`Consultando a GDELT para ${alvos.length} alvos (~${minutos} min)…`);
  const actions = noGithubActions(env);
  // Limites curtos por consulta: uma GDELT lenta não pode consumir o prazo inteiro.
  const cliente = criarClienteHttp({ tentativas: 4, esperaBaseMs: 10_000, esperaMaxMs: 30_000, timeoutMs: 20_000 });
  const prazoMs = inteiro(values.prazo, 'prazo', 0) * 60_000;
  const resultados = await rodarSpike(alvos, cliente, {
    intervaloMs: opcoes.intervaloMs,
    prazoMs: prazoMs || undefined,
    // No log do Actions, "\r" não reescreve a linha: imprime de 5 em 5.
    aoProgredir: actions
      ? (i) => (i % 5 === 0 || i === alvos.length - 1) && stdout(`${i + 1}/${alvos.length}`)
      : (i) => escreverStdout(`\r${i + 1}/${alvos.length}`),
  });
  if (!actions) escreverStdout('\n');

  await mkdir(values.saida, { recursive: true });
  const base = path.join(values.saida, `spike-noticias_${opcoes.hoje}`);
  await writeFile(`${base}.csv`, paraCsv(resultados), 'utf8');
  const resumo = paraResumo(resultados, {
    arquivo: path.basename(values.arquivo),
    semente: opcoes.semente,
    geradoEm: agora().toISOString(),
  });
  await writeFile(`${base}.md`, resumo, 'utf8');
  stdout(`Gravado: ${base}.csv (para revisar) e ${base}.md (resumo)`);

  if (actions) {
    await escreverResumoExecucao(`${resumo}\n${instrucoesDownload(urlExecucao(env), values.artefato)}`, env);
    for (const comando of anotacoesSpike(resultados)) stdout(comando);
  }
}

// Só roda como programa (os testes importam as funções acima).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  executarSpikeCli().catch((erro: unknown) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  });
}
