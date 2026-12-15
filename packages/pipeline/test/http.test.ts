import { describe, expect, it, vi } from 'vitest';
import { criarCliente, ErroHttp, ErroRespostaGrande, lerRetryAfter, lerTextoLimitado, limitador } from '../src/http.js';

const resposta = (status: number, corpo: string | null = null, headers: Record<string, string> = {}) =>
  new Response(corpo, { status, headers });

function respostaEmChunks(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  let indice = 0;
  let cancelado = false;
  let enviados = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (indice >= chunks.length) {
        controller.close();
        return;
      }
      enviados += 1;
      controller.enqueue(chunks[indice++]!);
    },
    cancel() {
      cancelado = true;
    },
  });
  return {
    response: new Response(stream, { status: 200, headers }),
    get cancelado() {
      return cancelado;
    },
    get enviados() {
      return enviados;
    },
  };
}

describe('criarCliente', () => {
  it('envia Accept e User-Agent e decodifica o JSON', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => resposta(200, '{"ok":true}'));
    const cliente = criarCliente({ fetchFn });
    await expect(cliente.getJson('https://exemplo.gov.br/a')).resolves.toEqual({ ok: true });
    const init = fetchFn.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('user-agent')).toMatch(/AcompanheSeuCandidato/);
  });

  it('após HTTP 429, espera o tempo pedido em Retry-After e tenta de novo', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(resposta(429, null, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(resposta(200, '[1,2]'));
    const esperar = vi.fn(async () => {});
    const cliente = criarCliente({ fetchFn, esperar });
    await expect(cliente.getJson('https://exemplo.gov.br/b')).resolves.toEqual([1, 2]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(esperar).toHaveBeenCalledWith(2000);
  });

  it('após falha de rede, espera de forma exponencial e tenta de novo', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(resposta(200, '{}'));
    const esperar = vi.fn(async () => {});
    const cliente = criarCliente({ fetchFn, esperar, esperaBaseMs: 1000, aleatorio: () => 1 });
    await expect(cliente.getJson('https://exemplo.gov.br/c')).resolves.toEqual({});
    expect(esperar.mock.calls).toEqual([[1000], [2000]]);
  });

  it('não insiste em erro definitivo (HTTP 400)', async () => {
    const fetchFn = vi.fn(async () => resposta(400, '{"erro":"parametro"}'));
    const cliente = criarCliente({ fetchFn, esperar: async () => {} });
    const erro = await cliente.getJson('https://exemplo.gov.br/d').catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroHttp);
    expect((erro as ErroHttp).status).toBe(400);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('desiste depois do número máximo de tentativas', async () => {
    const fetchFn = vi.fn(async () => resposta(503));
    const esperar = vi.fn(async () => {});
    const cliente = criarCliente({ fetchFn, esperar, tentativas: 3 });
    await expect(cliente.getJson('https://exemplo.gov.br/e')).rejects.toMatchObject({ status: 503 });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(esperar).toHaveBeenCalledTimes(2);
  });

  it('corpo vazio vira null; JSON inválido vira erro claro', async () => {
    const vazio = criarCliente({ fetchFn: async () => resposta(200, '') });
    await expect(vazio.getJson('https://exemplo.gov.br/f')).resolves.toBeNull();
    const quebrado = criarCliente({ fetchFn: async () => resposta(200, '<html>') });
    await expect(quebrado.getJson('https://exemplo.gov.br/g')).rejects.toThrow(/não é JSON/);
  });

  it('usa redirect: manual e valida origensPermitidas antes de chamar fetchFn', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => resposta(200, '{"ok":true}'));
    const cliente = criarCliente({
      fetchFn,
      origensPermitidas: ['https://dadosabertos.camara.leg.br'],
    });

    await expect(cliente.getJson('https://dadosabertos.camara.leg.br/api/v2/votacoes')).resolves.toEqual({ ok: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[1]?.redirect).toBe('manual');

    const bloqueadas = [
      'http://dadosabertos.camara.leg.br/api/v2/votacoes',
      'https://dadosabertos.camara.leg.br.evil.test/api/v2/votacoes',
      'https://evil.test/api/v2/votacoes',
      'http://127.0.0.1:8080/ssrf',
      'https://127.0.0.1/ssrf',
      'https://user:pass@dadosabertos.camara.leg.br/api/v2/votacoes',
    ];
    for (const url of bloqueadas) {
      await expect(cliente.getJson(url)).rejects.toThrow();
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('segue redirecionamento 3xx válido (absoluto ou relativo) dentro das origens permitidas', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(resposta(302, null, { Location: '/api/v2/votacoes?pagina=2' }))
      .mockResolvedValueOnce(
        resposta(307, null, { Location: 'https://legis.senado.leg.br/dadosabertos/votacao' }),
      )
      .mockResolvedValueOnce(resposta(200, '{"ok":2}'));
    const cliente = criarCliente({
      fetchFn,
      origensPermitidas: ['https://dadosabertos.camara.leg.br', 'https://legis.senado.leg.br'],
    });

    await expect(cliente.getJson('https://dadosabertos.camara.leg.br/api/v2/votacoes')).resolves.toEqual({ ok: 2 });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(fetchFn.mock.calls[1]?.[0]).toBe('https://dadosabertos.camara.leg.br/api/v2/votacoes?pagina=2');
    expect(fetchFn.mock.calls[2]?.[0]).toBe('https://legis.senado.leg.br/dadosabertos/votacao');
  });

  it('bloqueia redirecionamento 3xx cross-origin ou downgrade para HTTP antes da segunda requisição', async () => {
    const casos = [
      'https://evil.test/steal',
      'https://dadosabertos.camara.leg.br.evil.test/api/v2/votacoes',
      'http://dadosabertos.camara.leg.br/api/v2/votacoes',
      'http://127.0.0.1:9999/ssrf-canary',
    ];
    for (const destino of casos) {
      const fetchFn = vi.fn(async () => resposta(302, null, { Location: destino }));
      const cliente = criarCliente({
        fetchFn,
        esperar: async () => {},
        origensPermitidas: ['https://dadosabertos.camara.leg.br'],
      });
      await expect(cliente.getJson('https://dadosabertos.camara.leg.br/api/v2/votacoes')).rejects.toThrow();
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }

    // Mesmo sem origensPermitidas explícitas, redirecionamento cross-origin é bloqueado.
    const fetchCross = vi.fn(async () => resposta(301, null, { Location: 'https://outro.exemplo.test/x' }));
    const clienteSemLista = criarCliente({ fetchFn: fetchCross, esperar: async () => {} });
    await expect(clienteSemLista.getJson('https://exemplo.gov.br/a')).rejects.toThrow(/cross-origin/);
    expect(fetchCross).toHaveBeenCalledTimes(1);
  });

  it('limita o número máximo de redirecionamentos 3xx', async () => {
    const fetchFn = vi.fn(async () => resposta(302, null, { Location: '/loop' }));
    const cliente = criarCliente({
      fetchFn,
      maxRedirecionamentos: 2,
      origensPermitidas: ['https://dadosabertos.camara.leg.br'],
    });
    await expect(cliente.getJson('https://dadosabertos.camara.leg.br/loop')).rejects.toThrow(/Muitos redirecionamentos/);
    expect(fetchFn).toHaveBeenCalledTimes(3); // inicial + 2 redirecionamentos
  });

  it('rejeita resposta com Content-Length acima de maxBytes sem tentar de novo', async () => {
    const streamed = respostaEmChunks([new Uint8Array(64)], { 'Content-Length': '1024' });
    const fetchFn = vi.fn(async () => streamed.response);
    const esperar = vi.fn(async () => {});
    const cliente = criarCliente({ fetchFn, esperar, tentativas: 5, maxBytes: 100 });

    const erro = await cliente.getTexto('https://exemplo.gov.br/grande').catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroRespostaGrande);
    expect((erro as ErroRespostaGrande).limiteBytes).toBe(100);
    expect((erro as ErroRespostaGrande).bytesRecebidos).toBe(1024);
    expect(streamed.cancelado).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(esperar).not.toHaveBeenCalled();
  });

  it('rejeita resposta chunked acima de maxBytes sem tentar de novo e cancela o stream', async () => {
    const chunks = Array.from({ length: 10 }, () => new Uint8Array(40).fill(97));
    const streamed = respostaEmChunks(chunks);
    const fetchFn = vi.fn(async () => streamed.response);
    const esperar = vi.fn(async () => {});
    const cliente = criarCliente({ fetchFn, esperar, tentativas: 5, maxBytes: 100 });

    const erro = await cliente.getJson('https://exemplo.gov.br/chunked').catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroRespostaGrande);
    expect(streamed.cancelado).toBe(true);
    expect(streamed.enviados).toBeLessThan(chunks.length);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(esperar).not.toHaveBeenCalled();
  });

  it('recusa maxBytes inválido em criarCliente', () => {
    expect(() => criarCliente({ maxBytes: 0 })).toThrow(RangeError);
    expect(() => criarCliente({ maxBytes: -10 })).toThrow(RangeError);
    expect(() => criarCliente({ maxBytes: 1.5 })).toThrow(RangeError);
  });
});

