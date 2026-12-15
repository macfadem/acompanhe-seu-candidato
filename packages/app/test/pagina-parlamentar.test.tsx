import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { criarFonteDaColeta } from '../src/fontes/coleta';
import type { FonteDeDados } from '../src/fontes/modelo';
import { coleta, parlamentar, votacao, voto } from './apoio';

let fonteAtual: FonteDeDados;

vi.mock('@/fontes/escolher', () => ({
  fonteDeDados: () => fonteAtual,
}));

const { default: PaginaDoParlamentar } = await import('../src/app/parlamentar/[casa]/[idCasa]/page');

describe('PaginaDoParlamentar', () => {
  const base = criarFonteDaColeta(
    coleta({
      parlamentares: [
        parlamentar('camara:1', 'Ana Exemplo'),
        parlamentar('camara:2', 'Bruno Sem Voto'),
      ],
      votacoes: [
        votacao('camara:10-1', '2026-10-01'),
        votacao('camara:11-1', '2026-10-02'),
        votacao('camara:12-1', '2026-10-03'),
      ],
      votos: [
        voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' }),
        voto('camara:12-1', 'camara:1', { categoria: 'nao', valorOriginal: 'Não' }),
      ],
    }),
    { tipo: 'exemplo' },
  );

  let registrosSpy: ReturnType<typeof vi.fn<FonteDeDados['registrosDoParlamentar']>>;
  let votosSpy: ReturnType<typeof vi.fn<FonteDeDados['votosDoParlamentar']>>;

  beforeEach(() => {
    registrosSpy = vi.fn((id: string) => base.registrosDoParlamentar(id));
    votosSpy = vi.fn((id: string, opcoes?: { limite?: number }) => base.votosDoParlamentar(id, opcoes));
    fonteAtual = {
      ...base,
      registrosDoParlamentar: registrosSpy,
      votosDoParlamentar: votosSpy,
    };
  });

  it('chama registrosDoParlamentar uma vez e não chama votosDoParlamentar', async () => {
    const elemento = await PaginaDoParlamentar({ params: Promise.resolve({ casa: 'camara', idCasa: '1' }) });
    const html = renderToStaticMarkup(elemento);

    expect(registrosSpy).toHaveBeenCalledTimes(1);
    expect(registrosSpy).toHaveBeenCalledWith('camara:1');
    expect(votosSpy).not.toHaveBeenCalled();

    expect(html).toContain('Ana Exemplo');
    expect(html).toContain('2 votações no período coletado.');
    // Mais recente (camara:12-1) antes da mais antiga (camara:10-1)
    expect(html.indexOf('votacao-camara-12-1')).toBeGreaterThan(-1);
    expect(html.indexOf('votacao-camara-10-1')).toBeGreaterThan(-1);
    expect(html.indexOf('votacao-camara-12-1')).toBeLessThan(html.indexOf('votacao-camara-10-1'));
  });

  it('mostra o estado vazio quando o parlamentar não tem votos nominais', async () => {
    const elemento = await PaginaDoParlamentar({ params: Promise.resolve({ casa: 'camara', idCasa: '2' }) });
    const html = renderToStaticMarkup(elemento);

    expect(registrosSpy).toHaveBeenCalledTimes(1);
    expect(registrosSpy).toHaveBeenCalledWith('camara:2');
    expect(votosSpy).not.toHaveBeenCalled();

    expect(html).toContain('Bruno Sem Voto');
    expect(html).toContain('Nenhum voto nominal de plenário no período coletado');
  });
});
