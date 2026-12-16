import { z } from 'zod';
import { casa, data, resultado, uf } from './arquivo-coleta.js';
import { CATEGORIAS_VOTO, type Coleta, type Parlamentar, type Votacao, type Voto } from './tipos.js';

/** Esquemas das linhas no formato das tabelas de supabase/migrations (snake_case). */
export const LinhaParlamentar = z
  .object({
    id: z.string().min(1),
    casa,
    id_casa: z.string().min(1),
    nome: z.string().min(1),
    partido: z.string().nullable(),
    uf: uf.nullable(),
    referencia_data: data,
  })
  .superRefine((linha, ctx) => {
    if (linha.id !== `${linha.casa}:${linha.id_casa}`) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `id deve ser "${linha.casa}:${linha.id_casa}"`,
      });
    }
  });
export type LinhaParlamentar = z.infer<typeof LinhaParlamentar>;

export const LinhaVotacao = z
  .object({
    id: z.string().min(1),
    casa,
    id_casa: z.string().min(1),
    data,
    data_hora: z.string().nullable(),
    orgao: z.string(),
    descricao: z.string(),
    resultado,
    secreta: z.boolean(),
    nominal: z.boolean(),
    proposicao_sigla: z.string().nullable(),
    proposicao_numero: z.string().nullable(),
    proposicao_ano: z.number().int().nullable(),
    proposicao_ementa: z.string().nullable(),
    proposicao_id_casa: z.string().nullable(),
    proposicao_url: z.string().nullable(),
    placar_sim: z.number().int().min(0).nullable(),
    placar_nao: z.number().int().min(0).nullable(),
    placar_abstencao: z.number().int().min(0).nullable(),
    url_fonte: z.string(),
    url_api: z.string(),
  })
  .superRefine((linha, ctx) => {
    if (linha.id !== `${linha.casa}:${linha.id_casa}`) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `id deve ser "${linha.casa}:${linha.id_casa}"`,
      });
    }
    if (linha.nominal && !linha.secreta) {
      if (linha.placar_sim === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['placar_sim'],
          message: 'votação nominal aberta exige placar_sim',
        });
      }
      if (linha.placar_nao === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['placar_nao'],
          message: 'votação nominal aberta exige placar_nao',
        });
      }
      if (linha.placar_abstencao === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['placar_abstencao'],
          message: 'votação nominal aberta exige placar_abstencao',
        });
      }
    }
  });
export type LinhaVotacao = z.infer<typeof LinhaVotacao>;

export const LinhaVoto = z.object({
  votacao_id: z.string().min(1),
  parlamentar_id: z.string().min(1),
  categoria: z.enum(CATEGORIAS_VOTO),
  valor_original: z.string().nullable(),
  motivo: z.string().nullable(),
  partido: z.string().nullable(),
  uf: uf.nullable(),
});
export type LinhaVoto = z.infer<typeof LinhaVoto>;

export const COLUNAS = {
  parlamentar: Object.keys(LinhaParlamentar.shape).join(','),
  votacao: Object.keys(LinhaVotacao.shape).join(','),
  voto: Object.keys(LinhaVoto.shape).join(','),
} as const;

export function parlamentarDaLinha(l: LinhaParlamentar): Parlamentar {
  return {
    id: l.id,
    casa: l.casa,
    idCasa: l.id_casa,
    nome: l.nome,
    partido: l.partido,
    uf: l.uf,
    referenciaData: l.referencia_data,
  };
}

export function votacaoDaLinha(l: LinhaVotacao): Votacao {
  return {
    id: l.id,
    casa: l.casa,
    idCasa: l.id_casa,
    data: l.data,
    dataHora: l.data_hora,
    orgao: l.orgao,
    descricao: l.descricao,
    resultado: l.resultado,
    secreta: l.secreta,
    nominal: l.nominal,
    proposicao:
      l.proposicao_sigla !== null && l.proposicao_numero !== null
        ? {
            sigla: l.proposicao_sigla,
            numero: l.proposicao_numero,
            ano: l.proposicao_ano,
            ementa: l.proposicao_ementa,
            idCasa: l.proposicao_id_casa,
            url: l.proposicao_url,
          }
        : null,
    placar:
      l.placar_sim !== null && l.placar_nao !== null && l.placar_abstencao !== null
        ? { sim: l.placar_sim, nao: l.placar_nao, abstencao: l.placar_abstencao }
        : null,
    urlFonte: l.url_fonte,
    urlApi: l.url_api,
  };
}

export function votoDaLinha(l: LinhaVoto): Voto {
  return {
    votacaoId: l.votacao_id,
    parlamentarId: l.parlamentar_id,
    categoria: l.categoria,
    valorOriginal: l.valor_original,
    motivo: l.motivo,
    partido: l.partido,
    uf: l.uf,
  };
}

/** Linhas no formato das tabelas de supabase/migrations (snake_case). */
export interface LinhasBanco {
  parlamentar: LinhaParlamentar[];
  votacao: LinhaVotacao[];
  voto: LinhaVoto[];
}

/** Ordem de gravação: parlamentar → votacao → voto (por causa das chaves estrangeiras). */
export function paraLinhasBanco(coleta: Coleta): LinhasBanco {
  return {
    parlamentar: coleta.parlamentares.map((p) => ({
      id: p.id,
      casa: p.casa,
      id_casa: p.idCasa,
      nome: p.nome,
      partido: p.partido,
      uf: p.uf,
      referencia_data: p.referenciaData,
    })),
    votacao: coleta.votacoes.map((v) => ({
      id: v.id,
      casa: v.casa,
      id_casa: v.idCasa,
      data: v.data,
      data_hora: v.dataHora,
      orgao: v.orgao,
      descricao: v.descricao,
      resultado: v.resultado,
      secreta: v.secreta,
      nominal: v.nominal,
      proposicao_sigla: v.proposicao?.sigla ?? null,
      proposicao_numero: v.proposicao?.numero ?? null,
      proposicao_ano: v.proposicao?.ano ?? null,
      proposicao_ementa: v.proposicao?.ementa ?? null,
      proposicao_id_casa: v.proposicao?.idCasa ?? null,
      proposicao_url: v.proposicao?.url ?? null,
      placar_sim: v.placar?.sim ?? null,
      placar_nao: v.placar?.nao ?? null,
      placar_abstencao: v.placar?.abstencao ?? null,
      url_fonte: v.urlFonte,
      url_api: v.urlApi,
    })),
    voto: coleta.votos.map((v) => ({
      votacao_id: v.votacaoId,
      parlamentar_id: v.parlamentarId,
      categoria: v.categoria,
      valor_original: v.valorOriginal,
      motivo: v.motivo,
      partido: v.partido,
      uf: v.uf,
    })),
  };
}
