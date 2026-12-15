/**
 * Importa deputados federais e senadores do arquivo de candidatos do TSE.
 *
 *   npm run candidatos -- --arquivo /caminho/consulta_cand_2026_BRASIL.csv
 *   npm run candidatos -- --arquivo /caminho/consulta_cand_2030_BRASIL.csv --ano 2030
 *   npm run candidatos -- --arquivo ... --gravar     (grava no banco; precisa de SUPABASE_DB_URL)
 *
 * O CSV sai de consulta_cand_<ano>.zip (https://dadosabertos.tse.jus.br/dataset/candidatos-<ano>).
 * Fonte: TSE. Só dados públicos; CPF, título, e-mail e outros dados pessoais do arquivo não são lidos.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { eleicaoAtual, regrasEleicao, validarAnoEleicao } from './ciclo.js';
import { conectar, explicarErroConexao, lerConfigConexao } from './conexao.js';
import { anotacao, escreverResumoExecucao, noGithubActions } from './github.js';
import { type CargoTse, contarEleitos, contarPorSituacao, fonteTse, lerCandidatos, resumoCandidatos } from './tse/candidatos.js';
import { decodificarLatin1 } from './tse/csv.js';
import { gravarCandidatos } from './tse/gravar-candidatos.js';

const AJUDA = `Uso: npm run candidatos -- --arquivo consulta_cand_<ano>_BRASIL.csv [opções]

  --arquivo CAMINHO   CSV de candidatos do TSE (Latin-1, separado por ";")
  --ano N             ano da eleição federal (padrão: ciclo atual)
  --saida PASTA       onde gravar o JSON normalizado (padrão: dados)
  --gravar            grava no banco (SUPABASE_DB_URL e SUPABASE_DB_CA no ambiente)`;

/** Confere a contagem de eleitos contra as vagas esperadas do ciclo (513 deputados; 54 ou 27 senadores). */
export function conferirEleitos(ano: number, eleitos: Record<CargoTse, number>): string | null {
  const { eleitosEsperados } = regrasEleicao(ano);
  if (
    eleitos.deputado_federal !== eleitosEsperados.deputado_federal ||
    eleitos.senador !== eleitosEsperados.senador
  ) {
    return (
      `Eleitos diferentes do esperado (${eleitosEsperados.deputado_federal} deputados federais e ` +
      `${eleitosEsperados.senador} senadores): ${eleitos.deputado_federal} e ${eleitos.senador}. ` +
      'Pode haver candidatura sub judice — conferir.'
    );
  }
  return null;
}

export function tituloAnotacaoSituacao(ano: number, cargo: CargoTse): string {
  validarAnoEleicao(ano);
  return `TSE ${ano} — ${cargo === 'senador' ? 'senador' : 'deputado federal'} por situação`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      arquivo: { type: 'string' },
      ano: { type: 'string' },
      saida: { type: 'string', default: 'dados' },
      gravar: { type: 'boolean', default: false },
      ajuda: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.ajuda || !values.arquivo) {
    console.log(AJUDA);
    if (!values.ajuda) process.exitCode = 1;
    return;
  }
  const ano = values.ano !== undefined ? validarAnoEleicao(Number(values.ano)) : eleicaoAtual();

  const leitura = lerCandidatos(decodificarLatin1(await readFile(values.arquivo)), ano);
  const eleitos = contarEleitos(leitura.candidatos);
  console.log(
    `${leitura.candidatos.length} candidaturas (deputado federal e senador) de ${leitura.linhas} linhas; ` +
      `eleitos: ${eleitos.deputado_federal} deputados federais, ${eleitos.senador} senadores; avisos: ${leitura.avisos.length}`,
  );

  await mkdir(values.saida, { recursive: true });
  const arquivoSaida = path.join(values.saida, `candidatos_tse_${ano}.json`);
  const conteudo = { geradoEm: new Date().toISOString(), fonte: fonteTse(ano), ...leitura };
  await writeFile(arquivoSaida, `${JSON.stringify(conteudo, null, 2)}\n`, 'utf8');
  console.log(`Gravado em ${arquivoSaida}`);

  const conferencia = conferirEleitos(ano, eleitos);
  if (conferencia) console.warn(conferencia);

  let resumoBanco = '';
  if (values.gravar) {
    const db = await conectar(lerConfigConexao());
    try {
      const r = await gravarCandidatos(db, leitura.candidatos);
      resumoBanco = `Banco: ${r.novos} novos, ${r.atualizados} atualizados, ${r.mantidos} mantidos (o banco já tinha arquivo mais novo).`;
      console.log(resumoBanco);
    } finally {
      await db.fechar();
    }
  }

  if (noGithubActions()) {
    await escreverResumoExecucao(`${resumoCandidatos(leitura, ano)}${resumoBanco ? `\n${resumoBanco}\n` : ''}`);
    for (const cargo of ['deputado_federal', 'senador'] as const) {
      const texto = contarPorSituacao(leitura.candidatos, cargo)
        .map(([situacao, n]) => `${situacao}: ${n}`)
        .join('\n');
      console.log(anotacao('notice', texto, tituloAnotacaoSituacao(ano, cargo)));
    }
    if (leitura.avisos.length > 0) {
      console.log(anotacao('warning', leitura.avisos.map((a) => `${a.tipo}: ${a.detalhe}`).join('\n'), 'Candidatos TSE — avisos'));
    }
    if (conferencia) console.log(anotacao('warning', conferencia, 'Candidatos TSE — conferência'));
  }
}

const executadoDiretamente = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executadoDiretamente) {
  main().catch((erro: unknown) => {
    console.error(explicarErroConexao(erro));
    process.exitCode = 1;
  });
}
