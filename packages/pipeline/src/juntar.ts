import type { Coleta, Parlamentar, Votacao, Voto } from './tipos.js';

export function coletaVazia(): Coleta {
  return { votacoes: [], parlamentares: [], votos: [], avisos: [] };
}

/**
 * Junta coletas parciais. Para cada parlamentar fica o registro da votação mais recente
 * (nome, partido e UF podem mudar ao longo do mandato).
 */
export function juntarColetas(...coletas: Coleta[]): Coleta {
  const parlamentares = new Map<string, Parlamentar>();
  const resultado = coletaVazia();
  for (const c of coletas) {
    for (const v of c.votacoes) resultado.votacoes.push(v);
    for (const v of c.votos) resultado.votos.push(v);
    for (const a of c.avisos) resultado.avisos.push(a);
    for (const p of c.parlamentares) {
      const atual = parlamentares.get(p.id);
      if (!atual || p.referenciaData >= atual.referenciaData) parlamentares.set(p.id, p);
    }
  }
  resultado.parlamentares = [...parlamentares.values()];
  return resultado;
}

/** Comparação por unidade de código UTF-16 para datas ISO e IDs ASCII. */
const compararTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const porData = (a: Votacao, b: Votacao) =>
  compararTexto(a.data, b.data) ||
  compararTexto(a.dataHora ?? '', b.dataHora ?? '') ||
  compararTexto(a.id, b.id);

const porParlamentar = (a: Voto, b: Voto) => compararTexto(a.parlamentarId, b.parlamentarId);

/** Ordem estável (data, hora, id) para que execuções iguais gerem arquivos iguais. */
export function ordenarColeta(coleta: Coleta): Coleta {
  const votacoes = [...coleta.votacoes].sort(porData);
  const primeiroBalde: Voto[] = [];
  const baldes: Voto[][] = [];
  const baldePorVotacao = new Map<string, Voto[]>();
  for (const v of votacoes) {
    const balde: Voto[] = baldes.length === 0 ? primeiroBalde : [];
    baldes.push(balde);
    baldePorVotacao.set(v.id, balde);
  }
  if (baldes.length === 0) baldes.push(primeiroBalde);

  for (const voto of coleta.votos) {
    (baldePorVotacao.get(voto.votacaoId) ?? primeiroBalde).push(voto);
  }

  const votos: Voto[] = [];
  for (const balde of baldes) {
    if (balde.length > 1) balde.sort(porParlamentar);
    for (const voto of balde) votos.push(voto);
  }

  const parlamentares = [...coleta.parlamentares].sort((a, b) => compararTexto(a.id, b.id));
  return { votacoes, votos, parlamentares, avisos: coleta.avisos };
}
