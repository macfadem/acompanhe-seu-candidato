/**
 * Listas oficiais de parlamentares para o vínculo com os candidatos do TSE.
 *
 * - Câmara: `/deputados?idLegislatura=N` (id, nome, partido, UF) das legislaturas pedidas
 *   + o arquivo deputados.csv, só para o nome civil. O CSV também traz CPF, data de
 *   nascimento e outros dados pessoais: só as colunas `uri` e `nomeCivil` são lidas.
 * - Senado: `/senador/lista/atual` (senadores em exercício).
 *
 * Só dados públicos. Lista menor que o mínimo esperado é erro: um vínculo nunca é
 * apagado por causa de uma resposta incompleta.
 */
import { z } from 'zod';
import { proximaPagina } from '../camara.js';
import { DEPUTADOS_FEDERAIS, legislaturaAtual, legislaturasPadrao } from '../ciclo.js';
import { type ClienteHttp, type ClienteHttpTexto, ErroHttp, limitador } from '../http.js';
import { linhasCsv } from '../tse/csv.js';
import type { Casa } from '../tipos.js';
import { ErroFormato, validar } from '../validar.js';

export const CAMARA_API = 'https://dadosabertos.camara.leg.br/api/v2';
export const CAMARA_CSV_DEPUTADOS = 'https://dadosabertos.camara.leg.br/arquivos/deputados/csv/deputados.csv';
export const SENADO_LISTA_ATUAL = 'https://legis.senado.leg.br/dadosabertos/senador/lista/atual';

export interface ParlamentarLista {
  /** "camara:204480" ou "senado:5672" — o mesmo id da tabela parlamentar. */
  id: string;
  casa: Casa;
  idCasa: string;
  /** Nome parlamentar (como aparece nas votações). */
  nome: string;
  nomeCivil: string | null;
  uf: string | null;
  partido: string | null;
  /** Legislatura mais recente em que aparece (Câmara) ou "atual" (Senado em exercício). */
  referencia: string;
}

const PaginaDeputados = z.object({
  dados: z.array(
    z.object({
      id: z.number().int(),
      nome: z.string(),
      siglaPartido: z.string().nullish(),
      siglaUf: z.string().nullish(),
      idLegislatura: z.number().int(),
    }),
  ),
  links: z.array(z.object({ rel: z.string(), href: z.string() })).default([]),
});

/**
 * Deputados das legislaturas pedidas (da mais recente para a mais antiga), sem repetir id.
 * A legislatura futura (`atual + 1`) entra assim que a Câmara cadastrar os eleitos: até lá vem
 * vazia (ou com erro 4xx, que é ignorado só para legislaturas futuras). A atual tem de vir completa.
 */
export async function listaCamara(
  cliente: ClienteHttpTexto,
  opcoes: { legislaturas?: number[]; atual?: number; minimoNaAtual?: number; data?: string; concorrencia?: number } = {},
): Promise<ParlamentarLista[]> {
  const atual = opcoes.atual ?? legislaturaAtual(opcoes.data);
  const legislaturas = [...(opcoes.legislaturas ?? legislaturasPadrao(atual))].sort((a, b) => b - a);
  const minimo = opcoes.minimoNaAtual ?? DEPUTADOS_FEDERAIS;
  const limitar = limitador(opcoes.concorrencia ?? 3);

  const csvPromise = limitar(() => cliente.getTexto(CAMARA_CSV_DEPUTADOS)).then(
    (texto) => ({ ok: true as const, texto }),
    (erro: unknown) => ({ ok: false as const, erro }),
  );

  async function coletarLegislatura(legislatura: number): Promise<ParlamentarLista[]> {
    let url: string | null =
      `${CAMARA_API}/deputados?idLegislatura=${legislatura}&itens=100&ordem=ASC&ordenarPor=nome`;
    const vistos = new Set<string>();
    const itens: ParlamentarLista[] = [];
    for (let paginas = 0; url; paginas++) {
      if (paginas > 50) throw new ErroFormato(`Câmara: paginação sem fim em /deputados?idLegislatura=${legislatura}`);
      const urlAtual = url;
      let bruto: unknown;
      try {
        bruto = await limitar(() => cliente.getJson(urlAtual));
      } catch (erro) {
        const futura = legislatura > atual && erro instanceof ErroHttp && erro.status >= 400 && erro.status < 500;
        if (futura) break; // ainda não existe na API
        throw erro;
      }
      const pagina: z.infer<typeof PaginaDeputados> = validar(
        PaginaDeputados,
        bruto,
        `Câmara /deputados (legislatura ${legislatura})`,
      );
      for (const d of pagina.dados) {
        const idCasa = String(d.id);
        vistos.add(idCasa);
        itens.push({
          id: `camara:${idCasa}`,
          casa: 'camara',
          idCasa,
          nome: d.nome.trim(),
          nomeCivil: null,
          uf: d.siglaUf?.trim() || null,
          partido: d.siglaPartido?.trim() || null,
          referencia: String(d.idLegislatura),
        });
      }
      url = proximaPagina(pagina.links);
    }
    if (legislatura === atual && vistos.size < minimo) {
      throw new ErroFormato(
        `Câmara: só ${vistos.size} deputados na legislatura ${legislatura} (esperado ≥ ${minimo}) — lista incompleta?`,
      );
    }
    return itens;
  }

  const porLegislatura = await Promise.all(legislaturas.map(coletarLegislatura));
  const idsNaAtual = new Set<string>();
  const porId = new Map<string, ParlamentarLista>();
  for (const [i, itens] of porLegislatura.entries()) {
    const ehAtual = legislaturas[i] === atual;
    for (const item of itens) {
      if (ehAtual) idsNaAtual.add(item.id);
      if (porId.has(item.id)) continue; // fica a legislatura mais recente
      porId.set(item.id, item);
    }
  }

  const csv = await csvPromise;
  if (!csv.ok) throw csv.erro;
  const civis = nomesCivisCamara(csv.texto);
  let comNomeCivil = 0;
  let comNomeCivilNaAtual = 0;
  for (const p of porId.values()) {
    const civil = civis.get(p.idCasa) ?? null;
    p.nomeCivil = civil;
    if (civil !== null) {
      comNomeCivil++;
      if (idsNaAtual.has(p.id)) comNomeCivilNaAtual++;
    }
  }
  const incluiAtual = legislaturas.includes(atual);
  if (incluiAtual && comNomeCivilNaAtual < minimo) {
    throw new ErroFormato(
      `Câmara deputados.csv: só ${comNomeCivilNaAtual} nomes civis na legislatura ${atual} (esperado ≥ ${minimo}) — arquivo incompleto?`,
    );
  }
  if (!incluiAtual && porId.size > 0 && comNomeCivil === 0) {
    throw new ErroFormato(
      `Câmara deputados.csv: nenhum dos ${porId.size} deputados recebeu nome civil — formato mudou ou arquivo incompleto?`,
    );
  }
  return [...porId.values()];
}

