import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listarVotacoesPlenarioCamara, ORIGEM_CAMARA } from '../src/camara.js';
import { criarCliente } from '../src/http.js';
import { ErroFormato } from '../src/validar.js';
import { listaCamara } from '../src/vinculo/listas.js';

function iniciarServidor(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, port: addr.port });
    });
  });
}

function fecharServidor(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('proteção contra SSRF com servidor mock e canário local', () => {
  const canaryHits: string[] = [];
  let canaryServer: http.Server;
  let canaryPort: number;
  let mockCamaraServer: http.Server;
  let mockCamaraPort: number;

  beforeAll(async () => {
    const canary = await iniciarServidor((req, res) => {
      canaryHits.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"canary":true}');
    });
    canaryServer = canary.server;
    canaryPort = canary.port;

    const mockCamara = await iniciarServidor((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/api/v2/votacoes' || url.pathname === '/api/v2/deputados') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            dados: [],
            links: [{ rel: 'next', href: `http://127.0.0.1:${canaryPort}/ssrf-canary` }],
          }),
        );
        return;
      }
      if (url.pathname === '/api/v2/redirect-canary') {
        res.writeHead(302, { Location: `http://127.0.0.1:${canaryPort}/ssrf-canary` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    mockCamaraServer = mockCamara.server;
    mockCamaraPort = mockCamara.port;
  });

  afterAll(async () => {
    await Promise.all([fecharServidor(mockCamaraServer), fecharServidor(canaryServer)]);
  });

  it('rejeita link next de loopback e redirecionamento 302 para canário com zero requisições ao canário', async () => {
    canaryHits.length = 0;

    // Redireciona apenas chamadas já validadas para ORIGEM_CAMARA ao servidor mock local.
    const cliente = criarCliente({
      origensPermitidas: [ORIGEM_CAMARA],
      esperar: async () => {},
      fetchFn: async (url, init) => {
        const parsed = new URL(url);
        const destino =
          parsed.origin === ORIGEM_CAMARA
            ? `http://127.0.0.1:${mockCamaraPort}${parsed.pathname}${parsed.search}`
            : url;
        return fetch(destino, init);
      },
    });

    await expect(listarVotacoesPlenarioCamara(cliente, '2026-06-01', '2026-06-01')).rejects.toThrow(ErroFormato);
    await expect(
      listaCamara(cliente, { legislaturas: [57], atual: 57, minimoNaAtual: 1 }),
    ).rejects.toThrow(ErroFormato);
    await expect(cliente.getJson(`${ORIGEM_CAMARA}/api/v2/redirect-canary`)).rejects.toThrow();

    expect(canaryHits).toHaveLength(0);
  });
});
