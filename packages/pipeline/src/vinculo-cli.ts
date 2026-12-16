/**
 * Liga os candidatos do TSE aos parlamentares da Câmara e do Senado.
 *
 *   npm run vincular -- --candidatos dados/candidatos_tse_2026.json
 *   npm run vincular -- --candidatos dados/candidatos_tse_2026.json --gravar
 *
 * Lê o JSON de "npm run candidatos", baixa as listas oficiais (Câmara e Senado), aplica
 * vinculos-manuais.json e grava dados/vinculos_tse_<ano>.json (e o banco, com --gravar).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ORIGEM_CAMARA } from './camara.js';
import { legislaturaAtual, legislaturasPadrao } from './ciclo.js';
import { conectar, explicarErroConexao, lerConfigConexao } from './conexao.js';
import { anotacao, escreverResumoExecucao, noGithubActions } from './github.js';
import { criarCliente } from './http.js';
import { ORIGEM_SENADO } from './senado.js';
import { ArquivoCandidatos } from './tse/candidatos.js';
import { validar } from './validar.js';
import { ArquivoManuais, casar, type VinculoManual } from './vinculo/casar.js';
import { gravarVinculos } from './vinculo/gravar-vinculos.js';
import { listaCamara, listaSenado } from './vinculo/listas.js';
import { contarPorCargo, eleitosSemVinculo, fontesVinculo, resumoVinculos } from './vinculo/resumo.js';

const MANUAIS_PADRAO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../vinculos-manuais.json');

const AJUDA = `Uso: npm run vincular -- --candidatos dados/candidatos_tse_<ano>.json [opções]

  --candidatos CAMINHO         saída de "npm run candidatos"
  --manuais CAMINHO            ajustes revisados à mão (padrão: packages/pipeline/vinculos-manuais.json)
  --legislatura-atual N        override da legislatura atual da Câmara (padrão: pela data de Brasília)
  --legislaturas N,N,...       override das legislaturas da Câmara (padrão: 1 futura, atual e 2 anteriores)
  --saida PASTA                onde gravar o JSON (padrão: dados)
  --gravar                     grava no banco (SUPABASE_DB_URL e SUPABASE_DB_CA no ambiente)`;

/** Resolve `--legislatura-atual` e `--legislaturas` com fallback determinístico pela data de Brasília. */
export function resolverOpcoesLegislaturas(opcoes: {
  legislaturaAtual?: string;
  legislaturas?: string;
  data?: string;
}): { atual: number; legislaturas: number[] } {
  let atual: number;
  if (opcoes.legislaturaAtual !== undefined) {
    const n = Number(opcoes.legislaturaAtual);
    if (!/^\d+$/.test(opcoes.legislaturaAtual.trim()) || !Number.isInteger(n) || n <= 0) {
      throw new Error(`--legislatura-atual inválida: "${opcoes.legislaturaAtual}" (use um inteiro positivo)`);
    }
    atual = n;
  } else {
    atual = legislaturaAtual(opcoes.data);
  }

  let legislaturas: number[];
  if (opcoes.legislaturas !== undefined) {
    const partes = opcoes.legislaturas
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (partes.length === 0) {
      throw new Error('--legislaturas não pode ser vazio (use inteiros positivos separados por vírgula, ex.: 56,57,58,59)');
    }
    const numeros = partes.map((p) => {
      const n = Number(p);
      if (!/^\d+$/.test(p) || !Number.isInteger(n) || n <= 0) {
        throw new Error(`--legislaturas inválida: "${p}" (use inteiros positivos separados por vírgula)`);
      }
      return n;
    });
    legislaturas = [...new Set(numeros)].sort((a, b) => b - a);
  } else {
    legislaturas = legislaturasPadrao(atual);
  }

  return { atual, legislaturas };
}

/** Formata a lista de legislaturas para log (ex.: "legislaturas 55 a 58" ou "legislaturas 55, 57, 58"). */
export function formatarFaixaLegislaturas(legislaturas: readonly number[]): string {
  const ordenadas = [...new Set(legislaturas)].sort((a, b) => a - b);
  if (ordenadas.length === 0) return 'sem legislaturas';
  if (ordenadas.length === 1) return `legislatura ${ordenadas[0]}`;
  const contigua = ordenadas.every((n, i) => {
    if (i === 0) return true;
    const anterior = ordenadas[i - 1];
    return anterior !== undefined && n === anterior + 1;
  });
  if (contigua) return `legislaturas ${ordenadas[0]} a ${ordenadas[ordenadas.length - 1]}`;
  return `legislaturas ${ordenadas.join(', ')}`;
}

export interface DependenciasVinculoCli {
  criarCliente?: typeof criarCliente;
  listaCamara?: typeof listaCamara;
  listaSenado?: typeof listaSenado;
  conectar?: typeof conectar;
  lerConfigConexao?: typeof lerConfigConexao;
  gravarVinculos?: typeof gravarVinculos;
  agora?: () => Date;
  env?: NodeJS.ProcessEnv;
  stdout?: (linha: string) => void;
  definirCodigoSaida?: (codigo: number) => void;
}

