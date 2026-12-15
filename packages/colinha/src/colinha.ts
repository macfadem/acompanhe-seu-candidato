/**
 * A colinha: em quem a pessoa votou. É dado sensível (LGPD, art. 5º, II) e só existe
 * no aparelho dela. Guarda apenas o código do candidato no TSE (SQ_CANDIDATO); nome,
 * foto e partido vêm dos dados públicos.
 */
import { z } from 'zod';

export const PRIMEIRA_ELEICAO = 2018;
export const ULTIMA_ELEICAO = 2100;
export const ELEICAO = 2026;

/** True se o ano corresponde a uma eleição federal (ciclo de 4 anos a partir de 2018). */
export function eleicaoValida(ano: number): boolean {
  return Number.isInteger(ano) && ano >= PRIMEIRA_ELEICAO && ano <= ULTIMA_ELEICAO && (ano - PRIMEIRA_ELEICAO) % 4 === 0;
}

/** Quantos candidatos cabem por cargo na eleição federal (1 deputado federal; 2 senadores em 2018/2026/…, 1 em 2022/2030/…). */
export function limitesDaEleicao(ano: number): { readonly deputado_federal: 1; readonly senador: 1 | 2 } {
  if (!eleicaoValida(ano)) {
    throw new Error(`Ano de eleição federal inválido: ${ano}`);
  }
  return {
    deputado_federal: 1,
    senador: (ano - PRIMEIRA_ELEICAO) % 8 === 0 ? 2 : 1,
  };
}

/** Máximo total de itens na colinha para a eleição federal (3 em ciclos de 2/3 do Senado; 2 em ciclos de 1/3). */
export function maxItensDaEleicao(ano: number): number {
  const limites = limitesDaEleicao(ano);
  return limites.deputado_federal + limites.senador;
}

/** Limites do ciclo padrão (2026: um deputado federal e dois senadores). */
export const LIMITES = limitesDaEleicao(ELEICAO);
export type Cargo = keyof typeof LIMITES;
const CARGOS = Object.keys(LIMITES) as [Cargo, ...Cargo[]];

export const ItemSchema = z.object({
  cargo: z.enum(CARGOS),
  /** SQ_CANDIDATO do TSE. */
  sq: z.string().regex(/^\d{1,20}$/, 'código de candidato inválido'),
});
export type Item = z.infer<typeof ItemSchema>;

export const ColinhaSchema = z
  .object({
    v: z.literal(1),
    eleicao: z.number().int().refine(eleicaoValida, 'ano de eleição federal inválido'),
    /** UF do eleitor: decide qual pacote de resumos o app baixa. */
    uf: z.string().regex(/^[A-Z]{2}$/, 'UF inválida').nullable(),
    itens: z.array(ItemSchema),
  })
  .superRefine((colinha, ctx) => {
    if (!eleicaoValida(colinha.eleicao)) return;
    const limites = limitesDaEleicao(colinha.eleicao);
    const maxItens = limites.deputado_federal + limites.senador;
    if (colinha.itens.length > maxItens) {
      ctx.addIssue({ code: 'custom', message: `máximo de ${maxItens} itens na colinha` });
    }
    for (const cargo of CARGOS) {
      const n = colinha.itens.filter((i) => i.cargo === cargo).length;
      if (n > limites[cargo]) ctx.addIssue({ code: 'custom', message: `mais de ${limites[cargo]} para ${cargo}` });
    }
    const sqs = colinha.itens.map((i) => i.sq);
    if (new Set(sqs).size !== sqs.length) ctx.addIssue({ code: 'custom', message: 'candidato repetido' });
  });
export type Colinha = z.infer<typeof ColinhaSchema>;

export type Resultado<T> = { ok: true; valor: T } | { ok: false; erro: string };

export const sucesso = <T>(valor: T): Resultado<T> => ({ ok: true, valor });
export const falha = <T>(erro: string): Resultado<T> => ({ ok: false, erro });

export function novaColinha(uf: string | null = null, eleicao: number = ELEICAO): Colinha {
  if (!eleicaoValida(eleicao)) {
    throw new Error(`Ano de eleição federal inválido: ${eleicao}`);
  }
  return { v: 1, eleicao, uf, itens: [] };
}

/** Valida algo que veio de fora (armazenamento, link, arquivo) sem nunca lançar erro. */
export function validarColinha(dado: unknown): Resultado<Colinha> {
  const r = ColinhaSchema.safeParse(dado);
  return r.success ? sucesso(r.data) : falha(r.error.issues[0]?.message ?? 'colinha inválida');
}

/**
 * Escolhe um candidato. Deputado federal substitui o anterior; senador respeita o limite do ciclo
 * (2 em eleições de renovação de 2/3, como 2026; 1 em renovação de 1/3, como 2030).
 * Nunca altera o objeto recebido.
 */
export function escolher(colinha: Colinha, item: Item): Resultado<Colinha> {
  if (!eleicaoValida(colinha.eleicao)) return falha('ano de eleição federal inválido');
  const valido = ItemSchema.safeParse(item);
  if (!valido.success) return falha(valido.error.issues[0]?.message ?? 'candidato inválido');
  if (colinha.itens.some((i) => i.sq === item.sq)) return sucesso(colinha);

  const limites = limitesDaEleicao(colinha.eleicao);
  const limite = limites[item.cargo];
  let itens = [...colinha.itens];
  const mesmoCargo = itens.filter((i) => i.cargo === item.cargo);
  if (mesmoCargo.length >= limite) {
    if (item.cargo === 'senador') {
      return falha(
        limite === 1
          ? `Já há 1 escolhido para ${item.cargo}: remova um antes.`
          : `Já há ${limite} escolhidos para ${item.cargo}: remova um antes.`,
      );
    }
    itens = itens.filter((i) => i.cargo !== item.cargo);
  }
  return validarColinha({ ...colinha, itens: [...itens, { cargo: item.cargo, sq: item.sq }] });
}

export function remover(colinha: Colinha, sq: string): Colinha {
  return { ...colinha, itens: colinha.itens.filter((i) => i.sq !== sq) };
}

export function definirUf(colinha: Colinha, uf: string | null): Resultado<Colinha> {
  return validarColinha({ ...colinha, uf });
}

/** Mesmo conteúdo (considera o ano da eleição e ignora a ordem dos itens). */
export function mesmaColinha(a: Colinha, b: Colinha): boolean {
  const chave = (c: Colinha) =>
    JSON.stringify([c.eleicao, c.uf, c.itens.map((i) => `${i.cargo}:${i.sq}`).sort()]);
  return chave(a) === chave(b);
}
