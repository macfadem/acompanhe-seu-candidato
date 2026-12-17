import { describe, expect, it } from 'vitest';
import {
  caminhoDoCongresso,
  colunasDaVotacao,
  descreverPalavra,
  diaDaSemana,
  ERRO_MINIMO_DA_BUSCA_DE_VOTACOES,
  erroDaBuscaDeVotacoes,
  formaDaVotacao,
  horaDaVotacao,
  lerFiltrosDoCongresso,
  nomeDoTema,
  temFiltro,
  votosPorPartido,
} from '../src/apresentacao/votacoes';

describe('votosPorPartido', () => {
  const v = (categoria: Parameters<typeof votosPorPartido>[0][number]['voto']['categoria'], partido: string | null) => ({
    voto: { categoria, partido },
  });

  it('conta cada partido por coluna, com o partido da data, e ordena pelo número de registros', () => {
    const linhas = votosPorPartido([
      v('sim', 'PFI'),
      v('nao', 'PEX'),
      v('sim', 'PEX'),
      v('obstrucao', 'PEX'),
      v('abstencao', 'PFI'),
      v('ausente_justificado', 'PDM'),
      v('licenca', 'PDM'),
      v('presidente', 'PDM'),
      v('sim', null),
    ]);
    expect(linhas.map((l) => [l.partido, l.total])).toEqual([
      ['PDM', 3],
      ['PEX', 3],
      ['PFI', 2],
      ['Sem partido informado', 1],
    ]);
    expect(linhas[0]).toMatchObject({ naoVotou: 2, outros: 1, sim: 0 });
    expect(linhas[1]).toMatchObject({ sim: 1, nao: 1, abstencaoOuObstrucao: 1 });
  });

  it('na votação secreta, a participação tem coluna própria', () => {
    const [linha] = votosPorPartido([v('secreto', 'PEX'), v('secreto', 'PEX'), v('nao_compareceu', 'PEX')]);
    expect(linha).toMatchObject({ secreto: 2, naoVotou: 1, sim: 0, nao: 0, total: 3 });
    expect(colunasDaVotacao({ secreta: true })).toEqual(['secreto', 'naoVotou', 'outros']);
    expect(colunasDaVotacao({ secreta: false })).toEqual(['sim', 'nao', 'abstencaoOuObstrucao', 'naoVotou', 'outros']);
  });

  it('sem votos, sem linhas', () => {
    expect(votosPorPartido([])).toEqual([]);
  });
});

