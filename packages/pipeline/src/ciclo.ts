/**
 * Regras determinísticas de calendário para eleições federais e legislaturas da Câmara.
 *
 * - Eleições federais no Brasil acontecem a cada 4 anos a partir de 2018 (2018, 2022, 2026, 2030…).
 * - Renovação do Senado alterna entre 2/3 (54 vagas, 2 por eleitor: 2018, 2026, 2034…)
 *   e 1/3 (27 vagas, 1 por eleitor: 2022, 2030, 2038…).
 * - Legislaturas da Câmara dos Deputados iniciam em 1º de fevereiro do ano seguinte à eleição
 *   (57ª: 2023-02-01 a 2027-01-31; 58ª: 2027-02-01 a 2031-01-31…).
 */
import { hojeEmBrasilia, validarData } from './datas.js';

export const PRIMEIRA_ELEICAO = 2018;
export const ULTIMA_ELEICAO = 2100;
export const DEPUTADOS_FEDERAIS = 513;
export const UFS_BRASIL = 27;

/** A 57ª legislatura tomou posse em 01/02/2023. */
const LEGISLATURA_REFERENCIA = 57;
const ANO_POSSE_REFERENCIA = 2023;

export type RenovacaoSenado = 'dois_tercos' | 'um_terco';

export interface RegrasEleicao {
  ano: number;
  renovacaoSenado: RenovacaoSenado;
  senadoresPorEleitor: 1 | 2;
  eleitosEsperados: {
    deputado_federal: typeof DEPUTADOS_FEDERAIS;
    senador: 27 | 54;
  };
}

/** True se o ano corresponde a uma eleição federal (ciclo de 4 anos de 2018 a 2100). */
export function eleicaoFederalValida(ano: number): boolean {
  return Number.isInteger(ano) && ano >= PRIMEIRA_ELEICAO && ano <= ULTIMA_ELEICAO && (ano - PRIMEIRA_ELEICAO) % 4 === 0;
}

/** Valida o ano de eleição federal ou lança erro claro (rejeita anos municipais como 2028). */
export function validarAnoEleicao(ano: number): number {
  if (!eleicaoFederalValida(ano)) {
    throw new Error(
      `Ano de eleição federal inválido: ${ano} (use anos de eleição federal a cada 4 anos a partir de ${PRIMEIRA_ELEICAO}, ex.: 2026, 2030)`,
    );
  }
  return ano;
}

/** Ano da eleição federal do ciclo em curso para a data em Brasília (AAAA-MM-DD). */
export function eleicaoAtual(data: string = hojeEmBrasilia()): number {
  validarData(data);
  const anoCalendario = Number(data.slice(0, 4));
  const anoEleicao = PRIMEIRA_ELEICAO + Math.floor((anoCalendario - PRIMEIRA_ELEICAO) / 4) * 4;
  return validarAnoEleicao(anoEleicao);
}

/** Data-limite do cron diário pós-posse para uma eleição federal (`<ano + 1>-02-15`). */
export function dataCorteCronEleicao(ano: number): string {
  validarAnoEleicao(ano);
  return `${ano + 1}-02-15`;
}

/** Regras de renovação do Senado e vagas esperadas para um ano de eleição federal. */
export function regrasEleicao(ano: number): RegrasEleicao {
  validarAnoEleicao(ano);
  const doisTercos = (ano - PRIMEIRA_ELEICAO) % 8 === 0;
  const senadoresPorEleitor: 1 | 2 = doisTercos ? 2 : 1;
  const senador: 27 | 54 = doisTercos ? 54 : 27;
  return {
    ano,
    renovacaoSenado: doisTercos ? 'dois_tercos' : 'um_terco',
    senadoresPorEleitor,
    eleitosEsperados: {
      deputado_federal: DEPUTADOS_FEDERAIS,
      senador,
    },
  };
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
