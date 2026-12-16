import { ErroRespostaGrande } from '@acompanhe/pipeline/http';
import { paraLinhasBanco } from '@acompanhe/pipeline/linhas';
import { describe, expect, it } from 'vitest';
import { votosRecentesDosRegistros } from '../src/apresentacao/registros';
import { criarFonteDaColeta, LIMITE_PADRAO, lerColeta } from '../src/fontes/coleta';
import { fonteDeDados } from '../src/fontes/escolher';
import { coletaDeExemplo } from '../src/fontes/exemplo';
import { configuracaoDoSupabase, criarFonteDoSupabase } from '../src/fontes/supabase';
import { coleta, parlamentar, votacao, voto } from './apoio';

const URL_DO_PROJETO = 'https://abc123.supabase.co';
const CHAVE = 'sb_publishable_chave_de_teste';
const config = { url: URL_DO_PROJETO, chave: CHAVE };

/** Um PostgREST de mentira sobre as linhas de uma coleta: limit, order (`.asc`/`.desc`), `coluna=eq.valor` e `coluna=gt.valor`. */
function postgrestDeMentira(dados: ReturnType<typeof coleta> = coletaDeExemplo()) {
  const linhas = paraLinhasBanco(dados as never) as unknown as Record<string, Array<Record<string, unknown>>>;
  const pedidos: Array<{ tabela: string; url: URL; cabecalhos: Record<string, string> }> = [];
  const estado = { falhar: null as number | null };
  const fetchDeMentira = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const tabela = url.pathname.replace('/rest/v1/', '');
    pedidos.push({ tabela, url, cabecalhos: { ...(init?.headers as Record<string, string>) } });
    if (url.searchParams.has('offset')) {
      throw new Error(`postgrestDeMentira: parâmetro offset inesperado em ${url.toString()}`);
    }
    if (estado.falhar) return new Response(JSON.stringify({ code: '42501' }), { status: estado.falhar });
    let selecionadas = [...(linhas[tabela] ?? [])];
    for (const [coluna, valor] of url.searchParams) {
      if (valor.startsWith('eq.')) selecionadas = selecionadas.filter((l) => l[coluna] === valor.slice(3));
      else if (valor.startsWith('gt.')) selecionadas = selecionadas.filter((l) => String(l[coluna]) > valor.slice(3));
    }
    const ordem = (url.searchParams.get('order') ?? 'id').split(',').map((item) => {
      const [coluna = 'id', direcao] = item.split('.');
      return { coluna, sinal: direcao === 'desc' ? -1 : 1 };
    });
    selecionadas.sort((a, b) => {
      for (const { coluna, sinal } of ordem) {
        const va = String(a[coluna]);
        const vb = String(b[coluna]);
        if (va !== vb) return (va < vb ? -1 : 1) * sinal;
      }
      return 0;
    });
    const limite = Number(url.searchParams.get('limit'));
    return new Response(JSON.stringify(selecionadas.slice(0, limite)), { status: 200 });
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
    for (const filtro of [
      {},
      { casa: 'camara' },
      { casa: 'senado' },
      { tipos: ['decisao'] },
      { tipos: ['decisao', 'autoridade'] },
      { tema: 'outros' },
      { busca: 'PL 9001' },
      { casa: 'camara', tipos: ['decisao'], busca: 'PL 9001' },
      { limite: 3, deslocamento: 2 },
    ] as const) {
      expect(await supabase.listarVotacoes(filtro)).toEqual(await arquivo.listarVotacoes(filtro));
    }
  });

  it('página de cada votação, com os votos e as outras votações da proposição', async () => {
    const { itens } = await arquivo.listarVotacoes({ limite: 1000 });
    expect(itens.length).toBeGreaterThan(10);
    for (const v of itens) expect(await supabase.buscarVotacao(v.casa, v.idCasa)).toEqual(await arquivo.buscarVotacao(v.casa, v.idCasa));
    expect(await supabase.buscarVotacao('camara', 'nao-existe')).toBeNull();
  });

  it('lê só com a chave publicável, sem Authorization, com colunas explícitas e em páginas', async () => {
    expect(rede.pedidos.length).toBeGreaterThan(5);
    const colunasEsperadas: Record<string, string> = {
      parlamentar: 'id,casa,id_casa,nome,partido,uf,referencia_data',
      votacao:
        'id,casa,id_casa,data,data_hora,orgao,descricao,resultado,secreta,nominal,proposicao_sigla,proposicao_numero,proposicao_ano,proposicao_ementa,proposicao_id_casa,proposicao_url,placar_sim,placar_nao,placar_abstencao,url_fonte,url_api',
      voto: 'votacao_id,parlamentar_id,categoria,valor_original,motivo,partido,uf',
    };
    for (const p of rede.pedidos) {
      expect(p.cabecalhos.apikey).toBe(CHAVE);
      expect(p.cabecalhos).not.toHaveProperty('Authorization');
      expect(p.url.origin).toBe(URL_DO_PROJETO);
      expect(Number(p.url.searchParams.get('limit'))).toBe(25);
      expect(p.url.searchParams.has('offset')).toBe(false);
      expect(p.url.searchParams.get('order')).toMatch(/\.asc$/);
      const select = p.url.searchParams.get('select');
      expect(select).toBe(colunasEsperadas[p.tabela]);
      expect(select).not.toBe('*');
      expect(select).not.toContain('atualizado_em');
      expect(select).not.toContain('coletado_em');
    }
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar').length).toBeGreaterThan(1); // 81 linhas, 25 por vez
    expect(rede.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
    expect(rede.pedidos.some((p) => p.tabela === 'voto')).toBe(true);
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

  it('valida na passagem única URLs http(s), datas, IDs/nomes, resultado e placar', async () => {
    const parlamentarValido = {
      id: 'camara:1',
      casa: 'camara',
      id_casa: '1',
      nome: 'Ana',
      partido: 'PEX',
      uf: 'MG',
      referencia_data: '2026-10-28',
    };
    const votacaoValida = {
      id: 'camara:10-1',
      casa: 'camara',
      id_casa: '10-1',
      data: '2026-10-28',
      data_hora: '2026-10-28T15:00:00',
      orgao: 'PLEN',
      descricao: 'Aprovado o PL 1.',
      resultado: 'aprovada',
      secreta: false,
      nominal: true,
      proposicao_sigla: 'PL',
      proposicao_numero: '1',
      proposicao_ano: 2026,
      proposicao_ementa: 'Teste.',
      proposicao_id_casa: '1',
      proposicao_url: 'https://dadosabertos.camara.leg.br/proposicoes/1',
      placar_sim: 10,
      placar_nao: 5,
      placar_abstencao: 0,
      url_fonte: 'https://dadosabertos.camara.leg.br/votacoes/10-1',
      url_api: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/10-1',
    };

    const comTabelas = (parlamentares: unknown[], votacoes: unknown[]) => {
      const fetchMock = (async (entrada: string | URL | Request) => {
        const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
        const corpo = tabela === 'parlamentar' ? parlamentares : votacoes;
        return new Response(JSON.stringify(corpo), { status: 200 });
      }) as typeof fetch;
      return criarFonteDoSupabase(config, { fetch: fetchMock });
    };

    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, url_fonte: 'javascript:alert(1)' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — url_fonte: link precisa ser http\(s\)/,
    );
    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, proposicao_url: 'javascript:alert(1)' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — proposicao_url: link precisa ser http\(s\)/,
    );
    await expect(comTabelas([{ ...parlamentarValido, referencia_data: '28/10/2026' }], [votacaoValida]).listarParlamentares()).rejects.toThrow(
      /parlamentar\[0\] fora do formato — referencia_data: data no formato AAAA-MM-DD/,
    );
    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, data: '2026-10' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — data: data no formato AAAA-MM-DD/,
    );
    await expect(comTabelas([{ ...parlamentarValido, nome: '' }], [votacaoValida]).listarParlamentares()).rejects.toThrow(
      /parlamentar\[0\] fora do formato — nome/,
    );
    await expect(comTabelas([{ ...parlamentarValido, id: '' }], [votacaoValida]).listarParlamentares()).rejects.toThrow(
      /parlamentar\[0\] fora do formato — id/,
    );
    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, resultado: 'desconhecido' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — resultado/,
    );
    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, placar_sim: -1 }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — placar_sim/,
    );
    await expect(comTabelas([parlamentarValido], [{ ...votacaoValida, placar_nao: 1.5 }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — placar_nao/,
    );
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

describe('regressão: perfil deriva votos de registrosDoParlamentar sem duplicar leitura de /rest/v1/voto', () => {
  it.each([
    { quantidade: 500, requisicoesEsperadas: 1 },
    { quantidade: 1500, requisicoesEsperadas: 2 },
    { quantidade: 2500, requisicoesEsperadas: 3 },
  ])(
    'com $quantidade votos, envia $requisicoesEsperadas requisição(ões) a /rest/v1/voto (1 por 1.000 linhas)',
    async ({ quantidade, requisicoesEsperadas }) => {
      const votacoes = Array.from({ length: quantidade }, (_, i) => {
        const dia = String((i % 28) + 1).padStart(2, '0');
        const mes = String(((Math.floor(i / 28)) % 12) + 1).padStart(2, '0');
        const ano = 2023 + Math.floor(i / (28 * 12));
        const data = `${ano}-${mes}-${dia}`;
        return votacao(`camara:${String(i + 1).padStart(5, '0')}-1`, data);
      });
      const votos = votacoes.map((v) => voto(v.id, 'camara:1'));
      const base = coleta({
        parlamentares: [parlamentar('camara:1', 'Ana')],
        votacoes,
        votos,
      });

      const rede = postgrestDeMentira(base);
      const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch });
      const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

      const registros = await supabase.registrosDoParlamentar('camara:1');
      const derivado = votosRecentesDosRegistros(registros, LIMITE_PADRAO);

      const requisicoesDeVoto = rede.pedidos.filter((p) => p.tabela === 'voto');
      expect(requisicoesDeVoto).toHaveLength(requisicoesEsperadas);
      for (const p of requisicoesDeVoto) expect(p.url.searchParams.has('offset')).toBe(false);
      expect(derivado).toEqual(await arquivo.votosDoParlamentar('camara:1', { limite: LIMITE_PADRAO }));
    },
  );
});

