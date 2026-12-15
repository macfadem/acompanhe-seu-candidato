import { ErroRespostaGrande } from '@acompanhe/pipeline/http';
import { paraLinhasBanco } from '@acompanhe/pipeline/linhas';
import { describe, expect, it } from 'vitest';
import { criarFonteDaColeta, lerColeta } from '../src/fontes/coleta';
import { fonteDeDados } from '../src/fontes/escolher';
import { coletaDeExemplo } from '../src/fontes/exemplo';
import { configuracaoDoSupabase, criarFonteDoSupabase } from '../src/fontes/supabase';

const URL_DO_PROJETO = 'https://abc123.supabase.co';
const CHAVE = 'sb_publishable_chave_de_teste';
const config = { url: URL_DO_PROJETO, chave: CHAVE };

/** Um PostgREST de mentira sobre as linhas dos dados de exemplo: limit, offset, order e `coluna=eq.valor`. */
function postgrestDeMentira() {
  const linhas = paraLinhasBanco(coletaDeExemplo() as never) as unknown as Record<string, Array<Record<string, unknown>>>;
  const pedidos: Array<{ tabela: string; url: URL; cabecalhos: Record<string, string> }> = [];
  const estado = { falhar: null as number | null };
  const fetchDeMentira = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const tabela = url.pathname.replace('/rest/v1/', '');
    pedidos.push({ tabela, url, cabecalhos: { ...(init?.headers as Record<string, string>) } });
    if (estado.falhar) return new Response(JSON.stringify({ code: '42501' }), { status: estado.falhar });
    let selecionadas = [...(linhas[tabela] ?? [])];
    for (const [coluna, valor] of url.searchParams) {
      if (valor.startsWith('eq.')) selecionadas = selecionadas.filter((l) => l[coluna] === valor.slice(3));
    }
    const ordem = (url.searchParams.get('order') ?? 'id').split(',');
    selecionadas.sort((a, b) => ordem.map((c) => String(a[c]).localeCompare(String(b[c]))).find((n) => n !== 0) ?? 0);
    const limite = Number(url.searchParams.get('limit'));
    const deslocamento = Number(url.searchParams.get('offset'));
    return new Response(JSON.stringify(selecionadas.slice(deslocamento, deslocamento + limite)), { status: 200 });
  }) as typeof fetch;
  return { fetch: fetchDeMentira, pedidos, estado };
}

describe('fonte do Supabase: o mesmo resultado da fonte do arquivo', () => {
  const rede = postgrestDeMentira();
  const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 25 });
  const arquivo = criarFonteDaColeta(lerColeta(coletaDeExemplo(), 'exemplo'), { tipo: 'exemplo' });

  it('parlamentares e busca por casa e id', async () => {
    const todos = await arquivo.listarParlamentares();
    expect(await supabase.listarParlamentares()).toEqual(todos);
    expect(await supabase.buscarParlamentar(todos[0]!.casa, todos[0]!.idCasa)).toEqual(todos[0]);
    expect(await supabase.buscarParlamentar('camara', 'nao-existe')).toBeNull();
  });

  it('votos e registros de parlamentares das duas casas', async () => {
    const todos = await arquivo.listarParlamentares();
    for (const p of [todos[0]!, todos[40]!, todos.at(-1)!]) {
      expect(await supabase.votosDoParlamentar(p.id)).toEqual(await arquivo.votosDoParlamentar(p.id));
      expect(await supabase.votosDoParlamentar(p.id, { limite: 2 })).toEqual(await arquivo.votosDoParlamentar(p.id, { limite: 2 }));
      expect(await supabase.registrosDoParlamentar(p.id)).toEqual(await arquivo.registrosDoParlamentar(p.id));
    }
    expect(await supabase.registrosDoParlamentar('camara:0')).toEqual([]);
  });

  it('lista de votações com filtros e paginação', async () => {
    for (const filtro of [{}, { casa: 'camara' }, { casa: 'senado' }, { tipos: ['decisao'] }, { tema: 'outros' }, { busca: 'PL 9001' }, { limite: 3, deslocamento: 2 }] as const) {
      expect(await supabase.listarVotacoes(filtro)).toEqual(await arquivo.listarVotacoes(filtro));
    }
  });

  it('página de cada votação, com os votos e as outras votações da proposição', async () => {
    const { itens } = await arquivo.listarVotacoes({ limite: 1000 });
    expect(itens.length).toBeGreaterThan(10);
    for (const v of itens) expect(await supabase.buscarVotacao(v.casa, v.idCasa)).toEqual(await arquivo.buscarVotacao(v.casa, v.idCasa));
    expect(await supabase.buscarVotacao('camara', 'nao-existe')).toBeNull();
  });

  it('lê só com a chave publicável, sem Authorization, e em páginas', async () => {
    expect(rede.pedidos.length).toBeGreaterThan(5);
    for (const p of rede.pedidos) {
      expect(p.cabecalhos.apikey).toBe(CHAVE);
      expect(p.cabecalhos).not.toHaveProperty('Authorization');
      expect(p.url.origin).toBe(URL_DO_PROJETO);
      expect(Number(p.url.searchParams.get('limit'))).toBe(25);
    }
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar').length).toBeGreaterThan(1); // 81 linhas, 25 por vez
  });
});

