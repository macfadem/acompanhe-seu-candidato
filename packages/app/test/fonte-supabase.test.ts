import { ErroRespostaGrande } from '@acompanhe/pipeline/http';
import { LinhaVotacao, paraLinhasBanco } from '@acompanhe/pipeline/linhas';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@acompanhe/pipeline/classificacao', async (importOriginal) => {
  const original = await importOriginal<typeof import('@acompanhe/pipeline/classificacao')>();
  return {
    ...original,
    tipoDaVotacao: vi.fn(original.tipoDaVotacao),
    temasDaVotacao: vi.fn(original.temasDaVotacao),
    normalizarTexto: vi.fn(original.normalizarTexto),
  };
});

import * as classificacao from '@acompanhe/pipeline/classificacao';
import { votosRecentesDosRegistros } from '../src/apresentacao/registros';
import { criarFonteDaColeta, LIMITE_PADRAO, lerColeta } from '../src/fontes/coleta';
import { fonteDeDados } from '../src/fontes/escolher';
import { coletaDeExemplo } from '../src/fontes/exemplo';
import {
  configuracaoDoSupabase,
  criarFonteDoSupabase,
  linhaVotacaoSite,
  votacaoSiteDaLinha,
  votacoesSiteDasLinhas,
} from '../src/fontes/supabase';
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
    const select = url.searchParams.get('select');
    const colunas = select && select !== '*' ? select.split(',').map((c) => c.trim()) : null;
    const pagina = selecionadas.slice(0, limite).map((linha) => {
      if (!colunas) return linha;
      const projetada: Record<string, unknown> = {};
      for (const coluna of colunas) {
        if (coluna in linha) projetada[coluna] = linha[coluna];
      }
      return projetada;
    });
    return new Response(JSON.stringify(pagina), { status: 200 });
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
      expect(await supabase.registrosResumidosDoParlamentar(p.id)).toEqual(await arquivo.registrosResumidosDoParlamentar(p.id));
    }
    expect(await supabase.registrosDoParlamentar('camara:0')).toEqual([]);
    expect(await supabase.registrosResumidosDoParlamentar('camara:0')).toEqual([]);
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
      { casa: 'camara', tipos: ['decisao', 'autoridade'], busca: 'PL 9001', contarSemTipos: true },
      { tipos: ['decisao', 'autoridade'], contarSemTipos: true },
      { limite: 3, deslocamento: 2 },
    ] as const) {
      expect(await supabase.listarVotacoes(filtro)).toEqual(await arquivo.listarVotacoes(filtro));
    }
  });

  it('resumo de cada votação: igual ao arquivo e null quando não existe', async () => {
    const { itens } = await arquivo.listarVotacoes({ limite: 1000 });
    expect(itens.length).toBeGreaterThan(10);
    for (const v of itens) expect(await supabase.buscarResumoVotacao(v.casa, v.idCasa)).toEqual(await arquivo.buscarResumoVotacao(v.casa, v.idCasa));
    expect(await supabase.buscarResumoVotacao('camara', 'nao-existe')).toBeNull();
  });

  it('página de cada votação, com os votos e as outras votações da proposição', async () => {
    const { itens } = await arquivo.listarVotacoes({ limite: 1000 });
    expect(itens.length).toBeGreaterThan(10);
    for (const v of itens) expect(await supabase.buscarVotacao(v.casa, v.idCasa)).toEqual(await arquivo.buscarVotacao(v.casa, v.idCasa));
    expect(await supabase.buscarVotacao('camara', 'nao-existe')).toBeNull();
  });

  it('lê só com a chave publicável, sem Authorization, com colunas projetadas por consulta e em páginas', async () => {
    expect(rede.pedidos.length).toBeGreaterThan(5);
    const COLUNAS_PARLAMENTAR = 'id,casa,id_casa,nome,partido,uf,referencia_data';
    const COLUNAS_VOTACAO =
      'id,casa,id_casa,data,data_hora,descricao,resultado,secreta,nominal,proposicao_sigla,proposicao_numero,proposicao_ano,proposicao_ementa,proposicao_url,placar_sim,placar_nao,placar_abstencao,url_fonte';
    const COLUNAS_VOTO_PARLAMENTAR = 'votacao_id,categoria,valor_original,motivo,partido,uf';
    const COLUNAS_VOTO_RESUMIDO = 'votacao_id,categoria';
    const COLUNAS_VOTO_VOTACAO = 'parlamentar_id,categoria,partido,uf';
    const projecoesDeVoto = new Set([COLUNAS_VOTO_PARLAMENTAR, COLUNAS_VOTO_RESUMIDO, COLUNAS_VOTO_VOTACAO]);
    const projecoesDeVotoVistas = new Set<string>();

    for (const p of rede.pedidos) {
      expect(p.cabecalhos.apikey).toBe(CHAVE);
      expect(p.cabecalhos).not.toHaveProperty('Authorization');
      expect(p.url.origin).toBe(URL_DO_PROJETO);
      expect(Number(p.url.searchParams.get('limit'))).toBe(25);
      expect(p.url.searchParams.has('offset')).toBe(false);
      expect(p.url.searchParams.get('order')).toMatch(/\.asc$/);
      const select = p.url.searchParams.get('select');
      expect(select).not.toBe('*');
      expect(select).not.toContain('atualizado_em');
      expect(select).not.toContain('coletado_em');
      if (p.tabela === 'parlamentar') {
        expect(select).toBe(COLUNAS_PARLAMENTAR);
      } else if (p.tabela === 'votacao') {
        expect(select).toBe(COLUNAS_VOTACAO);
        expect(select).not.toContain('orgao');
        expect(select).not.toContain('proposicao_id_casa');
        expect(select).not.toContain('url_api');
      } else if (p.tabela === 'voto') {
        expect(projecoesDeVoto.has(select ?? '')).toBe(true);
        if (select) projecoesDeVotoVistas.add(select);
      }
    }
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar').length).toBeGreaterThan(1); // 81 linhas, 25 por vez
    expect(rede.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
    expect(projecoesDeVotoVistas).toEqual(projecoesDeVoto);
  });
});

