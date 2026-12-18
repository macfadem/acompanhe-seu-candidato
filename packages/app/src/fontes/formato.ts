/**
 * O que o site lê de um arquivo da coleta: só os campos que ele mostra (os avisos ficam de
 * fora) e com uma exigência a mais — todo link precisa ser http(s), porque vira `href`.
 */
import { z } from 'zod';
import {
  ArquivoColetaCompleto,
  conferirReferencias as conferirReferenciasDoPipeline,
  ProposicaoArquivo,
  VotacaoArquivo,
} from '@acompanhe/pipeline/arquivo-coleta';

const RE_LINK_HTTP = /^https?:\/\//i;

export function ehLinkHttp(v: string): boolean {
  return RE_LINK_HTTP.test(v) && URL.canParse(v);
}

export const link = z.string('link precisa ser http(s)').refine(ehLinkHttp, 'link precisa ser http(s)');

const ProposicaoLida = ProposicaoArquivo.omit({ idCasa: true }).extend({ url: link.nullable() });

const VotacaoLida = z
  .object(VotacaoArquivo.shape)
  .omit({ orgao: true, urlApi: true })
  .extend({
    proposicao: ProposicaoLida.nullable(),
    urlFonte: link,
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

export const ColetaLida = ArquivoColetaCompleto.omit({ avisos: true }).extend({
  votacoes: z.array(VotacaoLida),
});
export type ColetaLida = z.infer<typeof ColetaLida>;

export function conferirReferencias(coleta: Pick<ColetaLida, 'parlamentares' | 'votacoes' | 'votos'>): string[] {
  return conferirReferenciasDoPipeline(coleta as Parameters<typeof conferirReferenciasDoPipeline>[0]);
}

// Na compilação: o arquivo que o pipeline grava tem tudo o que o site lê.
type Confere<T extends true> = T;
export type _ArquivoDoPipelineCabeNoSite = Confere<ArquivoColetaCompleto extends ColetaLida ? true : false>;
