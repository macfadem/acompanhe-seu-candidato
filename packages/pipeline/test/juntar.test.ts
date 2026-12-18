import { describe, expect, it } from 'vitest';
import { coletaVazia, juntarColetas, ordenarColeta } from '../src/juntar.js';
import type { Aviso, Coleta, Parlamentar, Votacao, Voto } from '../src/tipos.js';

function criarVotacao(id: string, data: string, dataHora: string | null = null): Votacao {
  const [casa, idCasa = id] = id.split(':') as ['camara' | 'senado', string];
  return {
    id,
    casa,
    idCasa,
    data,
    dataHora,
    orgao: 'PLEN',
    descricao: `Votação ${id}`,
    resultado: 'aprovada',
    secreta: false,
    nominal: true,
    proposicao: null,
    placar: null,
    urlFonte: `https://exemplo.leg.br/${id}`,
    urlApi: `https://api.exemplo.leg.br/${id}`,
  };
}

function criarParlamentar(id: string, referenciaData: string, partido = 'PART'): Parlamentar {
  const [casa, idCasa = id] = id.split(':') as ['camara' | 'senado', string];
  return {
    id,
    casa,
    idCasa,
    nome: `Parlamentar ${id}`,
    partido,
    uf: 'SP',
    referenciaData,
  };
}

function criarVoto(votacaoId: string, parlamentarId: string): Voto {
  return {
    votacaoId,
    parlamentarId,
    categoria: 'sim',
    valorOriginal: 'Sim',
    motivo: null,
    partido: 'PART',
    uf: 'SP',
  };
}

function ordenarReferencia(coleta: Coleta): Coleta {
  const porDataRef = (a: Votacao, b: Votacao) =>
    a.data.localeCompare(b.data) ||
    (a.dataHora ?? '').localeCompare(b.dataHora ?? '') ||
    a.id.localeCompare(b.id);
  const votacoes = [...coleta.votacoes].sort(porDataRef);
  const posicao = new Map(votacoes.map((v, i) => [v.id, i]));
  const votos = [...coleta.votos].sort(
    (a, b) =>
      (posicao.get(a.votacaoId) ?? 0) - (posicao.get(b.votacaoId) ?? 0) ||
      a.parlamentarId.localeCompare(b.parlamentarId),
  );
  const parlamentares = [...coleta.parlamentares].sort((a, b) => a.id.localeCompare(b.id));
  return { votacoes, votos, parlamentares, avisos: coleta.avisos };
}

describe('juntarColetas', () => {
  it('lida com entradas vazias', () => {
    expect(juntarColetas()).toEqual(coletaVazia());
    expect(juntarColetas(coletaVazia(), coletaVazia())).toEqual(coletaVazia());
  });

  it('junta mais de 130.000 votos sem estourar a pilha de argumentos', () => {
    const total = 135_000;
    const votos: Voto[] = [];
    for (let i = 0; i < total; i++) {
      votos.push(criarVoto('camara:1-1', `camara:${100_000 + (i % 513)}`));
    }
    const parteGrande: Coleta = {
      votacoes: [criarVotacao('camara:1-1', '2026-03-01')],
      parlamentares: [criarParlamentar('camara:100000', '2026-03-01')],
      votos,
      avisos: [],
    };

    const resultado = juntarColetas(parteGrande);
    expect(resultado.votos).toHaveLength(total);
    expect(resultado.votacoes).toHaveLength(1);
    expect(resultado.parlamentares).toHaveLength(1);
  });

  it('mantém o registro mais recente de cada parlamentar e preserva a ordem dos avisos', () => {
    const aviso1: Aviso = { tipo: 'votos_indisponiveis', votacaoId: 'camara:1-1', detalhe: 'a1' };
    const aviso2: Aviso = { tipo: 'placar_divergente', votacaoId: 'senado:2', detalhe: 'a2' };

    const c1: Coleta = {
      votacoes: [criarVotacao('camara:1-1', '2026-01-10')],
      parlamentares: [
        criarParlamentar('camara:10', '2026-02-01', 'NOVO'),
        criarParlamentar('camara:20', '2026-01-10', 'ANTIGO'),
      ],
      votos: [],
      avisos: [aviso1],
    };
    const c2: Coleta = {
      votacoes: [criarVotacao('senado:2', '2026-02-10')],
      parlamentares: [
        criarParlamentar('camara:10', '2026-01-15', 'VELHO'),
        criarParlamentar('camara:20', '2026-02-10', 'ATUAL'),
      ],
      votos: [],
      avisos: [aviso2],
    };

    const juntada = juntarColetas(c1, c2);
    expect(juntada.avisos).toEqual([aviso1, aviso2]);
    expect(juntada.parlamentares.find((p) => p.id === 'camara:10')?.partido).toBe('NOVO');
    expect(juntada.parlamentares.find((p) => p.id === 'camara:20')?.partido).toBe('ATUAL');
  });
});

