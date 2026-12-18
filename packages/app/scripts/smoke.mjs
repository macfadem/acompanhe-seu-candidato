import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = '127.0.0.1';
const READY_TIMEOUT_MS = 20_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

const MARCADORES_COMUNS = ['<main id="conteudo"', '<nav class="abas"'];

const ROTAS_OK = [
  {
    caminho: '/',
    marcadores: ['Veja como vota quem representa você em Brasília', 'Dados de exemplo.'],
  },
  {
    caminho: '/busca',
    marcadores: ['<h1>Buscar parlamentar</h1>'],
  },
  {
    caminho: '/busca?q=Ana',
    marcadores: ['<h1>Buscar parlamentar</h1>', 'resultados para “Ana”'],
  },
  {
    caminho: '/cargos',
    marcadores: ['<h1>Entenda os cargos</h1>'],
  },
  {
    caminho: '/comparar',
    marcadores: ['<h1>Comparar lado a lado</h1>'],
  },
  {
    caminho: '/comparar?p=camara:990001&p=camara:990002',
    marcadores: ['<h1>Comparar lado a lado</h1>', 'Os mesmos campos', 'Nas mesmas votações'],
  },
  {
    caminho: '/comparar?p=camara:990001,camara:990002',
    marcadores: ['<h1>Comparar lado a lado</h1>'],
  },
  {
    caminho: '/congresso',
    marcadores: ['<h1>O que o Congresso votou</h1>'],
  },
  {
    caminho: '/congresso?casa=senado',
    marcadores: ['<h1>O que o Congresso votou</h1>', 'com estes filtros'],
  },
  {
    caminho: '/sobre',
    marcadores: ['<h1>Sobre o site</h1>'],
  },
  {
    caminho: '/uf/SP',
    marcadores: ['<h1>Quem representa São Paulo</h1>'],
  },
  {
    caminho: '/parlamentar/camara/990001',
    marcadores: ['O período em números', 'Votações nominais de plenário'],
  },
  {
    caminho: '/parlamentar/senado/9901',
    marcadores: ['O período em números', 'Votações nominais de plenário'],
  },
  {
    caminho: '/votacao/camara/9900001-1',
    marcadores: ['O que foi votado', 'Como cada partido votou'],
  },
  {
    caminho: '/votacao/senado/7990009',
    marcadores: ['O que foi votado', 'Como cada partido votou'],
  },
];

const CABECALHOS_SEGURANCA = {
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const DIRETIVAS_CSP_OBRIGATORIAS = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
];

const ROTAS_404 = [
  '/uf/ZZ',
  '/parlamentar/camara/999999999',
  '/parlamentar/invalida/1',
  '/votacao/camara/999999999-1',
  '/votacao/invalida/1',
];

const MARCADORES_404 = [
  'Página não encontrada',
  'O endereço pode estar errado, ou este parlamentar ainda não aparece nas votações coletadas.',
  'Ver todos os parlamentares',
];

function portaLivre() {
  return new Promise((resolver, rejeitar) => {
    const servidor = createServer();
    servidor.unref();
    servidor.on('error', rejeitar);
    servidor.listen(0, HOST, () => {
      const endereco = servidor.address();
      if (!endereco || typeof endereco === 'string') {
        servidor.close(() => rejeitar(new Error('Não foi possível obter uma porta livre.')));
        return;
      }
      const { port } = endereco;
      servidor.close((erro) => (erro ? rejeitar(erro) : resolver(port)));
    });
  });
}

function ambienteDeExemplo() {
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
  delete env.DADOS_ARQUIVO;
  delete env.SUPABASE_URL;
  delete env.SUPABASE_PUBLISHABLE_KEY;
  delete env.SUPABASE_CACHE_TTL_MS;
  return env;
}

const CHAVE_PUBLICAVEL_SMOKE = 'sb_publishable_smoke_test';

const DADOS_MOCK_SUPABASE = {
  parlamentar: [
    {
      id: 'camara:101',
      casa: 'camara',
      id_casa: '101',
      nome: 'Maria Smoke',
      partido: 'PSM',
      uf: 'SP',
      referencia_data: '2026-10-28',
    },
  ],
  votacao: [
    {
      id: 'camara:1001-1',
      casa: 'camara',
      id_casa: '1001-1',
      data: '2026-10-28',
      data_hora: '2026-10-28T15:00:00',
      orgao: 'PLEN',
      descricao: 'Aprovado o PL 1001 de teste do smoke.',
      resultado: 'aprovada',
      secreta: false,
      nominal: true,
      proposicao_sigla: 'PL',
      proposicao_numero: '1001',
      proposicao_ano: 2026,
      proposicao_ementa: 'Projeto de lei de teste para smoke Supabase.',
      proposicao_id_casa: '1001',
      proposicao_url: 'https://dadosabertos.camara.leg.br/proposicoes/1001',
      placar_sim: 1,
      placar_nao: 0,
      placar_abstencao: 0,
      url_fonte: 'https://dadosabertos.camara.leg.br/votacoes/1001-1',
      url_api: 'https://dadosabertos.camara.leg.br/api/v2/votacoes/1001-1',
    },
  ],
  voto: [
    {
      votacao_id: 'camara:1001-1',
      parlamentar_id: 'camara:101',
      categoria: 'sim',
      valor_original: 'Sim',
      motivo: null,
      partido: 'PSM',
      uf: 'SP',
    },
  ],
};

