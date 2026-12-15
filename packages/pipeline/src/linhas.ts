import { z } from 'zod';
import { casa, data, resultado } from './arquivo-coleta.js';
import { CATEGORIAS_VOTO, type Coleta } from './tipos.js';

/** Esquemas das linhas no formato das tabelas de supabase/migrations (snake_case). */
export const LinhaParlamentar = z.object({
  id: z.string().min(1),
  casa,
  id_casa: z.string().min(1),
  nome: z.string().min(1),
  partido: z.string().nullable(),
  uf: z.string().nullable(),
  referencia_data: data,
});
export type LinhaParlamentar = z.infer<typeof LinhaParlamentar>;

export const LinhaVotacao = z.object({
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
});
export type LinhaVotacao = z.infer<typeof LinhaVotacao>;

export const LinhaVoto = z.object({
  votacao_id: z.string().min(1),
  parlamentar_id: z.string().min(1),
  categoria: z.enum(CATEGORIAS_VOTO),
  valor_original: z.string().nullable(),
  motivo: z.string().nullable(),
  partido: z.string().nullable(),
  uf: z.string().nullable(),
});
export type LinhaVoto = z.infer<typeof LinhaVoto>;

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
