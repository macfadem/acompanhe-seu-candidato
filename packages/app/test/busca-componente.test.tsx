import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ERRO_MINIMO_DA_BUSCA } from '../src/apresentacao/busca';
import { Busca } from '../src/componentes/Busca';

describe('Busca', () => {
  it('estado inicial: gera ID único, mostra a dica persistente ligada por aria-describedby e não marca erro', () => {
    const html = renderToStaticMarkup(<Busca acao="/busca" rotulo="Buscar parlamentar" />);

    expect(html).toMatch(/novalidate=""/i);
    expect(html).not.toContain('id="campo-busca"');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('Digite pelo menos 2 caracteres.');

    const idInput = html.match(/<input[^>]*\sid="([^"]+)"/)?.[1];
    const htmlFor = html.match(/<label[^>]*for="([^"]+)"/)?.[1];
    const idDica = html.match(/<p id="([^"]+)" class="busca-dica"/)?.[1];
    const descritoPor = html.match(/aria-describedby="([^"]+)"/)?.[1];

    expect(idInput).toBeTruthy();
    expect(htmlFor).toBe(idInput);
    expect(idDica).toBe(`${idInput}-dica`);
    expect(descritoPor).toBe(idDica);
  });

  it('estado de erro: marca aria-invalid, exibe alerta e referencia erro e dica em aria-describedby', () => {
    const html = renderToStaticMarkup(
      <Busca
        acao="/comparar"
        valor="a"
        rotulo="Quem você quer comparar?"
        erro={ERRO_MINIMO_DA_BUSCA}
        manter={[{ nome: 'p', valor: 'camara:1' }]}
      />,
    );

    expect(html).toContain('value="a"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain(`<strong>Erro:</strong> ${ERRO_MINIMO_DA_BUSCA}`);
    expect(html).toContain('type="hidden" name="p" value="camara:1"');

    const idInput = html.match(/<input[^>]*\sid="([^"]+)"[^>]*type="search"/)?.[1]
      ?? html.match(/<input[^>]*type="search"[^>]*\sid="([^"]+)"/)?.[1];
    const idDica = html.match(/<p id="([^"]+)" class="busca-dica"/)?.[1];
    const idErro = html.match(/<p id="([^"]+)" class="busca-erro" role="alert"/)?.[1];
    const descritoPor = html.match(/aria-describedby="([^"]+)"/)?.[1];

    expect(idInput).toBeTruthy();
    expect(idDica).toBe(`${idInput}-dica`);
    expect(idErro).toBe(`${idInput}-erro`);
    expect(descritoPor).toBe(`${idErro} ${idDica}`);
  });

  it('consulta válida: preserva o termo sem erro nem aria-invalid', () => {
    const html = renderToStaticMarkup(<Busca acao="/busca" valor="SP" rotulo="Nome, partido ou estado" />);

    expect(html).toContain('value="SP"');
    expect(html).toContain('Digite pelo menos 2 caracteres.');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('role="alert"');
  });

  it('duas instâncias na mesma árvore recebem IDs distintos', () => {
    const html = renderToStaticMarkup(
      <>
        <Busca acao="/busca" rotulo="Busca A" />
        <Busca acao="/comparar" rotulo="Busca B" />
      </>,
    );

    const ids = [...html.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
