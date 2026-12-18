import { z } from 'zod';
import { casa, data, RE_DATA, RE_UF, resultado, uf } from './arquivo-coleta.js';
import {
  CASAS,
  CATEGORIAS_VOTO,
  type Casa,
  type CategoriaVoto,
  type Coleta,
  type Parlamentar,
  RESULTADOS,
  type Resultado,
  type Votacao,
  type Voto,
} from './tipos.js';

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

const RE_DIGITOS = /^[0-9]+$/;
const RE_PARLAMENTAR_ID = /^(camara|senado):[0-9]+$/;

export const LinhaCandidatoTse = z
  .object({
    sq_candidato: z.string().regex(RE_DIGITOS, 'sq_candidato deve conter apenas dígitos'),
    ano: z.number().int().min(2018).max(2100),
    cargo: z.enum(['deputado_federal', 'senador']),
    uf,
    numero: z.number().int().min(1),
    nome_urna: z.string().min(1),
    nome_civil: z.string().min(1),
    partido: z.string().min(1),
    federacao: z.string().nullable(),
    cd_situacao_totalizacao: z.number().int().nullable(),
    situacao_totalizacao: z.string().nullable(),
    gerado_em_tse: z.string().min(1),
  })
  .superRefine((linha, ctx) => {
    if ((linha.cd_situacao_totalizacao === null) !== (linha.situacao_totalizacao === null)) {
      ctx.addIssue({
        code: 'custom',
        path: [linha.cd_situacao_totalizacao === null ? 'cd_situacao_totalizacao' : 'situacao_totalizacao'],
        message: 'cd_situacao_totalizacao e situacao_totalizacao devem ser ambos nulos ou ambos preenchidos',
      });
    }
  });
export type LinhaCandidatoTse = z.infer<typeof LinhaCandidatoTse>;

export const LinhaVinculoParlamentar = z
  .object({
    sq_candidato: z.string().regex(RE_DIGITOS, 'sq_candidato deve conter apenas dígitos'),
    parlamentar_id: z.string().regex(RE_PARLAMENTAR_ID, 'parlamentar_id deve ser "camara:<dígitos>" ou "senado:<dígitos>"'),
    casa,
    metodo: z.enum(['nome_civil_uf', 'manual']),
  })
  .superRefine((linha, ctx) => {
    if (!linha.parlamentar_id.startsWith(`${linha.casa}:`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['parlamentar_id'],
        message: `parlamentar_id deve começar com "${linha.casa}:"`,
      });
    }
  });
export type LinhaVinculoParlamentar = z.infer<typeof LinhaVinculoParlamentar>;