describe('fonte do Supabase: memória e falhas', () => {
  it('guarda parlamentares e votações pela validade e depois lê de novo em segundo plano de forma independente', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    const pendentes: Array<Promise<void>> = [];
    const fonte = criarFonteDoSupabase(config, {
      fetch: rede.fetch,
      agora: () => agora,
      validadeEmMs: 1000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    await fonte.listarParlamentares();
    const pedidosParlamentarIniciais = rede.pedidos.filter((p) => p.tabela === 'parlamentar').length;
    expect(pedidosParlamentarIniciais).toBeGreaterThan(0);
    expect(rede.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(0);

    await fonte.listarVotacoes();
    const pedidosVotacaoIniciais = rede.pedidos.filter((p) => p.tabela === 'votacao').length;
    expect(pedidosVotacaoIniciais).toBeGreaterThan(0);

    // Dentro da validade, nenhuma tabela dispara nova leitura.
    await fonte.listarParlamentares();
    await fonte.listarVotacoes();
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(pedidosParlamentarIniciais);
    expect(rede.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(pedidosVotacaoIniciais);

    // Após expirar TTL, atualizar parlamentares não atualiza votações (e vice-versa).
    agora = 1001;
    await fonte.listarParlamentares();
    expect(pendentes).toHaveLength(1);
    await Promise.all(pendentes.splice(0));
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(pedidosParlamentarIniciais * 2);
    expect(rede.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(pedidosVotacaoIniciais);

    await fonte.listarVotacoes();
    expect(pendentes).toHaveLength(1);
    await Promise.all(pendentes.splice(0));
    expect(rede.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(pedidosVotacaoIniciais * 2);
  });

  it('devolve o cache expirado sem bloquear enquanto o fetch lento atualiza em segundo plano', async () => {
    let versao = 1;
    let agora = 0;
    let liberarRefresh!: () => void;
    const refreshPendente = new Promise<void>((resolve) => {
      liberarRefresh = resolve;
    });
    const pendentes: Array<Promise<void>> = [];

    const fetchControlado = (async (entrada: string | URL | Request) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (versao === 2) await refreshPendente;
      const corpo =
        tabela === 'parlamentar'
          ? [
              {
                id: 'camara:1',
                casa: 'camara',
                id_casa: '1',
                nome: versao === 1 ? 'Ana v1' : 'Ana v2',
                partido: 'PEX',
                uf: 'MG',
                referencia_data: '2026-01-01',
              },
            ]
          : [];
      return new Response(JSON.stringify(corpo), { status: 200 });
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, {
      fetch: fetchControlado,
      agora: () => agora,
      validadeEmMs: 1000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    expect((await fonte.listarParlamentares())[0]?.nome).toBe('Ana v1');

    // TTL expira e o upstream está bloqueado esperando `liberarRefresh`: a chamada deve voltar já com Ana v1.
    versao = 2;
    agora = 1001;
    const resultadoEnquantoCarrega = await fonte.listarParlamentares();
    expect(resultadoEnquantoCarrega[0]?.nome).toBe('Ana v1');
    expect(pendentes).toHaveLength(1);

    // Libera o fetch lento e aguarda a atualização em segundo plano terminar.
    liberarRefresh();
    await Promise.all(pendentes);

    // Próxima chamada já enxerga o snapshot atualizado sem novo fetch.
    expect((await fonte.listarParlamentares())[0]?.nome).toBe('Ana v2');
  });

  it('deduplica 10 chamadas simultâneas com TTL expirado em uma única atualização em segundo plano', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    let liberarRefresh!: () => void;
    const refreshPendente = new Promise<void>((resolve) => {
      liberarRefresh = resolve;
    });
    let segurando = false;
    const pendentes: Array<Promise<void>> = [];

    const fetchComBarreira = (async (entrada: string | URL | Request, init?: RequestInit) => {
      if (segurando) await refreshPendente;
      return rede.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, {
      fetch: fetchComBarreira,
      agora: () => agora,
      validadeEmMs: 1000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    const inicial = await fonte.listarParlamentares();
    const pedidosIniciais = rede.pedidos.length;

    segurando = true;
    agora = 1001;
    const resultados = await Promise.all(Array.from({ length: 10 }, () => fonte.listarParlamentares()));
    for (const r of resultados) expect(r).toEqual(inicial);
    expect(pendentes).toHaveLength(1);

    liberarRefresh();
    await Promise.all(pendentes);
    expect(rede.pedidos.length).toBe(pedidosIniciais * 2);
  });

  it('aplica espera exponencial após falhas 503, sem chamadas na janela de espera, e zera após sucesso', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    const pendentes: Array<Promise<void>> = [];
    const rejeicoesNaoTratadas: unknown[] = [];
    const aoRejeitar = (motivo: unknown) => {
      rejeicoesNaoTratadas.push(motivo);
    };
    process.on('unhandledRejection', aoRejeitar);

    try {
      const fonte = criarFonteDoSupabase(config, {
        fetch: rede.fetch,
        agora: () => agora,
        validadeEmMs: 1000,
        esperaAposFalhaEmMs: 30_000,
        maxEsperaAposFalhaEmMs: 100_000,
        agendarEmSegundoPlano: (tarefa) => {
          pendentes.push(tarefa());
        },
      });

      const drenar = async () => {
        await Promise.all(pendentes.splice(0));
      };

      const antes = await fonte.listarParlamentares();
      const pedidosAposCargaInicial = rede.pedidos.length;

      // Falha 1 em t = 2_000 → cooldown de 30_000 ms (até t = 32_000)
      rede.estado.falhar = 503;
      agora = 2_000;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      const pedidosAposFalha1 = rede.pedidos.length;
      expect(pedidosAposFalha1).toBeGreaterThan(pedidosAposCargaInicial);

      // Dentro da janela de 30_000 ms (t = 31_999): zero chamadas ao PostgREST
      agora = 31_999;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      expect(rede.pedidos.length).toBe(pedidosAposFalha1);

      // Falha 2 em t = 32_000 → cooldown dobra para 60_000 ms (até t = 92_000)
      agora = 32_000;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      const pedidosAposFalha2 = rede.pedidos.length;
      expect(pedidosAposFalha2).toBeGreaterThan(pedidosAposFalha1);

      // Dentro da janela de 60_000 ms (t = 91_999): zero chamadas
      agora = 91_999;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      expect(rede.pedidos.length).toBe(pedidosAposFalha2);

      // Falha 3 em t = 92_000 → 120_000 ms limitado ao teto de 100_000 ms (até t = 192_000)
      agora = 92_000;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      const pedidosAposFalha3 = rede.pedidos.length;
      expect(pedidosAposFalha3).toBeGreaterThan(pedidosAposFalha2);

      // Dentro da janela limitada de 100_000 ms (t = 191_999): zero chamadas
      agora = 191_999;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      expect(rede.pedidos.length).toBe(pedidosAposFalha3);

      // Sucesso em t = 192_000 → zera contador de falhas e limpa cooldown
      rede.estado.falhar = null;
      agora = 192_000;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      const pedidosAposSucesso = rede.pedidos.length;
      expect(pedidosAposSucesso).toBeGreaterThan(pedidosAposFalha3);

      // Nova falha após TTL expirar (t = 193_500) volta ao atraso base de 30_000 ms (até t = 223_500)
      rede.estado.falhar = 503;
      agora = 193_500;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      const pedidosAposNovaFalha = rede.pedidos.length;
      expect(pedidosAposNovaFalha).toBeGreaterThan(pedidosAposSucesso);

      agora = 223_499;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      expect(rede.pedidos.length).toBe(pedidosAposNovaFalha);

      agora = 223_500;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await drenar();
      expect(rede.pedidos.length).toBeGreaterThan(pedidosAposNovaFalha);

      expect(rejeicoesNaoTratadas).toEqual([]);
    } finally {
      process.off('unhandledRejection', aoRejeitar);
    }
  });

  it('continua atualizando em memória se agendarEmSegundoPlano lançar erro fora de requisição sem registrar console.error', async () => {
    const erroConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const rede = postgrestDeMentira();
      let agora = 0;
      const fonte = criarFonteDoSupabase(config, {
        fetch: rede.fetch,
        agora: () => agora,
        validadeEmMs: 1000,
        agendarEmSegundoPlano: () => {
          throw new Error('outside request scope');
        },
      });

      const antes = await fonte.listarParlamentares();
      const primeiros = rede.pedidos.length;
      agora = 1001;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rede.pedidos.length).toBe(primeiros * 2);
      expect(erroConsole).not.toHaveBeenCalled();
    } finally {
      erroConsole.mockRestore();
    }
  });

  it('registra console.error quando agendarEmSegundoPlano lança erro inesperado e mantém a atualização em memória', async () => {
    const erroConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
    const falha = new Error('agendador indisponível');
    try {
      const rede = postgrestDeMentira();
      let agora = 0;
      const fonte = criarFonteDoSupabase(config, {
        fetch: rede.fetch,
        agora: () => agora,
        validadeEmMs: 1000,
        agendarEmSegundoPlano: () => {
          throw falha;
        },
      });

      const antes = await fonte.listarParlamentares();
      const primeiros = rede.pedidos.length;
      agora = 1001;
      expect(await fonte.listarParlamentares()).toEqual(antes);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rede.pedidos.length).toBe(primeiros * 2);
      expect(erroConsole).toHaveBeenCalledTimes(1);
      expect(erroConsole.mock.calls[0]?.[1]).toBe(falha);
    } finally {
      erroConsole.mockRestore();
    }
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

  it('delega ao Zod quando há linha inválida em voto ou em índice posterior, preservando índice e campo', async () => {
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
    const votoValido = {
      votacao_id: 'camara:10-1',
      parlamentar_id: 'camara:1',
      categoria: 'sim',
      valor_original: 'Sim',
      motivo: null,
      partido: 'PEX',
      uf: 'MG',
    };

    const comTabelas = (parlamentares: unknown[], votacoes: unknown[], votos: unknown[] = []) => {
      const fetchMock = (async (entrada: string | URL | Request) => {
        const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
        const corpo = tabela === 'parlamentar' ? parlamentares : tabela === 'votacao' ? votacoes : votos;
        return new Response(JSON.stringify(corpo), { status: 200 });
      }) as typeof fetch;
      return criarFonteDoSupabase(config, { fetch: fetchMock });
    };

    await expect(
      comTabelas([parlamentarValido, { ...parlamentarValido, id: 'senado:1' }], [votacaoValida]).listarParlamentares(),
    ).rejects.toThrow(/parlamentar\[1\] fora do formato — id: id deve ser "camara:1"/);

    await expect(
      comTabelas([parlamentarValido], [votacaoValida, { ...votacaoValida, placar_abstencao: null }]).listarVotacoes(),
    ).rejects.toThrow(/votacao\[1\] fora do formato — placar_abstencao: votação nominal aberta exige placar_abstencao/);

    await expect(
      comTabelas([parlamentarValido], [votacaoValida], [votoValido, { ...votoValido, categoria: 'invalida' }]).votosDoParlamentar('camara:1'),
    ).rejects.toThrow(/voto\[1\] fora do formato — categoria/);

    await expect(
      comTabelas([parlamentarValido], [votacaoValida], [{ ...votoValido, uf: 'mg' }]).votosDoParlamentar('camara:1'),
    ).rejects.toThrow(/voto\[0\] fora do formato — uf: UF deve ter 2 letras maiúsculas/);
  });

  it('paridade de linhaVotacaoSite: todo campo sobrescrito rejeita inválidos no caminho rápido e no Zod', async () => {
    const camposEstendidos = Object.keys(linhaVotacaoSite.shape).filter(
      (campo) =>
        linhaVotacaoSite.shape[campo as keyof typeof linhaVotacaoSite.shape] !==
        LinhaVotacao.shape[campo as keyof typeof LinhaVotacao.shape],
    );

    const invalidosPorCampoEstendido: Record<string, readonly unknown[]> = {
      proposicao_url: ['javascript:alert(1)', 'ftp://exemplo.gov.br', 'https://[invalido'],
      url_fonte: ['javascript:alert(1)', 'ftp://exemplo.gov.br', 'https://[invalido'],
    };

    expect(camposEstendidos.sort()).toEqual(Object.keys(invalidosPorCampoEstendido).sort());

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

    expect(votacoesSiteDasLinhas([votacaoValida])).toEqual([
      votacaoSiteDaLinha(linhaVotacaoSite.parse(votacaoValida)),
    ]);

    for (const campo of camposEstendidos) {
      const invalidos = invalidosPorCampoEstendido[campo] ?? [];
      expect(invalidos.length, `casos inválidos para ${campo}`).toBeGreaterThan(0);

      for (const valorInvalido of invalidos) {
        const linhaInvalida = { ...votacaoValida, [campo]: valorInvalido };
        expect(LinhaVotacao.safeParse(linhaInvalida).success, `base aceita ${campo}=${String(valorInvalido)}`).toBe(true);
        expect(linhaVotacaoSite.safeParse(linhaInvalida).success, `Zod estendido rejeita ${campo}=${String(valorInvalido)}`).toBe(
          false,
        );
        expect(
          votacoesSiteDasLinhas([linhaInvalida]),
          `caminho rápido rejeita ${campo}=${String(valorInvalido)}`,
        ).toBeNull();

        const fetchMock = (async (entrada: string | URL | Request) => {
          const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
          const corpo = tabela === 'parlamentar' ? [parlamentarValido] : [linhaInvalida];
          return new Response(JSON.stringify(corpo), { status: 200 });
        }) as typeof fetch;

        await expect(criarFonteDoSupabase(config, { fetch: fetchMock }).listarVotacoes()).rejects.toThrow(
          new RegExp(`votacao\\[0\\] fora do formato — ${campo}:`),
        );
      }
    }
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

describe('regressão: buscarResumoVotacao lê apenas do catálogo em memória sem consultar /rest/v1/voto', () => {
  it('resolve votações existentes e ausentes com zero requisições a /rest/v1/voto', async () => {
    const dadosExemplo = coletaDeExemplo();
    const rede = postgrestDeMentira(dadosExemplo);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch });
    const arquivo = criarFonteDaColeta(lerColeta(dadosExemplo, 'exemplo'), { tipo: 'exemplo' });

    const { itens } = await arquivo.listarVotacoes({ limite: 5 });
    expect(itens.length).toBeGreaterThan(0);

    for (const v of itens) {
      expect(await supabase.buscarResumoVotacao(v.casa, v.idCasa)).toEqual(v);
    }
    expect(await supabase.buscarResumoVotacao('camara', 'nao-existe')).toBeNull();

    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);
    expect(rede.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
  });
});

describe('regressão: buscarVotacao não consulta /rest/v1/voto para votações não nominais', () => {
  it('retorna imediatamente com zero requisições a /rest/v1/voto em votação simbólica e igual à fonte do arquivo', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Bruno'), parlamentar('camara:2', 'Ana')],
      votacoes: [
        votacao('camara:10-1', '2026-10-20', { nominal: false, placar: null }),
        votacao('camara:10-2', '2026-10-21', { nominal: true }),
      ],
      votos: [voto('camara:10-2', 'camara:1'), voto('camara:10-2', 'camara:2')],
    });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch });
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    const detalhe = await supabase.buscarVotacao('camara', '10-1');
    expect(detalhe).toEqual(await arquivo.buscarVotacao('camara', '10-1'));
    expect(detalhe?.votos).toEqual([]);
    expect(detalhe?.daMesmaProposicao).toHaveLength(2);
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);
  });

  it('continua consultando /rest/v1/voto e ordenando votos em votações nominais abertas e secretas com participação', async () => {
    const base = coleta({
      parlamentares: [
        parlamentar('camara:1', 'Carlos'),
        parlamentar('camara:2', 'Ana'),
        parlamentar('senado:1', 'Bruno'),
        parlamentar('senado:2', 'Ágata'),
      ],
      votacoes: [
        votacao('camara:20-1', '2026-10-20', { nominal: true, secreta: false }),
        votacao('senado:30-1', '2026-10-21', { nominal: true, secreta: true, placar: null }),
      ],
      votos: [
        voto('camara:20-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' }),
        voto('camara:20-1', 'camara:2', { categoria: 'nao', valorOriginal: 'Não' }),
        voto('senado:30-1', 'senado:1', { categoria: 'secreto', valorOriginal: 'Votou' }),
        voto('senado:30-1', 'senado:2', { categoria: 'secreto', valorOriginal: 'Votou' }),
      ],
    });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch });
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    const aberta = await supabase.buscarVotacao('camara', '20-1');
    expect(aberta).toEqual(await arquivo.buscarVotacao('camara', '20-1'));
    expect(aberta?.votos.map((v) => v.parlamentar.nome)).toEqual(['Ana', 'Carlos']);

    const secreta = await supabase.buscarVotacao('senado', '30-1');
    expect(secreta).toEqual(await arquivo.buscarVotacao('senado', '30-1'));
    expect(secreta?.votos.map((v) => v.parlamentar.nome)).toEqual(['Ágata', 'Bruno']);

    const pedidosVoto = rede.pedidos.filter((p) => p.tabela === 'voto');
    expect(pedidosVoto).toHaveLength(2);
    expect(pedidosVoto.map((p) => p.url.searchParams.get('votacao_id'))).toEqual(['eq.camara:20-1', 'eq.senado:30-1']);
  });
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

describe('reaproveitamento de cache derivado entre atualizações do Supabase', () => {
  it('reaproveita tipo, temas e texto de busca para votações inalteradas e recalcula apenas alteradas ou novas', async () => {
    const pl = (numero: string, ementa: string) => ({ sigla: 'PL', numero, ano: 2026, ementa, url: null });
    const vInalterada = votacao('camara:1-1', '2026-10-01', {
      descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.',
      proposicao: pl('10', 'Cria vagas em escolas públicas.'),
    });
    const vEditadaAntes = votacao('camara:1-2', '2026-10-02', {
      descricao: 'Aprovado o Projeto de Lei nº 20, de 2026.',
      proposicao: pl('20', 'Dispõe sobre hospitais públicos.'),
    });
    const vEditadaDepois = votacao('camara:1-2', '2026-10-02', {
      descricao: 'Aprovada a Redação Final.',
      proposicao: pl('20', 'Dispõe sobre inteligência artificial.'),
    });
    const vRemovida = votacao('camara:1-3', '2026-10-03', {
      descricao: 'Aprovado o Requerimento de Urgência.',
      proposicao: pl('30', 'Altera normas de transporte rodoviário.'),
    });
    const vAdicionada = votacao('senado:2-1', '2026-10-04', {
      descricao: 'Votação nominal do Projeto de Lei nº 40, de 2026.',
      proposicao: pl('40', 'Dispõe sobre inteligência artificial e dados pessoais.'),
    });

    const baseV1 = coleta({ parlamentares: [parlamentar('camara:1', 'Ana')], votacoes: [vInalterada, vEditadaAntes, vRemovida] });
    const baseV2 = coleta({ parlamentares: [parlamentar('camara:1', 'Ana')], votacoes: [vInalterada, vEditadaDepois, vAdicionada] });

    const redeV1 = postgrestDeMentira(baseV1);
    const redeV2 = postgrestDeMentira(baseV2);
    let versao = 1;
    let agora = 0;
    const pendentes: Array<Promise<void>> = [];

    const fonte = criarFonteDoSupabase(config, {
      fetch: ((entrada, init) => (versao === 1 ? redeV1.fetch(entrada, init) : redeV2.fetch(entrada, init))) as typeof fetch,
      agora: () => agora,
      validadeEmMs: 1000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    // Aquece tipo, temas e textoDeBusca das 3 votações da v1
    await fonte.listarVotacoes({ tipos: ['decisao', 'autoridade'], tema: 'educacao', busca: 'escola', contarSemTipos: true });
    await fonte.listarVotacoes({ busca: 'hospitais' });

    // Expira TTL e conclui atualização em segundo plano de votações para v2
    versao = 2;
    agora = 2000;
    await fonte.listarVotacoes();
    await Promise.all(pendentes.splice(0));

    vi.clearAllMocks();

    // Consulta após refresh: vInalterada já está em cache; apenas vEditadaDepois e vAdicionada são recalculadas
    const resultado = await fonte.listarVotacoes({
      tipos: ['decisao', 'autoridade'],
      tema: 'tecnologia',
      busca: 'inteligencia',
      contarSemTipos: true,
    });
    expect(resultado.itens.map((v) => v.id)).toEqual(['senado:2-1']);
    expect(resultado.total).toBe(1);
    expect(resultado.totalSemTipos).toBe(2); // vAdicionada (decisao) + vEditadaDepois (procedimento)

    // vInalterada não foi reclassificada em temas, tipo nem texto de busca
    expect(classificacao.temasDaVotacao).toHaveBeenCalledTimes(2);
    expect(classificacao.tipoDaVotacao).toHaveBeenCalledTimes(2);
    // 1 normalizarTexto do termo 'inteligencia' + 2 das votações editada/adicionada = 3
    expect(classificacao.normalizarTexto).toHaveBeenCalledTimes(3);

    // vRemovida não aparece mais e vInalterada continua acessível sem recomputar
    vi.clearAllMocks();
    const escolas = await fonte.listarVotacoes({ tema: 'educacao', busca: 'escola' });
    expect(escolas.itens.map((v) => v.id)).toEqual(['camara:1-1']);
    expect(classificacao.temasDaVotacao).not.toHaveBeenCalled();
    // Apenas o termo 'escola' é normalizado (1 chamada)
    expect(classificacao.normalizarTexto).toHaveBeenCalledTimes(1);
  });
});

describe('regressão: projeção de colunas por consulta e fallback Zod em linhas projetadas inválidas', () => {
  it('envia apenas as colunas necessárias em cada consulta de voto e mantém paridade com o arquivo', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana'), parlamentar('camara:2', 'Bruno')],
      votacoes: [
        votacao('camara:10-1', '2026-10-01'),
        votacao('camara:10-2', '2026-10-02'),
        votacao('camara:10-3', '2026-10-03'),
      ],
      votos: [
        voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim', motivo: null, partido: 'PEX', uf: 'MG' }),
        voto('camara:10-2', 'camara:1', { categoria: 'ausente_justificado', valorOriginal: 'Art. 17', motivo: 'Missão oficial', partido: 'PEX', uf: 'MG' }),
        voto('camara:10-3', 'camara:1', { categoria: 'nao', valorOriginal: 'Não', motivo: null, partido: 'PEX', uf: 'MG' }),
        voto('camara:10-1', 'camara:2', { categoria: 'nao', valorOriginal: 'Não', motivo: null, partido: 'PDM', uf: 'SP' }),
      ],
    });

    const rede = postgrestDeMentira(base);
    const supabase = criarFonteDoSupabase(config, { fetch: rede.fetch, tamanhoDaPagina: 2 });
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    expect(await supabase.registrosResumidosDoParlamentar('camara:1')).toEqual(
      await arquivo.registrosResumidosDoParlamentar('camara:1'),
    );
    const pedidosResumidos = rede.pedidos.filter((p) => p.tabela === 'voto');
    expect(pedidosResumidos).toHaveLength(2); // 3 votos com tamanhoDaPagina=2
    for (const p of pedidosResumidos) {
      expect(p.url.searchParams.get('select')).toBe('votacao_id,categoria');
      expect(p.url.searchParams.get('order')).toBe('votacao_id.asc');
    }

    const antesRegistros = rede.pedidos.length;
    expect(await supabase.registrosDoParlamentar('camara:1')).toEqual(await arquivo.registrosDoParlamentar('camara:1'));
    const pedidosRegistros = rede.pedidos.slice(antesRegistros).filter((p) => p.tabela === 'voto');
    expect(pedidosRegistros).toHaveLength(2);
    for (const p of pedidosRegistros) {
      expect(p.url.searchParams.get('select')).toBe('votacao_id,categoria,valor_original,motivo,partido,uf');
      expect(p.url.searchParams.get('select')).not.toContain('parlamentar_id');
    }

    const antesVotacao = rede.pedidos.length;
    expect(await supabase.buscarVotacao('camara', '10-1')).toEqual(await arquivo.buscarVotacao('camara', '10-1'));
    const pedidosVotacao = rede.pedidos.slice(antesVotacao).filter((p) => p.tabela === 'voto');
    expect(pedidosVotacao.length).toBeGreaterThanOrEqual(1);
    for (const p of pedidosVotacao) {
      expect(p.url.searchParams.get('select')).toBe('parlamentar_id,categoria,partido,uf');
      expect(p.url.searchParams.get('order')).toBe('parlamentar_id.asc');
      expect(p.url.searchParams.get('select')).not.toContain('votacao_id');
      expect(p.url.searchParams.get('select')).not.toContain('valor_original');
      expect(p.url.searchParams.get('select')).not.toContain('motivo');
    }
  });

  it('reporta tabela, índice e campo exato via Zod quando uma linha projetada é inválida', async () => {
    const parlamentarValido = {
      id: 'camara:1',
      casa: 'camara',
      id_casa: '1',
      nome: 'Ana',
      partido: 'PEX',
      uf: 'MG',
      referencia_data: '2026-10-28',
    };
    const votacaoProjetadaValida = {
      id: 'camara:10-1',
      casa: 'camara',
      id_casa: '10-1',
      data: '2026-10-28',
      data_hora: '2026-10-28T15:00:00',
      descricao: 'Aprovado o PL 1.',
      resultado: 'aprovada',
      secreta: false,
      nominal: true,
      proposicao_sigla: 'PL',
      proposicao_numero: '1',
      proposicao_ano: 2026,
      proposicao_ementa: 'Teste.',
      proposicao_url: 'https://dadosabertos.camara.leg.br/proposicoes/1',
      placar_sim: 10,
      placar_nao: 5,
      placar_abstencao: 0,
      url_fonte: 'https://dadosabertos.camara.leg.br/votacoes/10-1',
    };

    const comTabelas = (votacoes: unknown[], votos: unknown[] = []) => {
      const fetchMock = (async (entrada: string | URL | Request) => {
        const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
        const corpo = tabela === 'parlamentar' ? [parlamentarValido] : tabela === 'votacao' ? votacoes : votos;
        return new Response(JSON.stringify(corpo), { status: 200 });
      }) as typeof fetch;
      return criarFonteDoSupabase(config, { fetch: fetchMock });
    };

    // Votação projetada (18 colunas, sem orgao/proposicao_id_casa/url_api) válida passa no caminho rápido
    expect((await comTabelas([votacaoProjetadaValida]).listarVotacoes()).itens).toHaveLength(1);

    // Votação projetada inválida: id inconsistente, link não-http, placar ausente em nominal aberta
    await expect(comTabelas([{ ...votacaoProjetadaValida, id: 'senado:10-1' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — id: id deve ser "camara:10-1"/,
    );
    await expect(comTabelas([{ ...votacaoProjetadaValida, url_fonte: 'ftp://invalido' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — url_fonte: link precisa ser http\(s\)/,
    );
    await expect(comTabelas([{ ...votacaoProjetadaValida, proposicao_url: 'data:text/html,x' }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — proposicao_url: link precisa ser http\(s\)/,
    );
    await expect(comTabelas([{ ...votacaoProjetadaValida, placar_sim: null }]).listarVotacoes()).rejects.toThrow(
      /votacao\[0\] fora do formato — placar_sim: votação nominal aberta exige placar_sim/,
    );

    // Voto resumido (2 colunas) inválido
    await expect(
      comTabelas([votacaoProjetadaValida], [{ votacao_id: 'camara:10-1', categoria: 'sim' }, { votacao_id: 'camara:10-1', categoria: 'errada' }])
        .registrosResumidosDoParlamentar('camara:1'),
    ).rejects.toThrow(/voto\[1\] fora do formato — categoria/);
    await expect(
      comTabelas([votacaoProjetadaValida], [{ votacao_id: '', categoria: 'sim' }]).registrosResumidosDoParlamentar('camara:1'),
    ).rejects.toThrow(/voto\[0\] fora do formato — votacao_id/);

    // Voto da votação (4 colunas) inválido
    await expect(
      comTabelas([votacaoProjetadaValida], [{ parlamentar_id: 'camara:1', categoria: 'sim', partido: 'PEX', uf: 'sp' }]).buscarVotacao('camara', '10-1'),
    ).rejects.toThrow(/voto\[0\] fora do formato — uf: UF deve ter 2 letras maiúsculas/);
    await expect(
      comTabelas([votacaoProjetadaValida], [{ parlamentar_id: '', categoria: 'sim', partido: 'PEX', uf: 'SP' }]).buscarVotacao('camara', '10-1'),
    ).rejects.toThrow(/voto\[0\] fora do formato — parlamentar_id/);

    // Voto do parlamentar (6 colunas, sem parlamentar_id) inválido
    await expect(
      comTabelas([votacaoProjetadaValida], [{ votacao_id: 'camara:10-1', categoria: 'sim', valor_original: 123, motivo: null, partido: 'PEX', uf: 'MG' }])
        .registrosDoParlamentar('camara:1'),
    ).rejects.toThrow(/voto\[0\] fora do formato — valor_original/);
  });
});

describe('regressão: caches independentes por tabela e sobreposição de consultas de votos', () => {
  it('listarParlamentares e buscarParlamentar a frio fazem zero requisições a /rest/v1/votacao e /rest/v1/voto', async () => {
    const rede1 = postgrestDeMentira();
    const fonte1 = criarFonteDoSupabase(config, { fetch: rede1.fetch });
    const todos = await fonte1.listarParlamentares();
    expect(todos.length).toBeGreaterThan(0);
    expect(rede1.pedidos.some((p) => p.tabela === 'parlamentar')).toBe(true);
    expect(rede1.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(0);
    expect(rede1.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);

    const rede2 = postgrestDeMentira();
    const fonte2 = criarFonteDoSupabase(config, { fetch: rede2.fetch });
    const primeiro = todos[0]!;
    expect(await fonte2.buscarParlamentar(primeiro.casa, primeiro.idCasa)).toEqual(primeiro);
    expect(await fonte2.buscarParlamentar('camara', 'nao-existe')).toBeNull();
    expect(rede2.pedidos.some((p) => p.tabela === 'parlamentar')).toBe(true);
    expect(rede2.pedidos.filter((p) => p.tabela === 'votacao')).toHaveLength(0);
    expect(rede2.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);
  });

  it('listarVotacoes, buscarResumoVotacao e buscarVotacao não nominal/ausente fazem zero requisições a /rest/v1/parlamentar', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana')],
      votacoes: [
        votacao('camara:10-1', '2026-10-20', { nominal: false, placar: null }),
        votacao('camara:10-2', '2026-10-21', { nominal: true }),
      ],
      votos: [voto('camara:10-2', 'camara:1')],
    });

    const rede1 = postgrestDeMentira(base);
    const fonte1 = criarFonteDoSupabase(config, { fetch: rede1.fetch });
    expect((await fonte1.listarVotacoes()).itens).toHaveLength(2);
    expect(rede1.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
    expect(rede1.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(0);
    expect(rede1.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);

    const rede2 = postgrestDeMentira(base);
    const fonte2 = criarFonteDoSupabase(config, { fetch: rede2.fetch });
    expect((await fonte2.buscarResumoVotacao('camara', '10-1'))?.id).toBe('camara:10-1');
    expect(await fonte2.buscarResumoVotacao('camara', 'nao-existe')).toBeNull();
    expect(rede2.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
    expect(rede2.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(0);
    expect(rede2.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);

    const rede3 = postgrestDeMentira(base);
    const fonte3 = criarFonteDoSupabase(config, { fetch: rede3.fetch });
    expect(await fonte3.buscarVotacao('camara', 'nao-existe')).toBeNull();
    expect((await fonte3.buscarVotacao('camara', '10-1'))?.votos).toEqual([]);
    expect(rede3.pedidos.some((p) => p.tabela === 'votacao')).toBe(true);
    expect(rede3.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(0);
    expect(rede3.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);
  });

  it('registrosDoParlamentar a frio inicia /rest/v1/voto antes de /rest/v1/votacao terminar a paginação', async () => {
    const votacoes = Array.from({ length: 5 }, (_, i) =>
      votacao(`camara:100-${i + 1}`, `2026-01-0${i + 1}`, { nominal: i % 2 === 0 }),
    );
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana'), parlamentar('senado:2', 'Bruno')],
      votacoes,
      votos: [voto('camara:100-1', 'camara:1'), voto('camara:100-5', 'camara:1')],
    });

    const rede = postgrestDeMentira(base);
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    let liberarPagina2Votacao!: () => void;
    const barreiraVotacao = new Promise<void>((resolve) => {
      liberarPagina2Votacao = resolve;
    });
    let paginasVotacao = 0;
    let votoIniciouAntesDeVotacaoTerminar = false;
    let votacaoTerminou = false;

    const fetchComBarreira = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (tabela === 'votacao') {
        paginasVotacao += 1;
        if (paginasVotacao === 2) {
          // Só termina a paginação de `votacao` depois que `/rest/v1/voto` tiver sido iniciado.
          await barreiraVotacao;
          votacaoTerminou = true;
        }
      }
      if (tabela === 'voto') {
        if (!votacaoTerminou) votoIniciouAntesDeVotacaoTerminar = true;
        liberarPagina2Votacao();
      }
      return rede.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, { fetch: fetchComBarreira, tamanhoDaPagina: 2 });
    const registros = await fonte.registrosDoParlamentar('camara:1');

    expect(votoIniciouAntesDeVotacaoTerminar).toBe(true);
    expect(paginasVotacao).toBeGreaterThanOrEqual(2);
    expect(registros).toEqual(await arquivo.registrosDoParlamentar('camara:1'));
    expect(await fonte.registrosDoParlamentar('camara:desconhecido')).toEqual([]);
  });

  it('votosDoParlamentar a frio sobrepõe /rest/v1/voto com /rest/v1/votacao sem consultar /rest/v1/parlamentar', async () => {
    const votacoes = Array.from({ length: 5 }, (_, i) => votacao(`camara:200-${i + 1}`, `2026-02-0${i + 1}`));
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana')],
      votacoes,
      votos: [voto('camara:200-1', 'camara:1'), voto('camara:200-4', 'camara:1')],
    });
    const rede = postgrestDeMentira(base);
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    let liberarVotacao!: () => void;
    const barreiraVotacao = new Promise<void>((resolve) => {
      liberarVotacao = resolve;
    });
    let votoIniciouAntesDeVotacaoTerminar = false;
    let votacaoTerminou = false;

    const fetchComBarreira = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (tabela === 'votacao') {
        await barreiraVotacao;
        votacaoTerminou = true;
      }
      if (tabela === 'voto') {
        if (!votacaoTerminou) votoIniciouAntesDeVotacaoTerminar = true;
        liberarVotacao();
      }
      return rede.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, { fetch: fetchComBarreira });
    const pagina = await fonte.votosDoParlamentar('camara:1');

    expect(votoIniciouAntesDeVotacaoTerminar).toBe(true);
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar')).toHaveLength(0);
    expect(pagina).toEqual(await arquivo.votosDoParlamentar('camara:1'));
  });

  it('buscarVotacao nominal busca parlamentares e votos em paralelo', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Carlos'), parlamentar('camara:2', 'Ana')],
      votacoes: [votacao('camara:300-1', '2026-03-01', { nominal: true })],
      votos: [voto('camara:300-1', 'camara:1'), voto('camara:300-1', 'camara:2')],
    });
    const rede = postgrestDeMentira(base);
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    let liberarParlamentar!: () => void;
    const barreiraParlamentar = new Promise<void>((resolve) => {
      liberarParlamentar = resolve;
    });
    let votoIniciouDuranteParlamentar = false;
    let parlamentarTerminou = false;

    const fetchComBarreira = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (tabela === 'parlamentar') {
        await barreiraParlamentar;
        parlamentarTerminou = true;
      }
      if (tabela === 'voto') {
        if (!parlamentarTerminou) votoIniciouDuranteParlamentar = true;
        liberarParlamentar();
      }
      return rede.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, { fetch: fetchComBarreira });
    const detalhe = await fonte.buscarVotacao('camara', '300-1');

    expect(votoIniciouDuranteParlamentar).toBe(true);
    expect(detalhe).toEqual(await arquivo.buscarVotacao('camara', '300-1'));
  });

  it('falha ao atualizar uma tabela ativa backoff apenas nela e preserva cache expirado das duas tabelas', async () => {
    const rede = postgrestDeMentira();
    let agora = 0;
    const pendentes: Array<Promise<void>> = [];
    const tabelasFalhando = new Set<string>();

    let tentativasVotacao = 0;
    const fetchSeletivo = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (tabela === 'votacao') tentativasVotacao += 1;
      if (tabelasFalhando.has(tabela)) {
        return new Response(JSON.stringify({ code: '503' }), { status: 503 });
      }
      return rede.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, {
      fetch: fetchSeletivo,
      agora: () => agora,
      validadeEmMs: 1000,
      esperaAposFalhaEmMs: 30_000,
      maxEsperaAposFalhaEmMs: 100_000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    const drenar = async () => {
      await Promise.all(pendentes.splice(0));
    };

    const parlamentaresAntes = await fonte.listarParlamentares();
    const votacoesAntes = await fonte.listarVotacoes();
    const pedidosP1 = rede.pedidos.filter((p) => p.tabela === 'parlamentar').length;
    const pedidosV1 = rede.pedidos.filter((p) => p.tabela === 'votacao').length;

    // Expira TTL: `votacao` falha (entra em backoff de 30s), `parlamentar` atualiza normalmente.
    tabelasFalhando.add('votacao');
    agora = 2_000;
    expect(await fonte.listarVotacoes()).toEqual(votacoesAntes);
    expect(await fonte.listarParlamentares()).toEqual(parlamentaresAntes);
    await drenar();

    const pedidosP2 = rede.pedidos.filter((p) => p.tabela === 'parlamentar').length;
    const pedidosV2 = rede.pedidos.filter((p) => p.tabela === 'votacao').length;
    const tentativasVotacaoAposFalha = tentativasVotacao;
    expect(pedidosP2).toBeGreaterThan(pedidosP1);
    expect(pedidosV2).toBe(pedidosV1); // falhou antes de chegar em rede.fetch
    expect(tentativasVotacaoAposFalha).toBeGreaterThan(pedidosV1);

    // Em t = 3_500 (dentro do backoff de 30s de votacao, mas após TTL de parlamentar):
    // parlamentar atualiza normalmente, votacao não tenta de novo e devolve o cache expirado.
    agora = 3_500;
    expect(await fonte.listarVotacoes()).toEqual(votacoesAntes);
    expect(pendentes).toHaveLength(0); // votacao em backoff, nenhum refresh agendado
    expect(tentativasVotacao).toBe(tentativasVotacaoAposFalha);

    expect(await fonte.listarParlamentares()).toEqual(parlamentaresAntes);
    expect(pendentes).toHaveLength(1); // parlamentar sem backoff, refresh agendado
    await drenar();
    expect(rede.pedidos.filter((p) => p.tabela === 'parlamentar').length).toBeGreaterThan(pedidosP2);
    expect(tentativasVotacao).toBe(tentativasVotacaoAposFalha);

    // Após fim do backoff de votacao (t = 32_000) com recuperação, votacao atualiza normalmente.
    tabelasFalhando.delete('votacao');
    agora = 32_000;
    expect(await fonte.listarVotacoes()).toEqual(votacoesAntes);
    expect(pendentes).toHaveLength(1);
    await drenar();
    expect(rede.pedidos.filter((p) => p.tabela === 'votacao').length).toBeGreaterThan(pedidosV1);
  });

  it('evita unhandledRejection quando requisições concorrentes falham parcialmente', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana')],
      votacoes: [votacao('camara:10-1', '2026-10-20', { nominal: true })],
      votos: [voto('camara:10-1', 'camara:1')],
    });

    const rejeicoesNaoTratadas: unknown[] = [];
    const aoRejeitar = (motivo: unknown) => {
      rejeicoesNaoTratadas.push(motivo);
    };
    process.on('unhandledRejection', aoRejeitar);

    try {
      const criarFetchParcial = (falhas: Record<string, number>) => {
        const rede = postgrestDeMentira(base);
        return (async (entrada: string | URL | Request, init?: RequestInit) => {
          const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
          const status = falhas[tabela];
          if (status) {
            await new Promise((resolve) => setTimeout(resolve, tabela === 'voto' ? 5 : 1));
            return new Response(JSON.stringify({ code: String(status) }), { status });
          }
          return rede.fetch(entrada, init);
        }) as typeof fetch;
      };

      const fonte1 = criarFonteDoSupabase(config, { fetch: criarFetchParcial({ votacao: 503, voto: 500 }) });
      await expect(fonte1.registrosDoParlamentar('camara:1')).rejects.toThrow(/HTTP 503/);

      const fonte2 = criarFonteDoSupabase(config, { fetch: criarFetchParcial({ votacao: 503, voto: 500 }) });
      await expect(fonte2.votosDoParlamentar('camara:1')).rejects.toThrow(/HTTP 503/);

      const fonte3 = criarFonteDoSupabase(config, { fetch: criarFetchParcial({ parlamentar: 503, voto: 500 }) });
      await expect(fonte3.buscarVotacao('camara', '10-1')).rejects.toThrow(/HTTP 503/);

      // Aguarda timers/microtasks pendentes das promessas rejeitadas mais tarde.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rejeicoesNaoTratadas).toEqual([]);
    } finally {
      process.off('unhandledRejection', aoRejeitar);
    }
  });
});