/** Do deputados.csv lê só `uri` (para o id) e `nomeCivil`. As outras colunas são descartadas. */
export function nomesCivisCamara(csv: string): Map<string, string> {
  const linhas = linhasCsv(csv.replace(/^﻿/, ''));
  const primeira: IteratorResult<string[]> = linhas.next();
  const cabecalho = primeira.done ? [] : primeira.value.map((c) => c.trim());
  const iUri = cabecalho.indexOf('uri');
  const iCivil = cabecalho.indexOf('nomeCivil');
  if (iUri < 0 || iCivil < 0) throw new ErroFormato('Câmara deputados.csv sem as colunas "uri" e "nomeCivil".');
  const mapa = new Map<string, string>();
  for (const campos of linhas) {
    const id = /\/deputados\/(\d+)\/?$/.exec(campos[iUri]?.trim() ?? '')?.[1];
    const civil = campos[iCivil]?.trim();
    if (id && civil) mapa.set(id, civil);
  }
  if (mapa.size === 0) {
    throw new ErroFormato('Câmara deputados.csv sem nenhum nome civil válido (arquivo vazio ou formato de URI inesperado).');
  }
  return mapa;
}

const IdentificacaoSenador = z.object({
  CodigoParlamentar: z.string().regex(/^\d+$/),
  NomeParlamentar: z.string(),
  NomeCompletoParlamentar: z.string().nullish(),
  SiglaPartidoParlamentar: z.string().nullish(),
  UfParlamentar: z.string().nullish(),
});
const ItemSenador = z.object({ IdentificacaoParlamentar: IdentificacaoSenador });
/** A conversão XML→JSON do Senado devolve objeto (não lista) quando há um item só. */
const umOuVarios = <T extends z.ZodType>(item: T) => z.union([z.array(item), item.transform((x) => [x])]);
const ListaSenado = z.object({
  ListaParlamentarEmExercicio: z.object({
    Parlamentares: z.object({ Parlamentar: umOuVarios(ItemSenador) }),
  }),
});

export async function listaSenado(cliente: ClienteHttp, opcoes: { minimo?: number } = {}): Promise<ParlamentarLista[]> {
  const resposta = validar(ListaSenado, await cliente.getJson(SENADO_LISTA_ATUAL), 'Senado /senador/lista/atual');
  const itens = resposta.ListaParlamentarEmExercicio.Parlamentares.Parlamentar as Array<z.infer<typeof ItemSenador>>;
  const minimo = opcoes.minimo ?? 81;
  if (itens.length < minimo) throw new ErroFormato(`Senado: só ${itens.length} senadores em exercício (esperado ${minimo}) — lista incompleta?`);
  return itens.map(({ IdentificacaoParlamentar: s }) => ({
    id: `senado:${s.CodigoParlamentar}`,
    casa: 'senado' as const,
    idCasa: s.CodigoParlamentar,
    nome: s.NomeParlamentar.trim(),
    nomeCivil: s.NomeCompletoParlamentar?.trim() || null,
    uf: s.UfParlamentar?.trim() || null,
    partido: s.SiglaPartidoParlamentar?.trim() || null,
    referencia: 'atual',
  }));
}