export const COLUNAS = {
  parlamentar: Object.keys(LinhaParlamentar.shape).join(','),
  votacao: Object.keys(LinhaVotacao.shape).join(','),
  voto: Object.keys(LinhaVoto.shape).join(','),
  candidato_tse: Object.keys(LinhaCandidatoTse.shape).join(','),
  vinculo_parlamentar: Object.keys(LinhaVinculoParlamentar.shape).join(','),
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

const CASAS_SET: ReadonlySet<string> = new Set(CASAS);
const RESULTADOS_SET: ReadonlySet<string> = new Set(RESULTADOS);
const CATEGORIAS_VOTO_SET: ReadonlySet<string> = new Set(CATEGORIAS_VOTO);

function ehRegistro(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function idCorrespondeACasa(id: string, casaValor: Casa, idCasa: string): boolean {
  return (
    id.length === casaValor.length + 1 + idCasa.length &&
    id.charCodeAt(casaValor.length) === 58 &&
    id.startsWith(casaValor) &&
    id.endsWith(idCasa)
  );
}

function ehInteiroNaoNegativo(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isSafeInteger(valor) && valor >= 0;
}

export interface OpcoesValidacaoVotacao {
  /** Validação extra aplicada a `url_fonte` e a `proposicao_url` não nulo (ex.: exigir http(s)). */
  validarLink?: (url: string) => boolean;
}

/**
 * Caminho rápido de passagem única para `LinhaParlamentar` + `parlamentarDaLinha`.
 * Retorna `null` se qualquer linha falhar, para o chamador delegar ao esquema Zod e manter
 * mensagens de erro idênticas.
 */
export function parlamentaresDasLinhas(linhas: readonly unknown[]): Parlamentar[] | null {
  if (!Array.isArray(linhas)) return null;
  const n = linhas.length;
  const saida = new Array<Parlamentar>(n);
  for (let i = 0; i < n; i++) {
    const item = linhas[i];
    if (!ehRegistro(item)) return null;

    const id = item.id;
    if (typeof id !== 'string' || id.length === 0) return null;

    const casaValor = item.casa;
    if (typeof casaValor !== 'string' || !CASAS_SET.has(casaValor)) return null;
    const casaTipada = casaValor as Casa;

    const idCasa = item.id_casa;
    if (typeof idCasa !== 'string' || idCasa.length === 0) return null;
    if (!idCorrespondeACasa(id, casaTipada, idCasa)) return null;

    const nome = item.nome;
    if (typeof nome !== 'string' || nome.length === 0) return null;

    const partido = item.partido;
    if (partido !== null && typeof partido !== 'string') return null;

    const ufValor = item.uf;
    if (ufValor !== null && (typeof ufValor !== 'string' || !RE_UF.test(ufValor))) return null;

    const referenciaData = item.referencia_data;
    if (typeof referenciaData !== 'string' || !RE_DATA.test(referenciaData)) return null;

    saida[i] = {
      id,
      casa: casaTipada,
      idCasa,
      nome,
      partido,
      uf: ufValor,
      referenciaData,
    };
  }
  return saida;
}

/**
 * Caminho rápido de passagem única para `LinhaVotacao` + `votacaoDaLinha`.
 * Retorna `null` se qualquer linha falhar, para o chamador delegar ao esquema Zod e manter
 * mensagens de erro idênticas.
 */
export function votacoesDasLinhas(linhas: readonly unknown[], opcoes?: OpcoesValidacaoVotacao): Votacao[] | null {
  if (!Array.isArray(linhas)) return null;
  const validarLink = opcoes?.validarLink;
  const n = linhas.length;
  const saida = new Array<Votacao>(n);
  for (let i = 0; i < n; i++) {
    const item = linhas[i];
    if (!ehRegistro(item)) return null;

    const id = item.id;
    if (typeof id !== 'string' || id.length === 0) return null;

    const casaValor = item.casa;
    if (typeof casaValor !== 'string' || !CASAS_SET.has(casaValor)) return null;
    const casaTipada = casaValor as Casa;

    const idCasa = item.id_casa;
    if (typeof idCasa !== 'string' || idCasa.length === 0) return null;
    if (!idCorrespondeACasa(id, casaTipada, idCasa)) return null;

    const dataValor = item.data;
    if (typeof dataValor !== 'string' || !RE_DATA.test(dataValor)) return null;

    const dataHora = item.data_hora;
    if (dataHora !== null && typeof dataHora !== 'string') return null;

    const orgao = item.orgao;
    if (typeof orgao !== 'string') return null;

    const descricao = item.descricao;
    if (typeof descricao !== 'string') return null;

    const resultadoValor = item.resultado;
    if (typeof resultadoValor !== 'string' || !RESULTADOS_SET.has(resultadoValor)) return null;

    const secreta = item.secreta;
    if (typeof secreta !== 'boolean') return null;

    const nominal = item.nominal;
    if (typeof nominal !== 'boolean') return null;

    const proposicaoSigla = item.proposicao_sigla;
    if (proposicaoSigla !== null && typeof proposicaoSigla !== 'string') return null;

    const proposicaoNumero = item.proposicao_numero;
    if (proposicaoNumero !== null && typeof proposicaoNumero !== 'string') return null;

    const proposicaoAno = item.proposicao_ano;
    if (proposicaoAno !== null && (typeof proposicaoAno !== 'number' || !Number.isSafeInteger(proposicaoAno))) {
      return null;
    }

    const proposicaoEmenta = item.proposicao_ementa;
    if (proposicaoEmenta !== null && typeof proposicaoEmenta !== 'string') return null;

    const proposicaoIdCasa = item.proposicao_id_casa;
    if (proposicaoIdCasa !== null && typeof proposicaoIdCasa !== 'string') return null;

    const proposicaoUrl = item.proposicao_url;
    if (proposicaoUrl !== null && (typeof proposicaoUrl !== 'string' || (validarLink && !validarLink(proposicaoUrl)))) {
      return null;
    }

    const placarSim = item.placar_sim;
    if (placarSim !== null && !ehInteiroNaoNegativo(placarSim)) return null;

    const placarNao = item.placar_nao;
    if (placarNao !== null && !ehInteiroNaoNegativo(placarNao)) return null;

    const placarAbstencao = item.placar_abstencao;
    if (placarAbstencao !== null && !ehInteiroNaoNegativo(placarAbstencao)) return null;

    if (nominal && !secreta && (placarSim === null || placarNao === null || placarAbstencao === null)) return null;

    const urlFonte = item.url_fonte;
    if (typeof urlFonte !== 'string' || (validarLink && !validarLink(urlFonte))) return null;

    const urlApi = item.url_api;
    if (typeof urlApi !== 'string') return null;

    saida[i] = {
      id,
      casa: casaTipada,
      idCasa,
      data: dataValor,
      dataHora,
      orgao,
      descricao,
      resultado: resultadoValor as Resultado,
      secreta,
      nominal,
      proposicao:
        proposicaoSigla !== null && proposicaoNumero !== null
          ? {
              sigla: proposicaoSigla,
              numero: proposicaoNumero,
              ano: proposicaoAno,
              ementa: proposicaoEmenta,
              idCasa: proposicaoIdCasa,
              url: proposicaoUrl,
            }
          : null,
      placar:
        placarSim !== null && placarNao !== null && placarAbstencao !== null
          ? { sim: placarSim, nao: placarNao, abstencao: placarAbstencao }
          : null,
      urlFonte,
      urlApi,
    };
  }
  return saida;
}

/**
 * Caminho rápido de passagem única para `LinhaVoto` + `votoDaLinha`.
 * Retorna `null` se qualquer linha falhar, para o chamador delegar ao esquema Zod e manter
 * mensagens de erro idênticas.
 */
export function votosDasLinhas(linhas: readonly unknown[]): Voto[] | null {
  if (!Array.isArray(linhas)) return null;
  const n = linhas.length;
  const saida = new Array<Voto>(n);
  for (let i = 0; i < n; i++) {
    const item = linhas[i];
    if (!ehRegistro(item)) return null;

    const votacaoId = item.votacao_id;
    if (typeof votacaoId !== 'string' || votacaoId.length === 0) return null;

    const parlamentarId = item.parlamentar_id;
    if (typeof parlamentarId !== 'string' || parlamentarId.length === 0) return null;

    const categoria = item.categoria;
    if (typeof categoria !== 'string' || !CATEGORIAS_VOTO_SET.has(categoria)) return null;

    const valorOriginal = item.valor_original;
    if (valorOriginal !== null && typeof valorOriginal !== 'string') return null;

    const motivo = item.motivo;
    if (motivo !== null && typeof motivo !== 'string') return null;

    const partido = item.partido;
    if (partido !== null && typeof partido !== 'string') return null;

    const ufValor = item.uf;
    if (ufValor !== null && (typeof ufValor !== 'string' || !RE_UF.test(ufValor))) return null;

    saida[i] = {
      votacaoId,
      parlamentarId,
      categoria: categoria as CategoriaVoto,
      valorOriginal,
      motivo,
      partido,
      uf: ufValor,
    };
  }
  return saida;
}

// Garante, na compilação, que os validadores rápidos cobrem todas as colunas e retornam o mesmo tipo dos esquemas Zod.
type Confere<T extends true> = T;
type TiposIguais<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type ColunasValidadasParlamentar = 'id' | 'casa' | 'id_casa' | 'nome' | 'partido' | 'uf' | 'referencia_data';
type ColunasValidadasVotacao =
  | 'id'
  | 'casa'
  | 'id_casa'
  | 'data'
  | 'data_hora'
  | 'orgao'
  | 'descricao'
  | 'resultado'
  | 'secreta'
  | 'nominal'
  | 'proposicao_sigla'
  | 'proposicao_numero'
  | 'proposicao_ano'
  | 'proposicao_ementa'
  | 'proposicao_id_casa'
  | 'proposicao_url'
  | 'placar_sim'
  | 'placar_nao'
  | 'placar_abstencao'
  | 'url_fonte'
  | 'url_api';
type ColunasValidadasVoto =
  | 'votacao_id'
  | 'parlamentar_id'
  | 'categoria'
  | 'valor_original'
  | 'motivo'
  | 'partido'
  | 'uf';

export type _ColunasParlamentar = Confere<TiposIguais<keyof LinhaParlamentar, ColunasValidadasParlamentar>>;
export type _ColunasVotacao = Confere<TiposIguais<keyof LinhaVotacao, ColunasValidadasVotacao>>;
export type _ColunasVoto = Confere<TiposIguais<keyof LinhaVoto, ColunasValidadasVoto>>;
export type _RetornoParlamentares = Confere<
  TiposIguais<ReturnType<typeof parlamentaresDasLinhas>, Array<ReturnType<typeof parlamentarDaLinha>> | null>
>;
export type _RetornoVotacoes = Confere<
  TiposIguais<ReturnType<typeof votacoesDasLinhas>, Array<ReturnType<typeof votacaoDaLinha>> | null>
>;
export type _RetornoVotos = Confere<
  TiposIguais<ReturnType<typeof votosDasLinhas>, Array<ReturnType<typeof votoDaLinha>> | null>
>;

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