describe('paginação por cursor keyset em lerTabela', () => {
  it('pagina múltiplas páginas com order=<coluna>.asc e gt.<cursor> sem enviar offset', async () => {
    const parlamentares = Array.from({ length: 7 }, (_, i) => parlamentar(`camara:${String(i + 1).padStart(3, '0')}`, `Deputado ${i + 1}`));
    const votacoes = Array.from({ length: 5 }, (_, i) => votacao(`camara:100-${i + 1}`, `2026-01-0${i + 1}`));
    const votos = votacoes.map((v) => voto(v.id, 'camara:001'));
    const base = coleta({ parlamentares, votacoes, votos });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 3 });

    const listaP = await supabase.listarParlamentares();
    expect(listaP).toHaveLength(7);

    const pedidosP = rede.pedidos.filter((p) => p.tabela === 'parlamentar');
    expect(pedidosP).toHaveLength(3);
    expect(pedidosP[0]?.url.searchParams.get('order')).toBe('id.asc');
    expect(pedidosP[0]?.url.searchParams.get('id')).toBeNull();
    expect(pedidosP[1]?.url.searchParams.get('id')).toBe('gt.camara:003');
    expect(pedidosP[2]?.url.searchParams.get('id')).toBe('gt.camara:006');

    const { itens: votosP } = await supabase.votosDoParlamentar('camara:001', { limite: 10 });
    expect(votosP).toHaveLength(5);

    const pedidosVoto = rede.pedidos.filter((p) => p.tabela === 'voto');
    expect(pedidosVoto).toHaveLength(2);
    expect(pedidosVoto[0]?.url.searchParams.get('parlamentar_id')).toBe('eq.camara:001');
    expect(pedidosVoto[0]?.url.searchParams.get('order')).toBe('votacao_id.asc');
    expect(pedidosVoto[0]?.url.searchParams.get('votacao_id')).toBeNull();
    expect(pedidosVoto[1]?.url.searchParams.get('votacao_id')).toBe('gt.camara:100-3');

    for (const p of rede.pedidos) {
      expect(p.url.searchParams.has('offset')).toBe(false);
    }
  });

  it('lida com múltiplos exatos de tamanhoDaPagina sem duplicar linhas', async () => {
    const parlamentares = Array.from({ length: 6 }, (_, i) => parlamentar(`camara:${String(i + 1).padStart(2, '0')}`, `Parlamentar ${i + 1}`));
    const base = coleta({ parlamentares, votacoes: [], votos: [] });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 3 });

    const resultado = await supabase.listarParlamentares();
    expect(resultado).toHaveLength(6);
    expect(new Set(resultado.map((p) => p.id)).size).toBe(6);

    const pedidosP = rede.pedidos.filter((p) => p.tabela === 'parlamentar');
    expect(pedidosP).toHaveLength(3);
    expect(pedidosP[0]?.url.searchParams.get('id')).toBeNull();
    expect(pedidosP[1]?.url.searchParams.get('id')).toBe('gt.camara:03');
    expect(pedidosP[2]?.url.searchParams.get('id')).toBe('gt.camara:06');
  });

  it('codifica caracteres especiais no cursor com encodeURIComponent', async () => {
    const ids = ['camara:1&a=1', 'camara:2#b%20c', 'camara:3+d/e', 'camara:4:f-g'];
    const parlamentares = ids.map((id, i) => parlamentar(id, `Especial ${i + 1}`));
    const base = coleta({ parlamentares, votacoes: [], votos: [] });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 2 });

    const resultado = await supabase.listarParlamentares();
    expect(resultado.map((p) => p.id).sort()).toEqual([...ids].sort());

    const pedidosP = rede.pedidos.filter((p) => p.tabela === 'parlamentar');
    expect(pedidosP).toHaveLength(3);
    expect(pedidosP[1]?.url.searchParams.get('id')).toBe('gt.camara:2#b%20c');
    expect(pedidosP[1]?.url.search).toContain(`id=gt.${encodeURIComponent('camara:2#b%20c')}`);
  });

  it('falha imediatamente quando o cursor está ausente, vazio ou não avança estritamente', async () => {
    const linha = (id: unknown) => ({
      id,
      casa: 'camara',
      id_casa: '1',
      nome: 'Ana',
      partido: 'PEX',
      uf: 'MG',
      referencia_data: '2026-10-28',
    });

    const comPaginas = (paginas: unknown[][]) => {
      let indice = 0;
      const fetchMock = (async (entrada: string | URL | Request) => {
        const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
        if (tabela !== 'parlamentar') return new Response('[]', { status: 200 });
        const corpo = paginas[indice++] ?? [];
        return new Response(JSON.stringify(corpo), { status: 200 });
      }) as typeof fetch;
      return criarFonteDoSupabase(config, { fetch: fetchMock, tamanhoDaPagina: 2 });
    };

    // Cursor ausente
    await expect(comPaginas([[linha('camara:1'), { casa: 'camara' }]]).listarParlamentares()).rejects.toThrow(
      /não devolveu cursor válido em id/,
    );

    // Cursor vazio
    await expect(comPaginas([[linha('camara:1'), linha('')]]).listarParlamentares()).rejects.toThrow(/não devolveu cursor válido em id/);

    // Cursor repetido (não avança)
    await expect(
      comPaginas([
        [linha('camara:1'), linha('camara:2')],
        [linha('camara:2'), linha('camara:2')],
      ]).listarParlamentares(),
    ).rejects.toThrow(/não avançou o cursor em id/);

    // Cursor regressivo (menor que o anterior)
    await expect(
      comPaginas([
        [linha('camara:1'), linha('camara:3')],
        [linha('camara:2'), linha('camara:2')],
      ]).listarParlamentares(),
    ).rejects.toThrow(/não avançou o cursor em id/);
  });

  it('regressão: postgrestDeMentira rejeita parâmetro offset inesperado', async () => {
    const rede = postgrestDeMentira();
    await expect(rede.fetch(`${URL_DO_PROJETO}/rest/v1/parlamentar?select=id&order=id.asc&limit=25&offset=0`)).rejects.toThrow(
      /offset inesperado/,
    );
  });
});
