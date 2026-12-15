/**
 * Cliente HTTP mínimo para as APIs oficiais: timeout, novas tentativas com espera
 * exponencial (respeitando Retry-After) e limite de concorrência.
 * Só busca dados públicos — nunca envia dado de usuário.
 */

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface OpcoesHttp {
  /** Total de tentativas por requisição (padrão 5). */
  tentativas?: number;
  timeoutMs?: number;
  esperaBaseMs?: number;
  esperaMaxMs?: number;
  userAgent?: string;
  /** Origens HTTPS permitidas (ex.: ['https://dadosabertos.camara.leg.br']). */
  origensPermitidas?: ReadonlyArray<string>;
  /** Máximo de redirecionamentos 3xx seguidos por requisição (padrão 5). */
  maxRedirecionamentos?: number;
  /** Limite máximo em bytes para o corpo de cada resposta (padrão 10 MiB). */
  maxBytes?: number;
  /** Injetáveis para teste. */
  fetchFn?: FetchFn;
  esperar?: (ms: number) => Promise<void>;
  aleatorio?: () => number;
}

export interface ClienteHttp {
  /** GET que devolve o JSON já decodificado (ou null se o corpo vier vazio). */
  getJson(url: string): Promise<unknown>;
}

/** Cliente que também baixa texto (ex.: CSV), com as mesmas tentativas e limites. */
export interface ClienteHttpTexto extends ClienteHttp {
  getTexto(url: string): Promise<string>;
}