describe('cache LRU limitado com SWR e coalescência em votosDo()', () => {
  it('reutiliza votos em memória dentro da validade com zero requisições extras e isola projeções diferentes', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana'), parlamentar('camara:2', 'Bruno')],
      votacoes: [
        votacao('camara:10-1', '2026-10-01'),
        votacao('camara:10-2', '2026-10-02'),
      ],
      votos: [
        voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim', motivo: 'Motivo teste' }),
        voto('camara:10-2', 'camara:1', { categoria: 'nao', valorOriginal: 'Não' }),
        voto('camara:10-1', 'camara:2', { categoria: 'sim', valorOriginal: 'Sim' }),
      ],
    });
    const rede = postgrestDeMentira(base);
    let agora = 0;
    const fonte = criarFonteDoSupabase(config, { fetch: rede.fetch, agora: () => agora, validadeEmMs: 1000 });
    const arquivo = criarFonteDaColeta(lerColeta(base, 'sintetica'), { tipo: 'exemplo' });

    // Primeira leitura de registrosDoParlamentar aquece a chave parlamentar:camara:1
    const registros1 = await fonte.registrosDoParlamentar('camara:1');
    expect(registros1).toEqual(await arquivo.registrosDoParlamentar('camara:1'));
    const pedidosVotoApos1 = rede.pedidos.filter((p) => p.tabela === 'voto').length;
    expect(pedidosVotoApos1).toBe(1);

    // Chamadas repetidas dentro da validade (registrosDoParlamentar e votosDoParlamentar) fazem 0 requisições extras
    agora = 999;
    expect(await fonte.registrosDoParlamentar('camara:1')).toEqual(registros1);
    expect(await fonte.votosDoParlamentar('camara:1')).toEqual(await arquivo.votosDoParlamentar('camara:1'));
    expect(await fonte.votosDoParlamentar('camara:1', { limite: 1 })).toEqual(
      await arquivo.votosDoParlamentar('camara:1', { limite: 1 }),
    );
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1);

    // Projeção resumida (2 colunas) usa chave própria parlamentar_resumo:camara:1 sem colidir com a projeção completa
    const resumidos1 = await fonte.registrosResumidosDoParlamentar('camara:1');
    expect(resumidos1).toEqual(await arquivo.registrosResumidosDoParlamentar('camara:1'));
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1 + 1);
    expect(await fonte.registrosResumidosDoParlamentar('camara:1')).toEqual(resumidos1);
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1 + 1);
    // Projeção completa continua intacta em cache com todos os campos (valorOriginal, motivo, partido, uf)
    expect(await fonte.registrosDoParlamentar('camara:1')).toEqual(registros1);
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1 + 1);

    // buscarVotacao aquece votacao:camara:10-1 e reutiliza em chamadas subsequentes dentro da validade
    const detalhe1 = await fonte.buscarVotacao('camara', '10-1');
    expect(detalhe1).toEqual(await arquivo.buscarVotacao('camara', '10-1'));
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1 + 2);

    expect(await fonte.buscarVotacao('camara', '10-1')).toEqual(detalhe1);
    expect(rede.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(pedidosVotoApos1 + 2);
  });

  it('coalesce 20 chamadas simultâneas a frio em uma única sequência de paginação (perfil, votação e /comparar)', async () => {
    const votacoes = Array.from({ length: 2500 }, (_, i) => {
      const dia = String((i % 28) + 1).padStart(2, '0');
      const mes = String((Math.floor(i / 28) % 12) + 1).padStart(2, '0');
      const ano = 2023 + Math.floor(i / (28 * 12));
      return votacao(`camara:${String(i + 1).padStart(5, '0')}-1`, `${ano}-${mes}-${dia}`);
    });
    const deputados = Array.from({ length: 5 }, (_, i) => parlamentar(`camara:${i + 1}`, `Deputado ${i + 1}`));
    const votos = deputados.flatMap((d) => votacoes.map((v) => voto(v.id, d.id)));
    const base = coleta({ parlamentares: deputados, votacoes, votos });

    // Cenário 1: 20 acessos simultâneos ao mesmo perfil (2.500 votos = 3 páginas, não 60)
    const redePerfil = postgrestDeMentira(base);
    const fontePerfil = criarFonteDoSupabase(config, { fetch: redePerfil.fetch });
    const resultadosPerfil = await Promise.all(
      Array.from({ length: 20 }, () => fontePerfil.registrosDoParlamentar('camara:1')),
    );
    expect(resultadosPerfil[0]).toHaveLength(2500);
    for (const r of resultadosPerfil) expect(r).toEqual(resultadosPerfil[0]);
    expect(redePerfil.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(3);

    // 10 acessos quentes adicionais ao mesmo perfil mantêm o total em 3 requisições
    for (let i = 0; i < 10; i++) {
      expect(await fontePerfil.registrosDoParlamentar('camara:1')).toEqual(resultadosPerfil[0]);
    }
    expect(redePerfil.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(3);

    // Cenário 2: 20 acessos simultâneos a uma votação nominal (1 requisição, não 20)
    const redeVotacao = postgrestDeMentira(base);
    const fonteVotacao = criarFonteDoSupabase(config, { fetch: redeVotacao.fetch });
    const resultadosVotacao = await Promise.all(
      Array.from({ length: 20 }, () => fonteVotacao.buscarVotacao('camara', '00001-1')),
    );
    expect(resultadosVotacao[0]?.votos).toHaveLength(5);
    for (const r of resultadosVotacao) expect(r).toEqual(resultadosVotacao[0]);
    expect(redeVotacao.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(1);

    // Cenário 3: 20 acessos simultâneos a /comparar com 5 deputados (15 páginas, não 300)
    const redeComparar = postgrestDeMentira(base);
    const fonteComparar = criarFonteDoSupabase(config, { fetch: redeComparar.fetch });
    await Promise.all(
      Array.from({ length: 20 }, () =>
        Promise.all(deputados.map((d) => fonteComparar.registrosResumidosDoParlamentar(d.id))),
      ),
    );
    expect(redeComparar.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(15);
  });

  it('devolve votos expirados sem bloquear, deduplica refresh em segundo plano e serve dados atualizados após concluir', async () => {
    const p1 = parlamentar('camara:1', 'Ana');
    const v1 = votacao('camara:10-1', '2026-10-01');
    const baseV1 = coleta({
      parlamentares: [p1],
      votacoes: [v1],
      votos: [voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' })],
    });
    const baseV2 = coleta({
      parlamentares: [p1],
      votacoes: [v1],
      votos: [voto('camara:10-1', 'camara:1', { categoria: 'nao', valorOriginal: 'Não' })],
    });

    const redeV1 = postgrestDeMentira(baseV1);
    const redeV2 = postgrestDeMentira(baseV2);
    let versao = 1;
    let agora = 0;
    let liberarRefresh!: () => void;
    const refreshPendente = new Promise<void>((resolve) => {
      liberarRefresh = resolve;
    });
    const pendentes: Array<Promise<void>> = [];

    const fetchControlado = (async (entrada: string | URL | Request, init?: RequestInit) => {
      const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
      if (versao === 2 && tabela === 'voto') await refreshPendente;
      return versao === 1 ? redeV1.fetch(entrada, init) : redeV2.fetch(entrada, init);
    }) as typeof fetch;

    const fonte = criarFonteDoSupabase(config, {
      fetch: fetchControlado,
      agora: () => agora,
      validadeEmMs: 1000,
      agendarEmSegundoPlano: (tarefa) => {
        pendentes.push(tarefa());
      },
    });

    // Carga inicial: voto "sim"
    const inicial = await fonte.votosDoParlamentar('camara:1');
    expect(inicial.itens[0]?.voto.categoria).toBe('sim');

    // Expira TTL: 10 chamadas simultâneas voltam imediatamente com "sim" e agendam apenas 1 refresh de votos
    // (nota: cacheVotacoes() também agenda 1 refresh de votacao, então drenamos ambos ao liberar)
    versao = 2;
    agora = 1001;
    const duranteRefresh = await Promise.all(
      Array.from({ length: 10 }, () => fonte.votosDoParlamentar('camara:1')),
    );
    for (const r of duranteRefresh) expect(r.itens[0]?.voto.categoria).toBe('sim');
    expect(redeV2.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(0);

    liberarRefresh();
    await Promise.all(pendentes.splice(0));
    expect(redeV2.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(1);

    // Próxima chamada já enxerga o voto atualizado "nao" sem novo fetch
    const atualizado = await fonte.votosDoParlamentar('camara:1');
    expect(atualizado.itens[0]?.voto.categoria).toBe('nao');
    expect(redeV2.pedidos.filter((p) => p.tabela === 'voto')).toHaveLength(1);
  });

  it('preserva último voto válido e aplica espera exponencial em falhas 503 em segundo plano sem rejeições não tratadas', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana')],
      votacoes: [votacao('camara:10-1', '2026-10-01')],
      votos: [voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' })],
    });
    const rede = postgrestDeMentira(base);
    let agora = 0;
    const pendentes: Array<Promise<void>> = [];
    const rejeicoesNaoTratadas: unknown[] = [];
    const aoRejeitar = (motivo: unknown) => {
      rejeicoesNaoTratadas.push(motivo);
    };
    process.on('unhandledRejection', aoRejeitar);

    try {
      const fonte = criarFonteDoSupabase(config, {
        fetch: rede.fetch,
        agora: () => agora,
        validadeEmMs: 1000,
        esperaAposFalhaEmMs: 30_000,
        maxEsperaAposFalhaEmMs: 100_000,
        agendarEmSegundoPlano: (tarefa) => {
          pendentes.push(tarefa());
        },
      });

      const drenar = async () => {
        await Promise.all(pendentes.splice(0));
      };
      const pedidosDeVoto = () => rede.pedidos.filter((p) => p.tabela === 'voto').length;

      const antes = await fonte.votosDoParlamentar('camara:1');
      expect(pedidosDeVoto()).toBe(1);

      // Falha 1 em t = 2_000 → cooldown de 30_000 ms (até t = 32_000)
      rede.estado.falhar = 503;
      agora = 2_000;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(2);

      // Dentro da janela de 30_000 ms (t = 31_999): zero chamadas de voto
      agora = 31_999;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(2);

      // Falha 2 em t = 32_000 → cooldown dobra para 60_000 ms (até t = 92_000)
      agora = 32_000;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(3);

      // Dentro da janela de 60_000 ms (t = 91_999): zero chamadas de voto
      agora = 91_999;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(3);

      // Falha 3 em t = 92_000 → limitado ao teto de 100_000 ms (até t = 192_000)
      agora = 92_000;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(4);

      agora = 191_999;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(4);

      // Sucesso em t = 192_000 → zera backoff
      rede.estado.falhar = null;
      agora = 192_000;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(5);

      // Nova falha após TTL expirar volta ao atraso base de 30_000 ms
      rede.estado.falhar = 503;
      agora = 193_500;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(6);

      agora = 223_499;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(6);

      agora = 223_500;
      expect(await fonte.votosDoParlamentar('camara:1')).toEqual(antes);
      await drenar();
      expect(pedidosDeVoto()).toBe(7);

      expect(rejeicoesNaoTratadas).toEqual([]);
    } finally {
      process.off('unhandledRejection', aoRejeitar);
    }
  });

  it('não guarda falhas a frio no cache e permite nova tentativa imediata', async () => {
    const base = coleta({
      parlamentares: [parlamentar('camara:1', 'Ana')],
      votacoes: [votacao('camara:10-1', '2026-10-01')],
      votos: [voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' })],
    });
    const rede = postgrestDeMentira(base);
    let falharVoto = true;
    const fonte = criarFonteDoSupabase(config, {
      fetch: (async (entrada: string | URL | Request, init?: RequestInit) => {
        const tabela = new URL(String(entrada)).pathname.replace('/rest/v1/', '');
        if (tabela === 'voto' && falharVoto) return new Response(JSON.stringify({}), { status: 503 });
        return rede.fetch(entrada, init);
      }) as typeof fetch,
    });

    // Primeira chamada falha a frio
    await expect(fonte.votosDoParlamentar('camara:1')).rejects.toThrow(/HTTP 503/);

    // Recuperação imediata: não ficou envenenado no cache
    falharVoto = false;
    const resultado = await fonte.votosDoParlamentar('camara:1');
    expect(resultado.total).toBe(1);
    expect(resultado.itens[0]?.voto.categoria).toBe('sim');
  });

  it('remove a entrada menos recentemente usada (LRU) quando excede maxEntradasDeVotos e valida o limite', async () => {
    expect(() => criarFonteDoSupabase(config, { maxEntradasDeVotos: 0 })).toThrow(RangeError);
    expect(() => criarFonteDoSupabase(config, { maxEntradasDeVotos: -5 })).toThrow(RangeError);
    expect(() => criarFonteDoSupabase(config, { maxEntradasDeVotos: 1.5 })).toThrow(RangeError);

    const base = coleta({
      parlamentares: [
        parlamentar('camara:1', 'Ana'),
        parlamentar('camara:2', 'Bruno'),
        parlamentar('camara:3', 'Carlos'),
      ],
      votacoes: [votacao('camara:10-1', '2026-10-01')],
      votos: [
        voto('camara:10-1', 'camara:1'),
        voto('camara:10-1', 'camara:2'),
        voto('camara:10-1', 'camara:3'),
      ],
    });
    const rede = postgrestDeMentira(base);
    const fonte = criarFonteDoSupabase(config, { fetch: rede.fetch, maxEntradasDeVotos: 2 });
    const pedidosDeVoto = () => rede.pedidos.filter((p) => p.tabela === 'voto').length;

    // Carrega A e B (cache: [A, B])
    await fonte.votosDoParlamentar('camara:1');
    await fonte.votosDoParlamentar('camara:2');
    expect(pedidosDeVoto()).toBe(2);

    // Acessa A novamente: hit promove A para mais recente (cache: [B, A])
    await fonte.votosDoParlamentar('camara:1');
    expect(pedidosDeVoto()).toBe(2);

    // Carrega C: excede 2 entradas, remove B (LRU) -> cache: [A, C]
    await fonte.votosDoParlamentar('camara:3');
    expect(pedidosDeVoto()).toBe(3);

    // A continua em cache (0 requisições)
    await fonte.votosDoParlamentar('camara:1');
    expect(pedidosDeVoto()).toBe(3);

    // B foi removido e precisa ser consultado novamente (+1 requisição)
    await fonte.votosDoParlamentar('camara:2');
    expect(pedidosDeVoto()).toBe(4);
  });
});
