/**
 * Regras determinísticas de calendário para eleições federais no Brasil.
 *
 * - Eleições federais acontecem a cada 4 anos a partir de 2018 (2018, 2022, 2026, 2030…).
 * - Renovação do Senado alterna entre 2/3 (54 vagas, 2 por eleitor: 2018, 2026, 2034…)
 *   e 1/3 (27 vagas, 1 por eleitor: 2022, 2030, 2038…).
 */
import { hojeEmBrasilia, validarData } from './datas.js';

export const PRIMEIRA_ELEICAO = 2018;
export const ULTIMA_ELEICAO = 2100;
export const DEPUTADOS_FEDERAIS = 513;
export const UFS_BRASIL = 27;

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
