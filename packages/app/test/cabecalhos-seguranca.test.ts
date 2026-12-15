import { describe, expect, it } from 'vitest';
import config from '../next.config';

describe('cabeçalhos HTTP de segurança (next.config.ts)', () => {
  it('mantém poweredByHeader desativado e transpilePackages do pipeline', () => {
    expect(config.poweredByHeader).toBe(false);
    expect(config.transpilePackages).toContain('@acompanhe/pipeline');
  });

  it('aplica cabeçalhos de segurança em todas as rotas (/:path*)', async () => {
    expect(config.headers).toBeTypeOf('function');
    const regras = await config.headers!();
    const regraGlobal = regras.find((r) => r.source === '/:path*');
    expect(regraGlobal).toBeDefined();

    const cabecalhos = new Map(
      (regraGlobal?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]),
    );

    expect(cabecalhos.get('x-frame-options')).toBe('DENY');
    expect(cabecalhos.get('x-content-type-options')).toBe('nosniff');
    expect(cabecalhos.get('referrer-policy')).toBe('no-referrer');
    expect(cabecalhos.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(cabecalhos.has('strict-transport-security')).toBe(false);

    const csp = cabecalhos.get('content-security-policy') ?? '';
    const diretivas = csp.split(';').map((d) => d.trim());
    expect(diretivas).toContain("default-src 'self'");
    expect(diretivas).toContain("base-uri 'self'");
    expect(diretivas).toContain("form-action 'self'");
    expect(diretivas).toContain("object-src 'none'");
    expect(diretivas).toContain("frame-ancestors 'none'");
    expect(diretivas).toContain("img-src 'self' data:");
    expect(diretivas).toContain("font-src 'self'");
    expect(diretivas).toContain("style-src 'self' 'unsafe-inline'");
    expect(diretivas).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toMatch(/https?:\/\//);
  });
});