describe('lerTextoLimitado', () => {
  it('decodifica caracteres UTF-8 multibyte partidos entre chunks', async () => {
    const textoOriginal = 'Votação da proposição — ação, órgão, coração e eleições (José & Maria)';
    const bytes = new TextEncoder().encode(textoOriginal);
    // Fatia em pedaços de 1 byte para garantir quebra no meio de sequências UTF-8 multibyte.
    const chunks = Array.from(bytes, (b) => new Uint8Array([b]));
    const streamed = respostaEmChunks(chunks);

    await expect(lerTextoLimitado(streamed.response, bytes.byteLength)).resolves.toBe(textoOriginal);
  });

  it('rejeita corpo chunked quando Content-Length mente um valor menor que o real', async () => {
    const chunks = [new Uint8Array(60).fill(97), new Uint8Array(60).fill(98), new Uint8Array(60).fill(99)];
    const streamed = respostaEmChunks(chunks, { 'Content-Length': '10' });

    await expect(lerTextoLimitado(streamed.response, 100)).rejects.toBeInstanceOf(ErroRespostaGrande);
    expect(streamed.cancelado).toBe(true);
    expect(streamed.enviados).toBe(2);
  });

  it('devolve string vazia para resposta sem corpo e recusa limite inválido', async () => {
    await expect(lerTextoLimitado(new Response(null, { status: 204 }), 100)).resolves.toBe('');
    await expect(lerTextoLimitado(new Response('ok'), 0)).rejects.toThrow(RangeError);
  });
});

