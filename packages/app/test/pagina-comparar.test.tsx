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
  const ana = parlamentar('camara:1', 'Ana Exemplo', { partido: 'PEX', uf: 'SP' });
  const bruno = parlamentar('camara:2', 'Bruno Modelo', { partido: 'PFI', uf: 'RJ' });
  const carla = parlamentar('senado:3', 'Carla Senadora', { partido: 'PEX', uf: 'MG' });
  const v1 = votacao('camara:10-1', '2026-10-01');
  const v2 = votacao('camara:11-1', '2026-10-02');

  const base = criarFonteDaColeta(
    coleta({
      parlamentares: [ana, bruno, carla],
      votacoes: [v1, v2],
      votos: [
        voto(v1.id, ana.id, { categoria: 'sim', valorOriginal: 'Sim' }),
        voto(v1.id, bruno.id, { categoria: 'nao', valorOriginal: 'Não' }),
        voto(v2.id, ana.id, { categoria: 'abstencao', valorOriginal: 'Abstenção' }),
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

  it('não busca registros quando nenhum parlamentar está selecionado', async () => {
    const elemento = await PaginaDeComparar({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).not.toHaveBeenCalled();
    expect(completosSpy).not.toHaveBeenCalled();
    expect(html).toContain('Quem você quer comparar?');
    expect(html).not.toContain('Os mesmos campos');
    expect(html).not.toContain('Nas mesmas votações');
  });

  it('não busca registros quando apenas um parlamentar está selecionado', async () => {
    const elemento = await PaginaDeComparar({ searchParams: Promise.resolve({ p: 'camara:1' }) });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).not.toHaveBeenCalled();
    expect(completosSpy).not.toHaveBeenCalled();
    expect(html).toContain('Ana Exemplo');
    expect(html).toContain('Inclua pelo menos mais uma pessoa para comparar.');
    expect(html).not.toContain('Os mesmos campos');
    expect(html).not.toContain('Nas mesmas votações');
  });

  it('não busca registros com um parlamentar selecionado e uma consulta de busca q', async () => {
    const elemento = await PaginaDeComparar({ searchParams: Promise.resolve({ p: 'camara:1', q: 'Bruno' }) });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).not.toHaveBeenCalled();
    expect(completosSpy).not.toHaveBeenCalled();
    expect(html).toContain('Ana Exemplo');
    expect(html).toContain('Bruno Modelo');
    expect(html).toContain('Inclua pelo menos mais uma pessoa para comparar.');
    expect(html).not.toContain('Os mesmos campos');
  });

  it('não busca registros quando IDs duplicados ou desconhecidos resultam em apenas um parlamentar válido', async () => {
    const duplicado = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'camara:1'] }),
    });
    const htmlDuplicado = renderToStaticMarkup(duplicado);

    expect(resumidosSpy).not.toHaveBeenCalled();
    expect(completosSpy).not.toHaveBeenCalled();
    expect(htmlDuplicado).toContain('Ana Exemplo');
    expect(htmlDuplicado).toContain('Inclua pelo menos mais uma pessoa para comparar.');
    expect(htmlDuplicado).not.toContain('Os mesmos campos');

    const comDesconhecido = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'camara:999', 'invalido'] }),
    });
    const htmlDesconhecido = renderToStaticMarkup(comDesconhecido);

    expect(resumidosSpy).not.toHaveBeenCalled();
    expect(completosSpy).not.toHaveBeenCalled();
    expect(htmlDesconhecido).toContain('Ana Exemplo');
    expect(htmlDesconhecido).toContain('Inclua pelo menos mais uma pessoa para comparar.');
    expect(htmlDesconhecido).not.toContain('Os mesmos campos');
  });

  it('usa registrosResumidosDoParlamentar uma vez por parlamentar e renderiza ambas as tabelas com dois ou mais selecionados', async () => {
    const elemento = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'camara:2'] }),
    });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).toHaveBeenCalledTimes(2);
    expect(resumidosSpy).toHaveBeenNthCalledWith(1, 'camara:1');
    expect(resumidosSpy).toHaveBeenNthCalledWith(2, 'camara:2');
    expect(completosSpy).not.toHaveBeenCalled();
    expect(html).toContain('Os mesmos campos');
    expect(html).toContain('Nas mesmas votações');
    expect(html).toContain('Ana Exemplo');
    expect(html).toContain('Bruno Modelo');
    expect(html).toContain('/votacao/camara/10-1');
    expect(html).toContain('PL 9001/2026');
  });

  it('usa registrosResumidosDoParlamentar e exibe aviso de casas diferentes ao comparar deputado e senador', async () => {
    const elemento = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'senado:3'] }),
    });
    const html = renderToStaticMarkup(elemento);

    expect(resumidosSpy).toHaveBeenCalledTimes(2);
    expect(resumidosSpy).toHaveBeenNthCalledWith(1, 'camara:1');
    expect(resumidosSpy).toHaveBeenNthCalledWith(2, 'senado:3');
    expect(completosSpy).not.toHaveBeenCalled();
    expect(html).toContain('Os mesmos campos');
    expect(html).toContain('Nas mesmas votações');
    expect(html).toContain('Deputados e senadores votam em plenários diferentes');
  });
});