export async function executarVinculoCli(
  argv: readonly string[] = process.argv.slice(2),
  deps: DependenciasVinculoCli = {},
): Promise<void> {
  const criarClienteHttp = deps.criarCliente ?? criarCliente;
  const buscarCamara = deps.listaCamara ?? listaCamara;
  const buscarSenado = deps.listaSenado ?? listaSenado;
  const conectarBanco = deps.conectar ?? conectar;
  const lerConfig = deps.lerConfigConexao ?? lerConfigConexao;
  const gravarNoBanco = deps.gravarVinculos ?? gravarVinculos;
  const agora = deps.agora ?? (() => new Date());
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? ((linha: string) => console.log(linha));
  const definirCodigoSaida =
    deps.definirCodigoSaida ??
    ((codigo: number) => {
      process.exitCode = codigo;
    });

  const { values } = parseArgs({
    args: [...argv],
    options: {
      candidatos: { type: 'string' },
      manuais: { type: 'string', default: MANUAIS_PADRAO },
      'legislatura-atual': { type: 'string' },
      legislaturas: { type: 'string' },
      saida: { type: 'string', default: 'dados' },
      gravar: { type: 'boolean', default: false },
      ajuda: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.ajuda || !values.candidatos) {
    stdout(AJUDA);
    if (!values.ajuda) definirCodigoSaida(1);
    return;
  }

  const { ano, candidatos } = validar(ArquivoCandidatos, JSON.parse(await readFile(values.candidatos, 'utf8')), values.candidatos);
  const manuais: VinculoManual[] = validar(ArquivoManuais, JSON.parse(await readFile(values.manuais, 'utf8')), values.manuais);
  const { atual, legislaturas } = resolverOpcoesLegislaturas({
    legislaturaAtual: values['legislatura-atual'],
    legislaturas: values.legislaturas,
  });

  const cliente = criarClienteHttp({
    tentativas: 5,
    origensPermitidas: [ORIGEM_CAMARA, ORIGEM_SENADO],
    maxBytes: 20 * 1024 * 1024,
  });
  stdout(`Baixando as listas da Câmara (${formatarFaixaLegislaturas(legislaturas)}) e do Senado…`);
  const [camara, senado] = await Promise.all([
    buscarCamara(cliente, { atual, legislaturas }),
    buscarSenado(cliente),
  ]);
  const lista = [...camara, ...senado];
  const resultado = casar(candidatos, lista, manuais);
  const porCargo = contarPorCargo(candidatos, resultado);
  stdout(
    `${resultado.vinculos.length} vínculos; eleitos com id na casa do cargo: ` +
      `${porCargo.deputado_federal.naCasaDoCargo}/${porCargo.deputado_federal.eleitos} deputados, ` +
      `${porCargo.senador.naCasaDoCargo}/${porCargo.senador.eleitos} senadores; sugestões: ${resultado.sugestoes.length}`,
  );

  await mkdir(values.saida, { recursive: true });
  const arquivo = path.join(values.saida, `vinculos_tse_${ano}.json`);
  const conteudo = {
    geradoEm: agora().toISOString(),
    fontes: fontesVinculo(ano),
    ano,
    listas: { camara: lista.filter((p) => p.casa === 'camara').length, senado: lista.filter((p) => p.casa === 'senado').length },
    ...resultado,
    eleitosSemVinculo: eleitosSemVinculo(candidatos, resultado),
  };
  await writeFile(arquivo, `${JSON.stringify(conteudo, null, 2)}\n`, 'utf8');
  stdout(`Gravado em ${arquivo}`);

  let resumoBanco = '';
  if (values.gravar) {
    const db = await conectarBanco(lerConfig());
    try {
      const r = await gravarNoBanco(db, ano, resultado.vinculos);
      resumoBanco = `Banco: ${r.depois} vínculos gravados (antes: ${r.antes}).`;
      stdout(resumoBanco);
    } finally {
      await db.fechar();
    }
  }

  if (noGithubActions(env)) {
    await escreverResumoExecucao(`${resumoVinculos(candidatos, resultado, 40, ano)}${resumoBanco ? `\n${resumoBanco}\n` : ''}`, env);
    const linhas = (['deputado_federal', 'senador'] as const).map((cargo) => {
      const t = porCargo[cargo];
      return `${cargo === 'senador' ? 'Senador' : 'Deputado federal'}: ${t.eleitos} eleitos — ${t.naCasaDoCargo} com id na casa, ${t.soNaOutraCasa} só na outra casa, ${t.semVinculo} sem id, ${t.comSugestao} com sugestão`;
    });
    stdout(anotacao('notice', linhas.join('\n'), 'Vínculo TSE ↔ Câmara/Senado'));
    if (resultado.sugestoes.length > 0) {
      const texto = resultado.sugestoes
        .slice(0, 25)
        .map((s) => `${s.candidato} → ${s.parlamentar} [${s.motivo}; SQ ${s.sqCandidato}]`)
        .join('\n');
      stdout(anotacao('warning', texto, `Vínculo — sugestões para revisar (${resultado.sugestoes.length})`));
    }
  }
}

const executadoDiretamente = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executadoDiretamente) {
  executarVinculoCli().catch((erro: unknown) => {
    console.error(explicarErroConexao(erro));
    process.exitCode = 1;
  });
}
