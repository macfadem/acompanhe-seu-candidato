import { describe, expect, it } from 'vitest';
import {
  dataCorteCronEleicao,
  DEPUTADOS_FEDERAIS,
  eleicaoAtual,
  eleicaoFederalValida,
  legislaturaAtual,
  legislaturasPadrao,
  regrasEleicao,
  validarAnoEleicao,
} from '../src/ciclo.js';

describe('calendário eleitoral federal', () => {
  it('valida apenas anos de eleição federal (ciclo de 4 anos de 2018 a 2100)', () => {
    for (const ano of [2018, 2022, 2026, 2030, 2034, 2098]) {
      expect(eleicaoFederalValida(ano)).toBe(true);
      expect(validarAnoEleicao(ano)).toBe(ano);
    }
    for (const invalido of [2014, 2017, 2020, 2024, 2025, 2027, 2028, 2029, 2102, 2026.5, Number.NaN]) {
      expect(eleicaoFederalValida(invalido)).toBe(false);
      expect(() => validarAnoEleicao(invalido)).toThrow(/inválido/);
    }
  });

  it('deriva a eleição atual e a data de corte pós-posse a partir da data em Brasília', () => {
    expect(eleicaoAtual('2026-10-04')).toBe(2026);
    expect(eleicaoAtual('2027-01-31')).toBe(2026);
    expect(eleicaoAtual('2027-02-01')).toBe(2026);
    expect(eleicaoAtual('2029-12-31')).toBe(2026);
    expect(eleicaoAtual('2030-01-01')).toBe(2030);
    expect(eleicaoAtual('2031-02-15')).toBe(2030);

    expect(dataCorteCronEleicao(2026)).toBe('2027-02-15');
    expect(dataCorteCronEleicao(2030)).toBe('2031-02-15');
  });

  it('alterna renovação do Senado entre 2/3 (54 vagas, 2 por eleitor) e 1/3 (27 vagas, 1 por eleitor)', () => {
    expect(regrasEleicao(2018)).toEqual({
      ano: 2018,
      renovacaoSenado: 'dois_tercos',
      senadoresPorEleitor: 2,
      eleitosEsperados: { deputado_federal: DEPUTADOS_FEDERAIS, senador: 54 },
    });
    expect(regrasEleicao(2022)).toEqual({
      ano: 2022,
      renovacaoSenado: 'um_terco',
      senadoresPorEleitor: 1,
      eleitosEsperados: { deputado_federal: DEPUTADOS_FEDERAIS, senador: 27 },
    });
    expect(regrasEleicao(2026)).toEqual({
      ano: 2026,
      renovacaoSenado: 'dois_tercos',
      senadoresPorEleitor: 2,
      eleitosEsperados: { deputado_federal: DEPUTADOS_FEDERAIS, senador: 54 },
    });
    expect(regrasEleicao(2030)).toEqual({
      ano: 2030,
      renovacaoSenado: 'um_terco',
      senadoresPorEleitor: 1,
      eleitosEsperados: { deputado_federal: DEPUTADOS_FEDERAIS, senador: 27 },
    });
  });
});

describe('legislaturas da Câmara dos Deputados', () => {
  it('vira exatamente em 1º de fevereiro de todo ano pós-eleitoral', () => {
    expect(legislaturaAtual('2023-01-31')).toBe(56);
    expect(legislaturaAtual('2023-02-01')).toBe(57);
    expect(legislaturaAtual('2026-12-31')).toBe(57);
    expect(legislaturaAtual('2027-01-31')).toBe(57);
    expect(legislaturaAtual('2027-02-01')).toBe(58);
    expect(legislaturaAtual('2031-01-31')).toBe(58);
    expect(legislaturaAtual('2031-02-01')).toBe(59);
  });

  it('calcula a janela padrão com 1 futura, a atual e 2 anteriores', () => {
    expect(legislaturasPadrao(57)).toEqual([58, 57, 56, 55]);
    expect(legislaturasPadrao(58)).toEqual([59, 58, 57, 56]);
    expect(() => legislaturasPadrao(2)).toThrow(/inválida/);
  });
});
