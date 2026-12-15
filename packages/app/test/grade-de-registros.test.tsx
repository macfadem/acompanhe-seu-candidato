import Link from 'next/link';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GradeDeRegistros } from '../src/componentes/GradeDeRegistros';
import { votacao, voto } from './apoio';

type LinkProps = ComponentProps<typeof Link>;

function coletarLinks(no: ReactNode, acumulador: ReactElement<LinkProps>[] = []): ReactElement<LinkProps>[] {
  if (Array.isArray(no)) {
    for (const item of no) coletarLinks(item, acumulador);
    return acumulador;
  }
  if (!isValidElement<{ children?: ReactNode }>(no)) return acumulador;
  if (no.type === Link) acumulador.push(no as ReactElement<LinkProps>);
  if (no.props.children !== undefined) coletarLinks(no.props.children, acumulador);
  return acumulador;
}

describe('GradeDeRegistros', () => {
  const registros = [
    {
      votacao: votacao('camara:10-1', '2026-09-15'),
      voto: voto('camara:10-1', 'camara:1', { categoria: 'sim' }),
    },
    {
      votacao: votacao('camara:10-2', '2026-09-20'),
      voto: voto('camara:10-2', 'camara:1', { categoria: 'nao_compareceu' }),
    },
    {
      votacao: votacao('camara:11-1', '2026-10-05'),
      voto: voto('camara:11-1', 'camara:1', { categoria: 'presente_sem_voto' }),
    },
    {
      votacao: votacao('camara:11-2', '2026-10-10'),
      voto: null,
    },
  ];

  it('desabilita prefetch em todos os links de votação da grade', () => {
    const arvore = GradeDeRegistros({ registros });
    const links = coletarLinks(arvore);

    expect(links).toHaveLength(registros.length);
    for (const link of links) {
      expect(link.props.prefetch).toBe(false);
    }
    expect(links.map((link) => link.props.href)).toEqual(
      registros.map(({ votacao: v }) => `/votacao/${v.casa}/${v.idCasa}`),
    );
  });

  it('preserva href, class, aria-label, title e legenda no HTML renderizado', () => {
    const html = renderToStaticMarkup(<GradeDeRegistros registros={registros} />);

    expect(html).toContain('href="/votacao/camara/10-1"');
    expect(html).toContain('class="quadrado quadrado-voto"');
    expect(html).toContain('aria-label="15/09/2026, PL 9001/2026: Sim"');
    expect(html).toContain('title="15/09/2026: Sim"');

    expect(html).toContain('href="/votacao/camara/10-2"');
    expect(html).toContain('class="quadrado quadrado-ausencia"');

    expect(html).toContain('href="/votacao/camara/11-1"');
    expect(html).toContain('class="quadrado quadrado-outro"');

    expect(html).toContain('href="/votacao/camara/11-2"');
    expect(html).toContain('class="quadrado quadrado-sem_registro"');
    expect(html).toContain('aria-label="10/10/2026, PL 9001/2026: Sem registro na fonte"');
    expect(html).toContain('title="10/10/2026: Sem registro na fonte"');

    expect(html).toContain('class="grade-legenda"');
  });

  it('sem registros, não renderiza nada', () => {
    expect(renderToStaticMarkup(<GradeDeRegistros registros={[]} />)).toBe('');
  });
});