describe('ordenarColeta', () => {
  it('lida com coleta vazia e com votos órfãos sem votações', () => {
    expect(ordenarColeta(coletaVazia())).toEqual(coletaVazia());

    const soOrfaos: Coleta = {
      votacoes: [],
      parlamentares: [],
      votos: [criarVoto('camara:inexistente', 'camara:300'), criarVoto('senado:inexistente', 'camara:100')],
      avisos: [],
    };
    const ordenada = ordenarColeta(soOrfaos);
    expect(ordenada.votos.map((v) => v.parlamentarId)).toEqual(['camara:100', 'camara:300']);
    expect(JSON.stringify(ordenada)).toBe(JSON.stringify(ordenarReferencia(soOrfaos)));
  });

  it('envia votos com votacaoId órfão para o balde 0 e ordena junto com votacoes[0] por parlamentarId', () => {
    const coleta: Coleta = {
      votacoes: [
        criarVotacao('senado:20', '2026-05-02', '2026-05-02T19:00:00'),
        criarVotacao('camara:10-1', '2026-05-01', '2026-05-01T18:00:00'),
      ],
      parlamentares: [],
      votos: [
        criarVoto('senado:20', 'senado:1'),
        criarVoto('camara:10-1', 'camara:300'),
        criarVoto('camara:orfa', 'camara:200'),
        criarVoto('camara:10-1', 'camara:100'),
      ],
      avisos: [],
    };

    const ordenada = ordenarColeta(coleta);
    expect(ordenada.votacoes.map((v) => v.id)).toEqual(['camara:10-1', 'senado:20']);
    expect(ordenada.votos.map((v) => `${v.votacaoId}/${v.parlamentarId}`)).toEqual([
      'camara:10-1/camara:100',
      'camara:orfa/camara:200',
      'camara:10-1/camara:300',
      'senado:20/senado:1',
    ]);
    expect(JSON.stringify(ordenada)).toBe(JSON.stringify(ordenarReferencia(coleta)));
  });

  it('mantém o último índice em caso de votacao.id duplicado', () => {
    const coleta: Coleta = {
      votacoes: [
        criarVotacao('camara:dup', '2026-04-01', '2026-04-01T10:00:00'),
        criarVotacao('camara:meio', '2026-04-02', '2026-04-02T10:00:00'),
        criarVotacao('camara:dup', '2026-04-03', '2026-04-03T10:00:00'),
      ],
      parlamentares: [],
      votos: [
        criarVoto('camara:dup', 'camara:2'),
        criarVoto('camara:meio', 'camara:1'),
        criarVoto('camara:dup', 'camara:1'),
        criarVoto('camara:orfa', 'camara:9'),
      ],
      avisos: [],
    };

    const ordenada = ordenarColeta(coleta);
    expect(ordenada.votos.map((v) => `${v.votacaoId}/${v.parlamentarId}`)).toEqual([
      'camara:orfa/camara:9',
      'camara:meio/camara:1',
      'camara:dup/camara:1',
      'camara:dup/camara:2',
    ]);
    expect(JSON.stringify(ordenada)).toBe(JSON.stringify(ordenarReferencia(coleta)));
  });

  it('produz saída JSON idêntica à ordenação global com localeCompare e não muta a entrada', () => {
    const avisos: Aviso[] = [{ tipo: 'orgao_nao_informado', votacaoId: 'senado:7092', detalhe: 'd' }];
    const coleta: Coleta = {
      votacoes: [
        criarVotacao('senado:7095', '2026-06-16', '2026-06-16T18:30:00'),
        criarVotacao('camara:2382675-97', '2026-06-10', '2026-06-10T18:00:00'),
        criarVotacao('camara:2382675-10', '2026-06-10', null),
        criarVotacao('senado:7092', '2026-06-10', '2026-06-10T18:00:00'),
        criarVotacao('camara:2382675-9', '2026-06-09', '2026-06-09T17:00:00'),
      ],
      parlamentares: [
        criarParlamentar('senado:5672', '2026-06-16'),
        criarParlamentar('camara:204480', '2026-06-10'),
        criarParlamentar('camara:100001', '2026-06-09'),
        criarParlamentar('senado:1001', '2026-06-10'),
      ],
      votos: [
        criarVoto('senado:7095', 'senado:5672'),
        criarVoto('camara:2382675-97', 'camara:204480'),
        criarVoto('camara:2382675-97', 'camara:100001'),
        criarVoto('camara:2382675-10', 'camara:204480'),
        criarVoto('senado:7092', 'senado:5672'),
        criarVoto('senado:7092', 'senado:1001'),
        criarVoto('camara:2382675-9', 'camara:204480'),
      ],
      avisos,
    };

    const snapshotEntrada = JSON.stringify(coleta);
    const ordenada = ordenarColeta(coleta);
    const referencia = ordenarReferencia(coleta);

    expect(JSON.stringify(ordenada)).toBe(JSON.stringify(referencia));
    expect(ordenada.avisos).toBe(avisos);
    expect(JSON.stringify(coleta)).toBe(snapshotEntrada);
  });
});