describe('fonte do Supabase: memória e falhas', () => {
  it('guarda parlamentares e votações pela validade e depois lê de novo', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    const fonte = criarFonteDoSupabase(config, { fetch: rede.fetch, agora: () => agora, validadeEmMs: 1000 });
    await fonte.listarParlamentares();
    const primeiros = rede.pedidos.length;
    await fonte.listarVotacoes();
    expect(rede.pedidos.length).toBe(primeiros);
    agora = 1001;
    await fonte.listarParlamentares();
    expect(rede.pedidos.length).toBe(primeiros * 2);
  });

  it('se a atualização falha, segue com os dados que já tinha', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    const fonte = criarFonteDoSupabase(config, { fetch: rede.fetch, agora: () => agora, validadeEmMs: 1000 });
    const antes = await fonte.listarParlamentares();
    rede.estado.falhar = 503;
    agora = 5000;
    expect(await fonte.listarParlamentares()).toEqual(antes);
  });

  it('sem dados na memória, a falha aparece com o status e sem a chave', async () => {
    const rede = postgrestDeMentira();
    rede.estado.falhar = 401;
    const erro = await criarFonteDoSupabase(config, { fetch: rede.fetch }).listarParlamentares().catch((e: Error) => e);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toMatch(/HTTP 401 \(chave recusada\)/);
    expect((erro as Error).message).not.toContain(CHAVE);
  });

  it('recusa resposta fora do formato, dizendo a tabela e o campo', async () => {
    const quebrado = (async () => new Response(JSON.stringify([{ id: 'camara:1' }]), { status: 200 })) as unknown as typeof fetch;
    await expect(criarFonteDoSupabase(config, { fetch: quebrado }).listarParlamentares()).rejects.toThrow(/parlamentar\[0\] fora do formato — casa/);
  });

  it('rejeita resposta com Content-Length acima de maxBytesPorPagina antes do JSON.parse e sem expor a chave', async () => {
    let cancelados = 0;
    const fetchGrande = (async () => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('[{"invalido":'));
        },
        cancel() {
          cancelados += 1;
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Length': '50000' } });
    }) as unknown as typeof fetch;

    const erro = await criarFonteDoSupabase(config, { fetch: fetchGrande, maxBytesPorPagina: 1024 })
      .listarParlamentares()
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroRespostaGrande);
    expect((erro as Error).message).toMatch(/Supabase: a tabela (parlamentar|votacao)/);
    expect((erro as Error).message).not.toContain(CHAVE);
    expect(cancelados).toBeGreaterThanOrEqual(1);
  });

  it('rejeita resposta chunked acima de maxBytesPorPagina cancelando o stream sem ler tudo', async () => {
    let cancelados = 0;
    let maxChunksPorStream = 0;
    const fetchChunked = (async () => {
      let chunksEnviados = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksEnviados += 1;
          maxChunksPorStream = Math.max(maxChunksPorStream, chunksEnviados);
          controller.enqueue(new Uint8Array(64).fill(97));
        },
        cancel() {
          cancelados += 1;
        },
      });
      return new Response(stream, { status: 200 });
    }) as unknown as typeof fetch;

    const erro = await criarFonteDoSupabase(config, { fetch: fetchChunked, maxBytesPorPagina: 150 })
      .listarParlamentares()
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ErroRespostaGrande);
    expect(cancelados).toBeGreaterThanOrEqual(1);
    expect(maxChunksPorStream).toBeLessThanOrEqual(4);
  });

  it('decodifica caracteres UTF-8 multibyte partidos entre chunks na resposta do PostgREST', async () => {
    const linhas = [
      {
        id: 'camara:1',
        casa: 'camara',
        id_casa: '1',
        nome: 'João Conceição — Ação & Eleições',
        partido: 'UNIÃO',
        uf: 'SP',
        referencia_data: '2026-01-01',
      },
    ];
    const fetchUtf8 = (async (entrada: string | URL | Request) => {
      const url = new URL(String(entrada));
      const payload = url.pathname.endsWith('/parlamentar') ? JSON.stringify(linhas) : '[]';
      const bytes = new TextEncoder().encode(payload);
      let i = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (i >= bytes.byteLength) {
            controller.close();
            return;
          }
          // Envia 1 byte por vez para partir caracteres UTF-8 multibyte.
          controller.enqueue(bytes.subarray(i, i + 1));
          i += 1;
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, { fetch: fetchUtf8, maxBytesPorPagina: 4096 });
    const parlamentares = await fonte.listarParlamentares();
    expect(parlamentares).toHaveLength(1);
    expect(parlamentares[0]?.nome).toBe('João Conceição — Ação & Eleições');
    expect(parlamentares[0]?.partido).toBe('UNIÃO');
  });

  it('preserva os dados em cache quando a atualização falha por resposta acima do limite de bytes', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    let devolverGrande = false;
    const fonte = criarFonteDoSupabase(config, {
      fetch: (async (entrada: string | URL | Request, init?: RequestInit) => {
        if (devolverGrande) {
          return new Response('x'.repeat(2 * 1024 * 1024), {
            status: 200,
            headers: { 'Content-Length': String(2 * 1024 * 1024) },
          });
        }
        return rede.fetch(entrada, init);
      }) as typeof fetch,
      agora: () => agora,
      validadeEmMs: 1000,
      maxBytesPorPagina: 512 * 1024,
    });

    const antes = await fonte.listarParlamentares();
    devolverGrande = true;
    agora = 5000;
    expect(await fonte.listarParlamentares()).toEqual(antes);
  });
});

