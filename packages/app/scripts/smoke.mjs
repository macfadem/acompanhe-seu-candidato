import { spawn } from 'node:child_process';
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
  return env;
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

export async function principal() {
  const require = createRequire(import.meta.url);
  const nextBin = require.resolve('next/dist/bin/next');
  const porta = await portaLivre();
  const baseUrl = `http://${HOST}:${porta}`;
  const stdout = [];
  const stderr = [];

  const filho = spawn(process.execPath, [nextBin, 'start', '-H', HOST, '-p', String(porta)], {
    cwd: APP_DIR,
    env: ambienteDeExemplo(),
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

    for (const { caminho, marcadores } of ROTAS_OK) {
      await conferirRota(baseUrl, caminho, 200, [...MARCADORES_COMUNS, ...marcadores]);
    }
    for (const caminho of ROTAS_404) {
      await conferirRota(baseUrl, caminho, 404, MARCADORES_404);
    }
    conferirStderr(stderr);
  } finally {
    process.off('SIGINT', interromper);
    process.off('SIGTERM', interromper);
    await encerrar(filho);
  }
  conferirStderr(stderr);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await principal();
}
