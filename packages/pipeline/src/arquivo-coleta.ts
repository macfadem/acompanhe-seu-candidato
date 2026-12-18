/**
 * Formato completo do arquivo gerado por `npm run votacoes`. A gravação no banco
 * valida o arquivo inteiro antes de abrir a conexão: arquivo fora do formato não grava nada.
 */
import { z } from 'zod';
import { CATEGORIAS_VOTO, type Coleta, type TipoAviso } from './tipos.js';

const TIPOS_AVISO = [
  'codigo_voto_desconhecido',
  'placar_divergente',
  'votos_indisponiveis',
  'proposicao_nao_identificada',
  'voto_duplicado',
  'orgao_nao_informado',
  'falha_coleta',
  'formato_inesperado',
] as const satisfies readonly TipoAviso[];

export const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
export const RE_UF = /^[A-Z]{2}$/;
export const data = z.string().regex(RE_DATA, 'data no formato AAAA-MM-DD');
export const casa = z.enum(['camara', 'senado']);
export const resultado = z.enum(['aprovada', 'rejeitada', 'indefinido']);
export const uf = z.string().regex(RE_UF, 'UF deve ter 2 letras maiúsculas');
export const ufOpcional = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), uf.nullish());

export const ProposicaoArquivo = z.object({
  sigla: z.string(),
  numero: z.string(),
  ano: z.number().int().nullable(),
  ementa: z.string().nullable(),
  idCasa: z.string().nullable(),
  url: z.string().nullable(),
});

export const ParlamentarArquivo = z
  .object({
    id: z.string().min(1),
    casa,
    idCasa: z.string().min(1),
    nome: z.string().min(1),
    partido: z.string().nullable(),
    uf: uf.nullable(),
    referenciaData: data,
  })
  .superRefine((p, ctx) => {
    if (p.id !== `${p.casa}:${p.idCasa}`) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `id deve ser "${p.casa}:${p.idCasa}"`,
      });
    }
  });

export const VotacaoArquivo = z
  .object({
    id: z.string().min(1),
    casa,
    idCasa: z.string().min(1),
    data,
    dataHora: z.string().nullable(),
    orgao: z.string(),
    descricao: z.string(),
    resultado,
    secreta: z.boolean(),
    nominal: z.boolean(),
    proposicao: ProposicaoArquivo.nullable(),
    placar: z
      .object({ sim: z.number().int().min(0), nao: z.number().int().min(0), abstencao: z.number().int().min(0) })
      .nullable(),
    urlFonte: z.string(),
    urlApi: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.id !== `${v.casa}:${v.idCasa}`) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `id deve ser "${v.casa}:${v.idCasa}"`,
      });
    }
    if (v.nominal && !v.secreta && v.placar === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['placar'],
        message: 'votação nominal aberta exige placar',
      });
    }
  });

export const ArquivoColetaCompleto = z.object({
  geradoEm: z.string().optional(),
  intervalo: z.object({ de: data, ate: data }).optional(),
  parlamentares: z.array(ParlamentarArquivo),
  votacoes: z.array(VotacaoArquivo),
  votos: z.array(
    z.object({
      votacaoId: z.string().min(1),
      parlamentarId: z.string().min(1),
      categoria: z.enum(CATEGORIAS_VOTO),
      valorOriginal: z.string().nullable(),
      motivo: z.string().nullable(),
      partido: z.string().nullable(),
      uf: uf.nullable(),
    }),
  ),
  avisos: z.array(z.object({ tipo: z.enum(TIPOS_AVISO), votacaoId: z.string(), detalhe: z.string() })),
});
export type ArquivoColetaCompleto = z.infer<typeof ArquivoColetaCompleto>;

// Garante, na compilação, que o esquema cobre o tipo Coleta e todos os tipos de aviso.
type Confere<T extends true> = T;
export type _ArquivoEhColeta = Confere<ArquivoColetaCompleto extends Coleta ? true : false>;
export type _TodosOsAvisos = Confere<TipoAviso extends (typeof TIPOS_AVISO)[number] ? true : false>;

/** Conferências que o esquema não expressa: cada voto aponta para votação e parlamentar do arquivo. */
export function conferirReferencias(coleta: Pick<Coleta, 'parlamentares' | 'votacoes' | 'votos'>): string[] {
  if (coleta.votos.length === 0) return [];
  const votacoes = new Set(coleta.votacoes.map((v) => v.id));
  const parlamentares = new Set(coleta.parlamentares.map((p) => p.id));
  const problemas: string[] = [];
  for (const voto of coleta.votos) {
    if (!votacoes.has(voto.votacaoId)) problemas.push(`voto aponta para votação ausente: ${voto.votacaoId}`);
    if (!parlamentares.has(voto.parlamentarId)) problemas.push(`voto aponta para parlamentar ausente: ${voto.parlamentarId}`);
    if (problemas.length >= 10) break;
  }
  return problemas;
}