const ROTAS_SUPABASE_OK = [
  {
    caminho: '/congresso',
    marcadores: ['<h1>O que o Congresso votou</h1>', 'PL 1001'],
  },
  {
    caminho: '/uf/SP',
    marcadores: ['<h1>Quem representa São Paulo</h1>', 'Maria Smoke'],
  },
  {
    caminho: '/parlamentar/camara/101',
    marcadores: ['Maria Smoke', 'O período em números', 'Votações nominais de plenário'],
  },
  {
    caminho: '/votacao/camara/1001-1',
    marcadores: ['O que foi votado', 'Como cada partido votou', 'Maria Smoke'],
  },
];

function iniciarMockSupabase() {
  const contagem = { parlamentar: 0, votacao: 0, voto: 0 };
  const servidor = createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${HOST}`);
    if (!url.pathname.startsWith('/rest/v1/')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not found' }));
      return;
    }
    if (req.headers.apikey !== CHAVE_PUBLICAVEL_SMOKE) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }
    const tabela = url.pathname.slice('/rest/v1/'.length);
    if (!(tabela in DADOS_MOCK_SUPABASE)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: `Unknown table ${tabela}` }));
      return;
    }
    contagem[tabela] += 1;
    let linhas = [...DADOS_MOCK_SUPABASE[tabela]];
    for (const [coluna, valor] of url.searchParams) {
      if (valor.startsWith('eq.')) linhas = linhas.filter((l) => String(l[coluna]) === valor.slice(3));
      else if (valor.startsWith('gt.')) linhas = linhas.filter((l) => String(l[coluna]) > valor.slice(3));
    }
    const ordem = (url.searchParams.get('order') ?? 'id').split(',').map((item) => {
      const [coluna = 'id', direcao] = item.split('.');
      return { coluna, sinal: direcao === 'desc' ? -1 : 1 };
    });
    linhas.sort((a, b) => {
      for (const { coluna, sinal } of ordem) {
        const va = String(a[coluna]);
        const vb = String(b[coluna]);
        if (va !== vb) return (va < vb ? -1 : 1) * sinal;
      }
      return 0;
    });
    const limite = Number(url.searchParams.get('limit') ?? linhas.length);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(linhas.slice(0, limite)));
  });

  return new Promise((resolver, rejeitar) => {
    servidor.on('error', rejeitar);
    servidor.listen(0, HOST, () => {
      const endereco = servidor.address();
      if (!endereco || typeof endereco === 'string') {
        servidor.close(() => rejeitar(new Error('Não foi possível iniciar mock PostgREST.')));
        return;
      }
      resolver({
        url: `http://${HOST}:${endereco.port}`,
        contagem,
        fechar: () =>
          new Promise((ok) => {
            servidor.close(() => ok());
            servidor.closeAllConnections?.();
          }),
      });
    });
  });
}

async function esperarCondicao(condicao, timeoutMs, mensagemErro) {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (condicao()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(mensagemErro);
}

async function encerrar(filho) {
  if (filho.exitCode !== null || filho.signalCode !== null) return;
  const terminou = new Promise((resolver) => {
    filho.once('exit', resolver);
  });
  filho.kill('SIGTERM');
  const temporizador = setTimeout(() => {
    if (filho.exitCode === null && filho.signalCode === null) filho.kill('SIGKILL');
  }, SHUTDOWN_TIMEOUT_MS);
  temporizador.unref();
  await terminou;
  clearTimeout(temporizador);
}

async function esperarServidor(baseUrl, filho, stdout, stderr) {
  const limite = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < limite) {
    if (filho.exitCode !== null || filho.signalCode !== null) {
      throw new Error(
        `next start encerrou antes de ficar pronto (código ${filho.exitCode}, sinal ${filho.signalCode}):\nstdout:\n${stdout.join('')}\nstderr:\n${stderr.join('')}`,
      );
    }
    try {
      const resposta = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(2_000) });
      if (resposta.status < 500) return;
    } catch {
      // Ainda iniciando.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `next start não respondeu em ${READY_TIMEOUT_MS}ms:\nstdout:\n${stdout.join('')}\nstderr:\n${stderr.join('')}`,
  );
}

