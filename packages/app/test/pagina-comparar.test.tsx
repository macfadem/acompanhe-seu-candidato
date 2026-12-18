import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { criarFonteDaColeta } from '../src/fontes/coleta';
import type { FonteDeDados } from '../src/fontes/modelo';
import { coleta, parlamentar, votacao, voto } from './apoio';

let fonteAtual: FonteDeDados;

vi.mock('@/fontes/escolher', () => ({
  fonteDeDados: () => fonteAtual,
}));

const { default: PaginaDeComparar } = await import('../src/app/comparar/page');

describe('PaginaDeComparar', () => {
  const base = criarFonteDaColeta(
    coleta({
      parlamentares: [
        parlamentar('camara:1', 'Ana Exemplo'),
        parlamentar('camara:2', 'Bruno Exemplo'),
      ],
      votacoes: [
        votacao('camara:10-1', '2026-10-01'),
        votacao('camara:11-1', '2026-10-02'),
      ],
      votos: [
        voto('camara:10-1', 'camara:1', { categoria: 'sim', valorOriginal: 'Sim' }),
        voto('camara:10-1', 'camara:2', { categoria: 'nao', valorOriginal: 'Não' }),
        voto('camara:11-1', 'camara:1', { categoria: 'abstencao', valorOriginal: 'Abstenção' }),
      ],
    }),
    { tipo: 'exemplo' },
  );

  let resumidosSpy: ReturnType<typeof vi.fn<FonteDeDados['registrosResumidosDoParlamentar']>>;
  let completosSpy: ReturnType<typeof vi.fn<FonteDeDados['registrosDoParlamentar']>>;

  beforeEach(() => {
    resumidosSpy = vi.fn((id: string) => base.registrosResumidosDoParlamentar(id));
    completosSpy = vi.fn((id: string) => base.registrosDoParlamentar(id));
    fonteAtual = {
      ...base,
      registrosResumidosDoParlamentar: resumidosSpy,
      registrosDoParlamentar: completosSpy,
    };
  });

  it('usa registrosResumidosDoParlamentar e não chama registrosDoParlamentar ao comparar parlamentares', async () => {
    const elemento = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'camara:2'] }),
    });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).toHaveBeenCalledTimes(2);
    expect(resumidosSpy).toHaveBeenCalledWith('camara:1');
    expect(resumidosSpy).toHaveBeenCalledWith('camara:2');
    expect(completosSpy).not.toHaveBeenCalled();

    expect(html).toContain('Ana Exemplo');
    expect(html).toContain('Bruno Exemplo');
    expect(html).toContain('Nas mesmas votações');
    expect(html).toContain('PL 9001/2026');
  });
});
