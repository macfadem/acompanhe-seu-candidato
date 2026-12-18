/**
 * Regras determinísticas de calendário para eleições federais e legislaturas da Câmara.
 *
 * - Eleições federais no Brasil acontecem a cada 4 anos a partir de 2018 (2018, 2022, 2026, 2030…).
 * - Renovação do Senado alterna entre 2/3 (54 vagas, 2 por eleitor: 2018, 2026, 2034…)
 *   e 1/3 (27 vagas, 1 por eleitor: 2022, 2030, 2038…).
 * - Legislaturas da Câmara dos Deputados iniciam em 1º de fevereiro do ano seguinte à eleição
 *   (57ª: 2023-02-01 a 2027-01-31; 58ª: 2027-02-01 a 2031-01-31…).
 */
import {
  DEPUTADOS_FEDERAIS,
  eleicaoAtual,
  eleicaoFederalValida,
  hojeEmBrasilia,
  PRIMEIRA_ELEICAO,
  type RegrasEleicao,
  regrasEleicao,
  type RenovacaoSenado,
  UFS_BRASIL,
  ULTIMA_ELEICAO,
  validarAnoEleicao,
  validarData,
} from '@acompanhe/dominio';

export {
  DEPUTADOS_FEDERAIS,
  eleicaoAtual,
  eleicaoFederalValida,
  PRIMEIRA_ELEICAO,
  type RegrasEleicao,
  regrasEleicao,
  type RenovacaoSenado,
  UFS_BRASIL,
  ULTIMA_ELEICAO,
  validarAnoEleicao,
};

/** A 57ª legislatura tomou posse em 01/02/2023. */
const LEGISLATURA_REFERENCIA = 57;
const ANO_POSSE_REFERENCIA = 2023;

/** Data-limite do cron diário pós-posse para uma eleição federal (`<ano + 1>-02-15`). */
export function dataCorteCronEleicao(ano: number): string {
  validarAnoEleicao(ano);
  return `${ano + 1}-02-15`;
}

/**
 * Legislatura ativa da Câmara dos Deputados na data em Brasília (AAAA-MM-DD).
 * Vira em 1º de fevereiro do ano seguinte a cada eleição federal (57 até 2027-01-31; 58 a partir de 2027-02-01).
 */
export function legislaturaAtual(data: string = hojeEmBrasilia()): number {
  validarData(data);
  const ano = Number(data.slice(0, 4));
  const mes = Number(data.slice(5, 7));
  const anoEfetivo = mes < 2 ? ano - 1 : ano;
  return LEGISLATURA_REFERENCIA + Math.floor((anoEfetivo - ANO_POSSE_REFERENCIA) / 4);
}

/**
 * Janela padrão de legislaturas da Câmara a consultar a partir da legislatura ativa:
 * 1 futura (`atual + 1`), a atual e 2 anteriores (`atual - 1`, `atual - 2`).
 */
export function legislaturasPadrao(atual: number = legislaturaAtual()): number[] {
  if (!Number.isInteger(atual) || atual < 3) {
    throw new Error(`Legislatura atual inválida: ${atual}`);
  }
  return [atual + 1, atual, atual - 1, atual - 2];
}
