import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import NaoEncontrado, { metadata } from '../src/app/not-found';

describe('NaoEncontrado (not-found)', () => {
  it('exporta título descritivo em metadata que coincide com o h1 renderizado', () => {
    expect(metadata.title).toBe('Página não encontrada');

    const html = renderToStaticMarkup(<NaoEncontrado />);
    expect(html).toContain(`<h1>${metadata.title}</h1>`);
  });
});