describe('configuração: a chave secreta nunca entra', () => {
  const jwt = (papel: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: papel })).toString('base64url')}.assinatura`;
  const com = (chave: string, url = URL_DO_PROJETO) => ({ SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: chave });

  it('sem nada configurado, não há Supabase', () => {
    expect(configuracaoDoSupabase({})).toBeNull();
    expect(configuracaoDoSupabase({ SUPABASE_URL: ' ', SUPABASE_PUBLISHABLE_KEY: '' })).toBeNull();
  });

  it('aceita a chave publicável e a legada anon; guarda só a origem da URL', () => {
    expect(configuracaoDoSupabase(com(CHAVE, `${URL_DO_PROJETO}/rest/v1/`))).toEqual({ url: URL_DO_PROJETO, chave: CHAVE });
    expect(configuracaoDoSupabase(com(jwt('anon')))?.url).toBe(URL_DO_PROJETO);
    expect(configuracaoDoSupabase(com(CHAVE, 'http://localhost:54321'))?.url).toBe('http://localhost:54321');
  });

  it('recusa sb_secret_ e JWT service_role, sem repetir a chave na mensagem', () => {
    for (const secreta of ['sb_secret_abc123', jwt('service_role')]) {
      const erro = (() => {
        try {
          configuracaoDoSupabase(com(secreta));
        } catch (e) {
          return e as Error;
        }
      })();
      expect(erro?.message).toMatch(/chave secreta/);
      expect(erro?.message).not.toContain(secreta);
    }
  });

  it('exige as duas variáveis, https e uma URL válida', () => {
    expect(() => configuracaoDoSupabase({ SUPABASE_URL: URL_DO_PROJETO })).toThrow(/juntas/);
    expect(() => configuracaoDoSupabase({ SUPABASE_PUBLISHABLE_KEY: CHAVE })).toThrow(/juntas/);
    expect(() => configuracaoDoSupabase(com(CHAVE, 'http://abc123.supabase.co'))).toThrow(/https/);
    expect(() => configuracaoDoSupabase(com(CHAVE, 'abc'))).toThrow(/endereço válido/);
  });

  it('a escolha da fonte: arquivo vence, depois Supabase, por último o exemplo', () => {
    expect(fonteDeDados({}).origem).toEqual({ tipo: 'exemplo' });
    expect(fonteDeDados(com(CHAVE)).origem).toEqual({ tipo: 'supabase', url: URL_DO_PROJETO });
    expect(() => fonteDeDados(com('sb_secret_x', 'https://outro.supabase.co'))).toThrow(/chave secreta/);
  });
});
