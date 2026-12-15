import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CATEGORIAS_VOTO } from '@acompanhe/pipeline/tipos';
import type { CategoriaVoto } from '@acompanhe/pipeline/tipos';
import type { Resumo } from '../src/apresentacao/registros';
import { GradeDeNumeros, Numeros } from '../src/componentes/Numeros';

function extrairGrupos(html: string): { classes: string; conteudo: string }[] {
  return [...html.matchAll(/<div class="([^"]+)">([\s\S]*?)<\/div>/g)].map((m) => ({
    classes: m[1] ?? '',
    conteudo: m[2] ?? '',
  }));
}

function resumoCom(parcial: Partial<Record<CategoriaVoto, number>>, votacoes = 10, comRegistro = 8): Resumo {
  const porCategoria = Object.fromEntries(CATEGORIAS_VOTO.map((c) => [c, parcial[c] ?? 0])) as Record<CategoriaVoto, number>;
  return { votacoes, comRegistro, porCategoria };
}

describe('GradeDeNumeros', () => {
  it('renderiza <dl class="numeros"> com <dt> antes de <dd> em todos os grupos e aplica numero-largo quando largo', () => {
    const html = renderToStaticMarkup(
      <GradeDeNumeros
        itens={[
          { chave: 'total', rotulo: 'votações de plenário no período coletado', valor: 42, largo: true },
          { chave: 'camara', rotulo: 'na Câmara', valor: 30 },
          { chave: 'senado', rotulo: 'no Senado', valor: 12 },
        ]}
      />,
    );

    expect(html).toMatch(/^<dl class="numeros">[\s\S]*<\/dl>$/);
    const grupos = extrairGrupos(html);
    expect(grupos).toHaveLength(3);
    expect(grupos[0]?.classes).toBe('numero numero-largo');
    expect(grupos[1]?.classes).toBe('numero');
    expect(grupos[2]?.classes).toBe('numero');

    for (const grupo of grupos) {
      expect(grupo.conteudo).toMatch(/^<dt>[\s\S]+<\/dt><dd>[\s\S]+<\/dd>$/);
      expect(grupo.conteudo.indexOf('<dt>')).toBeLessThan(grupo.conteudo.indexOf('<dd>'));
    }
  });

  it('não renderiza <dl> vazio quando não há itens', () => {
    expect(renderToStaticMarkup(<GradeDeNumeros itens={[]} />)).toBe('');
  });
});

describe('Numeros', () => {
  it('coloca <dt> antes de <dd> no total e em cada categoria com contagem positiva', () => {
    const html = renderToStaticMarkup(<Numeros resumo={resumoCom({ sim: 5, nao: 2, abstencao: 1 }, 10, 8)} />);

    expect(html).toMatch(/^<dl class="numeros">[\s\S]*<\/dl>$/);
    const grupos = extrairGrupos(html);
    expect(grupos).toHaveLength(4);
    expect(grupos[0]?.classes).toBe('numero numero-largo');
    expect(grupos[0]?.conteudo).toContain('<dt>votações nominais da casa com registro deste parlamentar</dt>');
    expect(grupos[0]?.conteudo).toContain('<dd>8 <span>de 10</span></dd>');

    for (const grupo of grupos) {
      expect(grupo.conteudo).toMatch(/^<dt>[\s\S]+<\/dt><dd>[\s\S]+<\/dd>$/);
      expect(grupo.conteudo.indexOf('<dt>')).toBeLessThan(grupo.conteudo.indexOf('<dd>'));
    }

    expect(html).toContain('<dt>Sim</dt><dd>5</dd>');
    expect(html).toContain('<dt>Não</dt><dd>2</dd>');
    expect(html).toContain('<dt>Abstenção</dt><dd>1</dd>');
    expect(html).not.toContain('Obstrução');
  });
});
