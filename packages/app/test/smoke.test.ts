import { describe, expect, it } from 'vitest';
import { conferirCabecalhos, conferirStderr } from '../scripts/smoke.mjs';

const CSP_VALIDA = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
].join('; ');

function cabecalhosValidos(sobrescrever: Record<string, string | null> = {}): Headers {
  const headers = new Headers({
    'content-security-policy': CSP_VALIDA,
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  });
  for (const [chave, valor] of Object.entries(sobrescrever)) {
    if (valor === null) headers.delete(chave);
    else headers.set(chave, valor);
  }
  return headers;
}

describe('smoke.mjs: cabeçalhos de segurança e stderr', () => {
  it('aceita resposta com todos os cabeçalhos de segurança de produção e sem x-powered-by', () => {
    expect(() => conferirCabecalhos('/', cabecalhosValidos())).not.toThrow();
  });

  it('falha quando x-powered-by está presente', () => {
    expect(() => conferirCabecalhos('/', cabecalhosValidos({ 'x-powered-by': 'Next.js' }))).toThrow(/x-powered-by/);
  });

  it('falha quando Content-Security-Policy está ausente ou contém unsafe-eval', () => {
    expect(() => conferirCabecalhos('/', cabecalhosValidos({ 'content-security-policy': null }))).toThrow(
      /content-security-policy ausente/,
    );
    expect(() =>
      conferirCabecalhos('/', cabecalhosValidos({ 'content-security-policy': `${CSP_VALIDA} 'unsafe-eval'` })),
    ).toThrow(/unsafe-eval/);
  });

  it('falha quando qualquer cabeçalho de segurança obrigatório está ausente ou diferente', () => {
    for (const chave of ['x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy']) {
      expect(() => conferirCabecalhos('/busca', cabecalhosValidos({ [chave]: null }))).toThrow(new RegExp(chave));
    }
  });

  it('aceita stderr vazio e falha quando next start escreve saída inesperada em stderr', () => {
    expect(() => conferirStderr([])).not.toThrow();
    expect(() => conferirStderr(['   \n'])).not.toThrow();
    expect(() => conferirStderr(['Error: falha inesperada\n'])).toThrow(/saída inesperada em stderr/);
  });
});
