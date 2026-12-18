import { describe, expect, it } from 'vitest';
import {
  DEPUTADOS_FEDERAIS,
  eleicaoAtual,
  eleicaoFederalValida,
  hojeEmBrasilia,
  normalizarTexto,
  PRIMEIRA_ELEICAO,
  regrasEleicao,
  SQ_CANDIDATO_REGEX,
  semAcentos,
  sqCandidatoValido,
  UFS_BRASIL,
  ULTIMA_ELEICAO,
  validarAnoEleicao,
  validarData,
} from '../src/index.js';

describe('ciclo eleitoral federal', () => {
  it('expõe constantes do calendário federal', () => {
    expect(PRIMEIRA_ELEICAO).toBe(2018);
    expect(ULTIMA_ELEICAO).toBe(2100);
    expect(DEPUTADOS_FEDERAIS).toBe(513);
    expect(UFS_BRASIL).toBe(27);
  });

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

  it('deriva a eleição atual a partir da data em Brasília', () => {
    expect(eleicaoAtual('2026-10-04')).toBe(2026);
    expect(eleicaoAtual('2029-12-31')).toBe(2026);
    expect(eleicaoAtual('2030-01-01')).toBe(2030);
    expect(eleicaoAtual('2033-12-31')).toBe(2030);
    expect(eleicaoAtual('2034-01-01')).toBe(2034);
  });

  it('alterna renovação do Senado entre 2/3 e 1/3', () => {
    expect(regrasEleicao(2026)).toEqual({
      ano: 2026,
      renovacaoSenado: 'dois_tercos',
      senadoresPorEleitor: 2,
      eleitosEsperados: { deputado_federal: 513, senador: 54 },
    });
    expect(regrasEleicao(2030)).toEqual({
      ano: 2030,
      renovacaoSenado: 'um_terco',
      senadoresPorEleitor: 1,
      eleitosEsperados: { deputado_federal: 513, senador: 27 },
    });
  });
});

describe('datas em Brasília', () => {
  it('valida datas AAAA-MM-DD reais', () => {
    expect(() => validarData('2028-02-29')).not.toThrow();
    for (const invalida of ['2026-02-30', '2026-6-1', '07/10/2026', '']) {
      expect(() => validarData(invalida)).toThrow();
    }
  });

  it('converte instantes UTC para o dia em Brasília (UTC-3)', () => {
    expect(hojeEmBrasilia(new Date('2026-10-07T02:30:00Z'))).toBe('2026-10-06');
    expect(hojeEmBrasilia(new Date('2026-10-07T03:30:00Z'))).toBe('2026-10-07');
  });
});

describe('SQ_CANDIDATO', () => {
  it('aceita entre 1 e 20 dígitos e rejeita vazio, não-dígitos e acima de 20 dígitos', () => {
    expect(SQ_CANDIDATO_REGEX.source).toBe('^\\d{1,20}$');
    expect(sqCandidatoValido('1')).toBe(true);
    expect(sqCandidatoValido('250002000001')).toBe(true);
    expect(sqCandidatoValido('9'.repeat(20))).toBe(true);

    expect(sqCandidatoValido('')).toBe(false);
    expect(sqCandidatoValido('12a')).toBe(false);
    expect(sqCandidatoValido(' 123 ')).toBe(false);
    expect(sqCandidatoValido('9'.repeat(21))).toBe(false);
  });
});

describe('normalização de texto', () => {
  it('remove acentos e normaliza caixa e espaços sem apagar circunflexo ASCII de padrões', () => {
    expect(semAcentos('Conceição Ávila Órgão')).toBe('Conceicao Avila Orgao');
    expect(normalizarTexto('  JOÃO   D’Ávila ')).toBe('joao d’avila');
    expect(normalizarTexto('Educação   Pública')).toBe('educacao publica');
    expect(normalizarTexto('^denomina*')).toBe('^denomina*');
  });
});