export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} em ${url}`);
    this.name = 'ErroHttp';
  }
}

export const MAX_BYTES_PADRAO = 10 * 1024 * 1024;

export class ErroRespostaGrande extends Error {
  constructor(
    readonly limiteBytes: number,
    readonly bytesRecebidos: number,
    contexto?: string,
  ) {
    const prefixo = contexto ? `${contexto}: ` : '';
    super(`${prefixo}resposta excedeu o limite de ${limiteBytes} bytes`);
    this.name = 'ErroRespostaGrande';
  }
}

function conferirMaxBytes(maxBytes: number): void {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError(`Limite máximo de bytes inválido: ${maxBytes}`);
  }
}

/**
 * Lê o corpo de uma resposta HTTP como texto UTF-8 com limite estrito de bytes.
 * Rejeita antes de ler quando Content-Length já ultrapassa o limite e cancela o
 * stream imediatamente se a soma dos chunks lidos exceder `maxBytes`.
 */
export async function lerTextoLimitado(
  resposta: Response,
  maxBytes: number = MAX_BYTES_PADRAO,
  contexto?: string,
): Promise<string> {
  conferirMaxBytes(maxBytes);

  const contentLength = resposta.headers.get('content-length')?.trim();
  if (contentLength && /^\d+$/.test(contentLength)) {
    const tamanhoDeclarado = Number(contentLength);
    if (tamanhoDeclarado > maxBytes) {
      await resposta.body?.cancel().catch(() => {});
      throw new ErroRespostaGrande(maxBytes, tamanhoDeclarado, contexto);
    }
  }

  if (!resposta.body) return '';

  const reader = resposta.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let totalBytes = 0;
  let texto = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ErroRespostaGrande(maxBytes, totalBytes, contexto);
      }
      texto += decoder.decode(value, { stream: true });
    }
    texto += decoder.decode();
    return texto;
  } finally {
    reader.releaseLock();
  }
}

/** Status que costumam ser passageiros e merecem nova tentativa. */
const PASSAGEIROS = new Set([408, 425, 429, 500, 502, 503, 504]);
/** Status de redirecionamento HTTP tratados manualmente para validar o destino. */
const REDIRECIONAMENTOS = new Set([301, 302, 303, 307, 308]);

export const USER_AGENT_PADRAO = 'AcompanheSeuCandidato-pipeline/0.1 (dados abertos; projeto open source)';

function normalizarOrigensPermitidas(origens: ReadonlyArray<string>): Set<string> {
  const permitidas = new Set<string>();
  for (const origem of origens) {
    let parsed: URL;
    try {
      parsed = new URL(origem);
    } catch {
      throw new Error(`Origem permitida inválida: ${origem}`);
    }
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      throw new Error(`Origem permitida deve usar HTTPS sem credenciais: ${origem}`);
    }
    permitidas.add(parsed.origin);
  }
  return permitidas;
}

function validarUrlPermitida(
  urlTexto: string,
  origensPermitidas: ReadonlySet<string> | null,
  base?: URL,
): URL {
  let parsed: URL;
  try {
    parsed = base ? new URL(urlTexto, base) : new URL(urlTexto);
  } catch {
    throw new Error(`URL inválida: ${urlTexto}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Esquema não permitido em ${parsed.href} (esperado https:)`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`Credenciais não permitidas na URL: ${urlTexto}`);
  }
  if (origensPermitidas !== null) {
    if (!origensPermitidas.has(parsed.origin)) {
      throw new Error(`Origem não permitida: ${parsed.origin} (${parsed.href})`);
    }
  } else if (base && parsed.origin !== base.origin) {
    throw new Error(`Redirecionamento cross-origin bloqueado: ${base.origin} -> ${parsed.origin}`);
  }
  return parsed;
}

/** Retry-After em segundos ou como data HTTP; devolve milissegundos. */
export function lerRetryAfter(valor: string | null, agora: number = Date.now()): number | null {
  if (!valor) return null;
  const segundos = Number(valor);
  if (Number.isFinite(segundos) && segundos >= 0) return segundos * 1000;
  const quando = Date.parse(valor);
  return Number.isNaN(quando) ? null : Math.max(0, quando - agora);
}

const dormir = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function criarCliente(opcoes: OpcoesHttp = {}): ClienteHttpTexto {
  const {
    tentativas = 5,
    timeoutMs = 30_000,
    esperaBaseMs = 1_000,
    esperaMaxMs = 60_000,
    userAgent = USER_AGENT_PADRAO,
    origensPermitidas,
    maxRedirecionamentos = 5,
    maxBytes = MAX_BYTES_PADRAO,
    fetchFn = (url, init) => fetch(url, init),
    esperar = dormir,
    aleatorio = Math.random,
  } = opcoes;

  if (!Number.isInteger(maxRedirecionamentos) || maxRedirecionamentos < 0) {
    throw new Error(`Máximo de redirecionamentos inválido: ${maxRedirecionamentos}`);
  }
  conferirMaxBytes(maxBytes);
  const origens = origensPermitidas !== undefined ? normalizarOrigensPermitidas(origensPermitidas) : null;

  // Espera exponencial com "jitter": 50% a 100% do valor, para não sincronizar tentativas.
  const espera = (tentativa: number) =>
    Math.min(esperaMaxMs, esperaBaseMs * 2 ** (tentativa - 1)) * (0.5 + aleatorio() / 2);

  /** GET com novas tentativas e validação de redirecionamentos; devolve o corpo como texto. */
  async function obter(url: string, accept: string): Promise<string> {
    let urlAtual = validarUrlPermitida(url, origens);

    for (let redirecionamentos = 0; ; redirecionamentos++) {
      for (let tentativa = 1; ; tentativa++) {
        let resposta: Response;
        try {
          resposta = await fetchFn(urlAtual.href, {
            headers: { Accept: accept, 'User-Agent': userAgent },
            signal: AbortSignal.timeout(timeoutMs),
            redirect: 'manual',
          });
        } catch (erro) {
          // Falha de rede ou timeout: tenta de novo enquanto houver tentativas.
          if (tentativa >= tentativas) {
            throw new Error(`Falha de rede em ${urlAtual.href} após ${tentativa} tentativas`, { cause: erro });
          }
          await esperar(espera(tentativa));
          continue;
        }

        if (resposta.ok) return await lerTextoLimitado(resposta, maxBytes, urlAtual.href);

        if (REDIRECIONAMENTOS.has(resposta.status)) {
          await resposta.body?.cancel().catch(() => {});
          const location = resposta.headers.get('location')?.trim();
          if (!location) throw new ErroHttp(resposta.status, urlAtual.href);
          if (redirecionamentos >= maxRedirecionamentos) {
            throw new Error(`Muitos redirecionamentos em ${url}`);
          }
          urlAtual = validarUrlPermitida(location, origens, urlAtual);
          break;
        }

        if (PASSAGEIROS.has(resposta.status) && tentativa < tentativas) {
          await resposta.body?.cancel().catch(() => {});
          const pedido = lerRetryAfter(resposta.headers.get('retry-after'));
          await esperar(Math.min(esperaMaxMs, pedido ?? espera(tentativa)));
          continue;
        }
        await resposta.body?.cancel().catch(() => {});
        throw new ErroHttp(resposta.status, urlAtual.href);
      }
    }
  }

  return {
    async getJson(url: string): Promise<unknown> {
      const corpo = await obter(url, 'application/json');
      if (!corpo.trim()) return null;
      try {
        return JSON.parse(corpo) as unknown;
      } catch (erro) {
        throw new Error(`Resposta não é JSON em ${url}`, { cause: erro });
      }
    },
    getTexto: (url: string) => obter(url, 'text/csv, text/plain;q=0.9, */*;q=0.8'),
  };
}

/** Limita quantas tarefas assíncronas rodam ao mesmo tempo (a Câmara limita a taxa). */
export function limitador(maximo: number) {
  if (!Number.isInteger(maximo) || maximo < 1) throw new Error(`Concorrência inválida: ${maximo}`);
  let ativas = 0;
  const fila: Array<() => void> = [];

  const proxima = () => {
    if (ativas >= maximo) return;
    const iniciar = fila.shift();
    if (!iniciar) return;
    ativas += 1;
    iniciar();
  };

  return function limitar<T>(tarefa: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      fila.push(() => {
        Promise.resolve()
          .then(tarefa)
          .then(resolve, reject)
          .finally(() => {
            ativas -= 1;
            proxima();
          });
      });
      proxima();
    });
  };
}