describe('filtros do Congresso', () => {
  it('lê o endereço e troca valor desconhecido pelo padrão, sem erro', () => {
    expect(lerFiltrosDoCongresso({})).toEqual({ casa: null, tema: null, mostrar: 'decisoes', busca: '', pagina: 1 });
    expect(lerFiltrosDoCongresso({ casa: 'senado', tema: 'saude', mostrar: 'tudo', q: '  PL 2338 ', pagina: '3' })).toEqual({
      casa: 'senado',
      tema: 'saude',
      mostrar: 'tudo',
      busca: 'PL 2338',
      pagina: 3,
    });
    expect(lerFiltrosDoCongresso({ casa: 'stf', tema: 'futebol', mostrar: 'x', pagina: '-1' })).toEqual({
      casa: null,
      tema: null,
      mostrar: 'decisoes',
      busca: '',
      pagina: 1,
    });
    expect(lerFiltrosDoCongresso({ tema: 'outros', casa: ['camara', 'senado'], pagina: '2.5' })).toMatchObject({
      tema: 'outros',
      casa: 'camara',
      pagina: 1,
    });
    expect(lerFiltrosDoCongresso({ q: 'x'.repeat(200) }).busca).toHaveLength(80);
  });

  it('monta o endereço só com o que não é padrão', () => {
    expect(caminhoDoCongresso({})).toBe('/congresso');
    expect(caminhoDoCongresso({ casa: null, tema: null, mostrar: 'decisoes', busca: '', pagina: 1 })).toBe('/congresso');
    expect(caminhoDoCongresso({ busca: 'pl 1/2026', casa: 'camara', tema: 'saude', mostrar: 'tudo', pagina: 2 })).toBe(
      '/congresso?q=pl+1%2F2026&casa=camara&tema=saude&mostrar=tudo&pagina=2',
    );
  });

  it('valida o tamanho mínimo da busca de votações contando letras e números normalizados', () => {
    expect(erroDaBuscaDeVotacoes('')).toBeUndefined();
    expect(erroDaBuscaDeVotacoes('   ')).toBeUndefined();
    expect(erroDaBuscaDeVotacoes('a')).toBe(ERRO_MINIMO_DA_BUSCA_DE_VOTACOES);
    expect(erroDaBuscaDeVotacoes('á')).toBe(ERRO_MINIMO_DA_BUSCA_DE_VOTACOES);
    expect(erroDaBuscaDeVotacoes('!')).toBe(ERRO_MINIMO_DA_BUSCA_DE_VOTACOES);
    expect(erroDaBuscaDeVotacoes('---')).toBe(ERRO_MINIMO_DA_BUSCA_DE_VOTACOES);
    expect(erroDaBuscaDeVotacoes('a!')).toBe(ERRO_MINIMO_DA_BUSCA_DE_VOTACOES);
    expect(erroDaBuscaDeVotacoes('pl')).toBeUndefined();
    expect(erroDaBuscaDeVotacoes('10')).toBeUndefined();
    expect(erroDaBuscaDeVotacoes('a b')).toBeUndefined();
    expect(erroDaBuscaDeVotacoes('ãe')).toBeUndefined();
  });

  it('sabe quando há filtro (a página e busca curta inválida não contam)', () => {
    expect(temFiltro(lerFiltrosDoCongresso({ pagina: '4' }))).toBe(false);
    expect(temFiltro(lerFiltrosDoCongresso({ q: 'a' }))).toBe(false);
    expect(temFiltro(lerFiltrosDoCongresso({ q: '!' }))).toBe(false);
    expect(temFiltro(lerFiltrosDoCongresso({ q: 'a!' }))).toBe(false);
    expect(temFiltro(lerFiltrosDoCongresso({ q: 'pl' }))).toBe(true);
    expect(temFiltro(lerFiltrosDoCongresso({ mostrar: 'tudo' }))).toBe(true);
    expect(temFiltro(lerFiltrosDoCongresso({ q: 'escola' }))).toBe(true);
    expect(temFiltro(lerFiltrosDoCongresso({ q: 'a', casa: 'camara' }))).toBe(true);
  });
});

describe('textos de apoio', () => {
  it('dia da semana pela data, sem depender do fuso', () => {
    expect(diaDaSemana('2026-12-02')).toBe('quarta-feira');
    expect(diaDaSemana('2026-10-29')).toBe('quinta-feira');
    expect(diaDaSemana('2027-02-01')).toBe('segunda-feira');
    expect(() => diaDaSemana('02/12/2026')).toThrow();
  });

  it('hora da votação, quando a fonte informa', () => {
    expect(horaDaVotacao({ dataHora: '2026-12-02T21:56:10' })).toBe('21:56');
    expect(horaDaVotacao({ dataHora: null })).toBeNull();
  });

  it('forma da votação: secreta, simbólica ou nada (nominal aberta)', () => {
    expect(formaDaVotacao({ secreta: true, nominal: true })).toBe('votação secreta');
    expect(formaDaVotacao({ secreta: false, nominal: false })).toBe('votação simbólica');
    expect(formaDaVotacao({ secreta: false, nominal: true })).toBeNull();
  });

  it('nome dos temas e as palavras como a página de regras mostra', () => {
    expect(nomeDoTema('saude')).toBe('Saúde');
    expect(nomeDoTema('outros')).toBe('Outros assuntos');
    expect(descreverPalavra('hospita*')).toBe('hospita…');
    expect(descreverPalavra('^denomina*')).toBe('denomina… (só no começo da ementa)');
    expect(descreverPalavra('maria da penha')).toBe('maria da penha');
  });
});
