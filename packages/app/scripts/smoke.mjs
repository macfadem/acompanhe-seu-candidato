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
    caminho: '/cargos',
    marcadores: ['<h1>Entenda os cargos</h1>'],
  },
  {
    caminho: '/comparar',
    marcadores: ['<h1>Comparar lado a lado</h1>'],
  },
  {
    caminho: '/congresso',
    marcadores: ['<h1>O que o Congresso votou</h1>'],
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
    caminho: '/votacao/camara/9900001-1',
    marcadores: ['O que foi votado', 'Como cada partido votou'],
  },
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

async function esperarServidor(baseUrl, filho, saida) {
  const limite = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < limite) {
    if (filho.exitCode !== null || filho.signalCode !== null) {
      throw new Error(`next start encerrou antes de ficar pronto (código ${filho.exitCode}, sinal ${filho.signalCode}):\n${saida.join('')}`);
    }
    try {
      const resposta = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(2_000) });
      if (resposta.status < 500) return;
    } catch {
      // Ainda iniciando.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`next start não respondeu em ${READY_TIMEOUT_MS}ms:\n${saida.join('')}`);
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
  for (const marcador of marcadores) {
    if (!html.includes(marcador)) {
      throw new Error(`${caminho}: marcador ausente no HTML: ${marcador}`);
    }
  }
  console.log(`OK ${resposta.status} ${caminho}`);
}

async function principal() {
  const require = createRequire(import.meta.url);
  const nextBin = require.resolve('next/dist/bin/next');
  const porta = await portaLivre();
  const baseUrl = `http://${HOST}:${porta}`;
  const saida = [];

  const filho = spawn(process.execPath, [nextBin, 'start', '-H', HOST, '-p', String(porta)], {
    cwd: APP_DIR,
    env: ambienteDeExemplo(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  filho.stdout.on('data', (chunk) => saida.push(String(chunk)));
  filho.stderr.on('data', (chunk) => saida.push(String(chunk)));

  const interromper = () => {
    void encerrar(filho).finally(() => process.exit(1));
  };
  process.once('SIGINT', interromper);
  process.once('SIGTERM', interromper);

  try {
    await esperarServidor(baseUrl, filho, saida);

    for (const { caminho, marcadores } of ROTAS_OK) {
      await conferirRota(baseUrl, caminho, 200, [...MARCADORES_COMUNS, ...marcadores]);
    }
    for (const caminho of ROTAS_404) {
      await conferirRota(baseUrl, caminho, 404, MARCADORES_404);
    }
  } finally {
    process.off('SIGINT', interromper);
    process.off('SIGTERM', interromper);
    await encerrar(filho);
  }
}

await principal();
