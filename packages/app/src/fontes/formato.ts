/**
 * O que o site lê de um arquivo da coleta: só os campos que ele mostra (os avisos ficam de
 * fora) e com uma exigência a mais — todo link precisa ser http(s), porque vira `href`.
 */
import { z } from 'zod';
import {
  ArquivoColetaCompleto,
  conferirReferencias,
  ProposicaoArquivo,
  VotacaoArquivo,
} from '@acompanhe/pipeline/arquivo-coleta';

const RE_LINK_HTTP = /^https?:\/\//i;

export function ehLinkHttp(v: string): boolean {
  return RE_LINK_HTTP.test(v) && URL.canParse(v);
}

export const link = z.string('link precisa ser http(s)').refine(ehLinkHttp, 'link precisa ser http(s)');

const VotacaoLida = VotacaoArquivo.safeExtend({
  proposicao: ProposicaoArquivo.extend({ url: link.nullable() }).nullable(),
  urlFonte: link,
});

export const ColetaLida = ArquivoColetaCompleto.omit({ avisos: true }).extend({
  votacoes: z.array(VotacaoLida),
});
export type ColetaLida = z.infer<typeof ColetaLida>;

export { conferirReferencias };

// Na compilação: o arquivo que o pipeline grava tem tudo o que o site lê.
type Confere<T extends true> = T;
export type _ArquivoDoPipelineCabeNoSite = Confere<ArquivoColetaCompleto extends ColetaLida ? true : false>;
