import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Abas } from '../src/componentes/Abas';

const usePathnameMock = vi.fn<() => string>();

vi.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
}));

afterEach(() => {
  cleanup();
  usePathnameMock.mockReset();
});

const CASOS: readonly [caminho: string, abaAtiva: string][] = [
  ['/', 'Início'],
  ['/uf/SP', 'Início'],
  ['/busca', 'Início'],
  ['/parlamentar/camara/990001', 'Início'],
  ['/congresso', 'Congresso'],
  ['/votacao/camara/9900001-1', 'Congresso'],
  ['/comparar', 'Comparar'],
  ['/cargos', 'Cargos'],
  ['/sobre', 'Sobre'],
];

describe('Abas', () => {
  it('renderiza a navegação principal com as cinco abas e seus destinos', () => {
    usePathnameMock.mockReturnValue('/');
    render(<Abas />);

    const nav = screen.getByRole('navigation', { name: 'Seções do site' });
    expect(nav).toBeTruthy();

    const links = screen.getAllByRole('link');
    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([
      ['Início', '/'],
      ['Congresso', '/congresso'],
      ['Comparar', '/comparar'],
      ['Cargos', '/cargos'],
      ['Sobre', '/sobre'],
    ]);
  });

  it.each(CASOS)('marca %s com aria-current="page" somente na aba %s', (caminho, abaAtiva) => {
    usePathnameMock.mockReturnValue(caminho);
    render(<Abas />);

    const links = screen.getAllByRole('link');
    const ativos = links.filter((link) => link.getAttribute('aria-current') === 'page');
    expect(ativos).toHaveLength(1);
    expect(ativos[0]?.textContent?.trim()).toBe(abaAtiva);
  });
});