describe('lerRetryAfter', () => {
  it('lê segundos e datas HTTP', () => {
    expect(lerRetryAfter('5')).toBe(5000);
    const agora = Date.parse('2026-10-07T12:00:00Z');
    expect(lerRetryAfter('Wed, 07 Oct 2026 12:00:03 GMT', agora)).toBe(3000);
    expect(lerRetryAfter('depois')).toBeNull();
    expect(lerRetryAfter(null)).toBeNull();
  });
});

describe('limitador', () => {
  it('nunca passa do máximo de tarefas simultâneas e devolve todos os resultados', async () => {
    const limitar = limitador(3);
    let ativas = 0;
    let maximo = 0;
    const tarefas = Array.from({ length: 10 }, (_, i) =>
      limitar(async () => {
        ativas += 1;
        maximo = Math.max(maximo, ativas);
        await new Promise((r) => setTimeout(r, 5));
        ativas -= 1;
        return i;
      }),
    );
    await expect(Promise.all(tarefas)).resolves.toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(maximo).toBe(3);
  });

  it('repassa erros sem travar a fila', async () => {
    const limitar = limitador(1);
    const falha = limitar(async () => {
      throw new Error('falhou');
    });
    const depois = limitar(async () => 'ok');
    await expect(falha).rejects.toThrow('falhou');
    await expect(depois).resolves.toBe('ok');
  });

  it('recusa concorrência inválida', () => {
    expect(() => limitador(0)).toThrow();
  });
});
