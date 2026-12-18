import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PaginaDeBusca from '../src/app/busca/page';
import PaginaDeComparar from '../src/app/comparar/page';
import PaginaDoCongresso from '../src/app/congresso/page';
import { ContagemStatus } from '../src/componentes/ContagemStatus';
import { AvisoDeExemplo } from '../src/componentes/OrigemDosDados';
import { TabelaRolavel } from '../src/componentes/TabelaRolavel';
import { VotosPorPartido } from '../src/componentes/VotosPorPartido';
import { fonteDeDados } from '../src/fontes/escolher';
import { parlamentar, voto } from './apoio';

describe('AvisoDeExemplo', () => {
  it('renderiza marco aside nomeado quando a origem é de exemplo', () => {
    const html = renderToStaticMarkup(<AvisoDeExemplo origem={{ tipo: 'exemplo' }} />);
    expect(html).toContain('<aside class="aviso-exemplo" aria-label="Aviso sobre dados de exemplo">');
    expect(html).not.toContain('role="note"');
    expect(html).toContain('Dados de exemplo.');
  });

  it('não renderiza nada quando os dados não são de exemplo', () => {
    expect(
      renderToStaticMarkup(
        <AvisoDeExemplo origem={{ tipo: 'arquivo', caminho: 'dados.json', geradoEm: null, intervalo: null }} />,
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(<AvisoDeExemplo origem={{ tipo: 'supabase', url: 'https://exemplo.supabase.co' }} />),
    ).toBe('');
  });
});

describe('TabelaRolavel', () => {
  it('usa role="group", tabIndex=0 e aria-labelledby quando tituloId é informado', () => {
    const html = renderToStaticMarkup(
      <TabelaRolavel tituloId="titulo-campos">
        <table>
          <tbody>
            <tr>
              <td>Conteúdo</td>
            </tr>
          </tbody>
        </table>
      </TabelaRolavel>,
    );
    expect(html).toContain('<div class="rolagem" tabindex="0" role="group" aria-labelledby="titulo-campos">');
    expect(html).not.toContain('role="region"');
    expect(html).not.toContain('aria-label=');
  });

  it('usa aria-label quando rotulo é informado sem tituloId', () => {
    const html = renderToStaticMarkup(
      <TabelaRolavel rotulo="Registros por partido">
        <table />
      </TabelaRolavel>,
    );
    expect(html).toContain('<div class="rolagem" tabindex="0" role="group" aria-label="Registros por partido">');
    expect(html).not.toContain('role="region"');
    expect(html).not.toContain('aria-labelledby=');
  });
});

describe('ContagemStatus', () => {
  it('renderiza parágrafo com classe contagem e role="status" sem anúncio assertivo', () => {
    const html = renderToStaticMarkup(<ContagemStatus>3 resultados para “Ana”.</ContagemStatus>);
    expect(html).toBe('<p class="contagem" role="status">3 resultados para “Ana”.</p>');
    expect(html).not.toContain('aria-live="assertive"');
    expect(html).not.toContain('role="alert"');
  });

  it('aceita className personalizado mantendo role="status" no parágrafo quando não há ação', () => {
    const html = renderToStaticMarkup(
      <ContagemStatus className="vazio">Inclua pelo menos mais uma pessoa para comparar.</ContagemStatus>,
    );
    expect(html).toBe('<p class="vazio" role="status">Inclua pelo menos mais uma pessoa para comparar.</p>');
  });

  it('mantém a ação interativa fora do span com role="status"', () => {
    const html = renderToStaticMarkup(
      <ContagemStatus acao={<a href="/congresso?mostrar=tudo">Mostrar tudo</a>}>
        14 votações. 3 pedidos e procedimentos ficam de fora.
      </ContagemStatus>,
    );
    expect(html).toBe(
      '<p class="contagem"><span role="status">14 votações. 3 pedidos e procedimentos ficam de fora.</span> <a href="/congresso?mostrar=tudo">Mostrar tudo</a></p>',
    );
    expect(html).not.toContain('aria-live="assertive"');
    expect(html).not.toContain('role="alert"');
  });
});

describe('VotosPorPartido com TabelaRolavel', () => {
  it('envolve a tabela em contêiner focável com role="group" e sem marco region duplicado', () => {
    const ana = parlamentar('camara:1', 'Ana');
    const html = renderToStaticMarkup(
      <VotosPorPartido
        votacao={{ secreta: false }}
        votos={[{ voto: voto('camara:9-1', 'camara:1', { partido: 'PEX' }), parlamentar: ana }]}
      />,
    );
    expect(html).toContain(
      '<div class="rolagem" tabindex="0" role="group" aria-label="Registros de cada partido nesta votação">',
    );
    expect(html).not.toContain('role="region"');
  });
});

describe('Escopo de status e marcos nas páginas', () => {
  it('PaginaDeBusca anuncia contagem com role="status" sem aria-live na seção (com e sem resultados)', async () => {
    const comResultados = renderToStaticMarkup(await PaginaDeBusca({ searchParams: Promise.resolve({ q: 'Ana' }) }));
    expect(comResultados).not.toContain('aria-live="polite"');
    expect(comResultados).toContain('<p class="contagem" role="status">');
    expect(comResultados).toContain('para “Ana”.');

    const semResultados = renderToStaticMarkup(await PaginaDeBusca({ searchParams: Promise.resolve({ q: 'zzzzzz' }) }));
    expect(semResultados).not.toContain('aria-live="polite"');
    expect(semResultados).toContain('<p class="contagem" role="status">Ninguém encontrado para “zzzzzz”.');
  });

  it('PaginaDeComparar usa ContagemStatus sem aria-live na seção e TabelaRolavel sem region duplicado', async () => {
    const buscaComResultados = renderToStaticMarkup(
      await PaginaDeComparar({ searchParams: Promise.resolve({ q: 'Ana' }) }),
    );
    expect(buscaComResultados).not.toContain('aria-live="polite"');
    expect(buscaComResultados).toContain('<p class="contagem" role="status">');
    expect(buscaComResultados).toContain('para “Ana”.');

    const buscaVazia = renderToStaticMarkup(await PaginaDeComparar({ searchParams: Promise.resolve({ q: 'zzzzzz' }) }));
    expect(buscaVazia).not.toContain('aria-live="polite"');
    expect(buscaVazia).toContain('<p class="contagem" role="status">Ninguém encontrado para “zzzzzz”.</p>');

    const todosDeputados = (await fonteDeDados().listarParlamentares()).filter((x) => x.casa === 'camara');
    const umSelecionado = renderToStaticMarkup(
      await PaginaDeComparar({ searchParams: Promise.resolve({ p: todosDeputados[0]!.id }) }),
    );
    expect(umSelecionado).toContain(
      '<p class="vazio" role="status">Inclua pelo menos mais uma pessoa para comparar.</p>',
    );

    const cincoSelecionados = renderToStaticMarkup(
      await PaginaDeComparar({ searchParams: Promise.resolve({ p: todosDeputados.slice(0, 5).map((x) => x.id) }) }),
    );
    expect(cincoSelecionados).toContain(
      '<p class="contagem" role="status">A comparação está cheia (5). Tire alguém para incluir outra pessoa.</p>',
    );

    const deputados = todosDeputados.slice(0, 2);
    const comparacao = renderToStaticMarkup(
      await PaginaDeComparar({ searchParams: Promise.resolve({ p: deputados.map((x) => x.id) }) }),
    );
    expect(comparacao).toContain('<section class="secao" aria-labelledby="titulo-campos">');
    expect(comparacao).toContain('<div class="rolagem" tabindex="0" role="group" aria-labelledby="titulo-campos">');
    expect(comparacao).toContain('<caption class="sr-only">Os mesmos campos</caption>');
    expect(comparacao).toContain('<section class="secao" aria-labelledby="titulo-comum">');
    expect(comparacao).toContain('<div class="rolagem" tabindex="0" role="group" aria-labelledby="titulo-comum">');
    expect(comparacao).toContain('<caption class="sr-only">Nas mesmas votações</caption>');
    expect(comparacao).not.toContain('role="region"');
  });

  it('PaginaDoCongresso anuncia contagem em role="status" sem aninhar o link Mostrar tudo e expõe títulos h3 em artigos nomeados', async () => {
    const html = renderToStaticMarkup(await PaginaDoCongresso({ searchParams: Promise.resolve({}) }));
    const statusMatch = html.match(/<span role="status">([\s\S]*?)<\/span>/);
    expect(statusMatch).not.toBeNull();
    expect(statusMatch![1]).toContain('votações.');
    expect(statusMatch![1]).toContain('ficam de fora');
    expect(statusMatch![1]).not.toContain('<a');
    expect(html).toContain('</span> <a href="/congresso?mostrar=tudo">Mostrar tudo</a></p>');
    expect(html).toMatch(
      /<article aria-labelledby="(votacao-[A-Za-z0-9-]+)">[\s\S]*?<h3 id="\1" class="pauta-titulo"><a href="\/votacao\//,
    );

    const tudoHtml = renderToStaticMarkup(
      await PaginaDoCongresso({ searchParams: Promise.resolve({ mostrar: 'tudo' }) }),
    );
    expect(tudoHtml).toContain('<p class="contagem" role="status">');
    expect(tudoHtml).not.toContain('Mostrar tudo');
  });
});

describe('Contraste de placeholder em globals.css', () => {
  it('define ::placeholder com var(--apagado) e opacity: 1 para inputs e textareas', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../src/app/globals.css'), 'utf8');
    expect(css).toMatch(
      /input::placeholder,\s*textarea::placeholder\s*\{\s*color:\s*var\(--apagado\);\s*opacity:\s*1;\s*\}/,
    );
  });
});