export function conferirCabecalhos(caminho, headers) {
  const poweredBy = headers.get('x-powered-by');
  if (poweredBy !== null) {
    throw new Error(`${caminho}: cabeçalho x-powered-by não deve estar presente (recebido "${poweredBy}")`);
  }

  const csp = headers.get('content-security-policy');
  if (!csp) {
    throw new Error(`${caminho}: cabeçalho content-security-policy ausente`);
  }
  if (csp.includes('unsafe-eval')) {
    throw new Error(`${caminho}: content-security-policy não deve conter unsafe-eval (recebido "${csp}")`);
  }
  const diretivas = new Set(
    csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean),
  );
  for (const diretiva of DIRETIVAS_CSP_OBRIGATORIAS) {
    if (!diretivas.has(diretiva)) {
      throw new Error(`${caminho}: diretiva CSP ausente: ${diretiva}`);
    }
  }

  for (const [chave, esperado] of Object.entries(CABECALHOS_SEGURANCA)) {
    const recebido = headers.get(chave);
    if (recebido !== esperado) {
      throw new Error(`${caminho}: cabeçalho ${chave} esperado "${esperado}", recebido "${recebido ?? 'ausente'}"`);
    }
  }
}

export function conferirStderr(linhasStderr) {
  const texto = linhasStderr.join('').trim();
  if (texto.length > 0) {
    throw new Error(`next start escreveu saída inesperada em stderr:\n${texto}`);
  }
}

async function conferirRota(baseUrl, caminho, statusEsperado, marcadores) {
  const resposta = await fetch(`${baseUrl}${caminho}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  const html = (await resposta.text()).replaceAll('<!-- -->', '');

  if (resposta.status !== statusEsperado) {
    throw new Error(`${caminho}: esperado HTTP ${statusEsperado}, recebido HTTP ${resposta.status}`);
  }
  conferirCabecalhos(caminho, resposta.headers);
  for (const marcador of marcadores) {
    if (!html.includes(marcador)) {
      throw new Error(`${caminho}: marcador ausente no HTML: ${marcador}`);
    }
  }
  console.log(`OK ${resposta.status} ${caminho}`);
}

async function executarComNextStart(nextBin, env, executar) {
  const porta = await portaLivre();
  const baseUrl = `http://${HOST}:${porta}`;
  const stdout = [];
  const stderr = [];

  const filho = spawn(process.execPath, [nextBin, 'start', '-H', HOST, '-p', String(porta)], {
    cwd: APP_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  filho.stdout.on('data', (chunk) => stdout.push(String(chunk)));
  filho.stderr.on('data', (chunk) => stderr.push(String(chunk)));

  const interromper = () => {
    void encerrar(filho).finally(() => process.exit(1));
  };
  process.once('SIGINT', interromper);
  process.once('SIGTERM', interromper);

  try {
    await esperarServidor(baseUrl, filho, stdout, stderr);
    await executar(baseUrl);
    conferirStderr(stderr);
  } finally {
    process.off('SIGINT', interromper);
    process.off('SIGTERM', interromper);
    await encerrar(filho);
  }
  conferirStderr(stderr);
}

export async function principal() {
  const require = createRequire(import.meta.url);
  const nextBin = require.resolve('next/dist/bin/next');

  await executarComNextStart(nextBin, ambienteDeExemplo(), async (baseUrl) => {
    for (const { caminho, marcadores } of ROTAS_OK) {
      await conferirRota(baseUrl, caminho, 200, [...MARCADORES_COMUNS, ...marcadores]);
    }
    for (const caminho of ROTAS_404) {
      await conferirRota(baseUrl, caminho, 404, MARCADORES_404);
    }
  });

  const mockSupabase = await iniciarMockSupabase();
  try {
    const envSupabase = {
      ...ambienteDeExemplo(),
      SUPABASE_URL: mockSupabase.url,
      SUPABASE_PUBLISHABLE_KEY: CHAVE_PUBLICAVEL_SMOKE,
      SUPABASE_CACHE_TTL_MS: '50',
    };
    await executarComNextStart(nextBin, envSupabase, async (baseUrl) => {
      for (const { caminho, marcadores } of ROTAS_SUPABASE_OK) {
        await conferirRota(baseUrl, caminho, 200, [...MARCADORES_COMUNS, ...marcadores]);
      }
      if (mockSupabase.contagem.parlamentar < 1 || mockSupabase.contagem.votacao < 1 || mockSupabase.contagem.voto < 1) {
        throw new Error(
          `Mock Supabase não recebeu todas as leituras esperadas: ${JSON.stringify(mockSupabase.contagem)}`,
        );
      }

      const antesParlamentar = mockSupabase.contagem.parlamentar;
      const antesVotacao = mockSupabase.contagem.votacao;
      await new Promise((r) => setTimeout(r, 80));
      await conferirRota(baseUrl, '/congresso', 200, [
        ...MARCADORES_COMUNS,
        '<h1>O que o Congresso votou</h1>',
        'PL 1001',
      ]);
      await conferirRota(baseUrl, '/uf/SP', 200, [
        ...MARCADORES_COMUNS,
        '<h1>Quem representa São Paulo</h1>',
        'Maria Smoke',
      ]);
      await esperarCondicao(
        () => mockSupabase.contagem.parlamentar > antesParlamentar && mockSupabase.contagem.votacao > antesVotacao,
        5_000,
        `Mock Supabase não recebeu atualização em segundo plano via after(): ${JSON.stringify(mockSupabase.contagem)}`,
      );
      console.log('OK Supabase mock + atualização em segundo plano via after()');
    });
  } finally {
    await mockSupabase.fechar();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await principal();
}
