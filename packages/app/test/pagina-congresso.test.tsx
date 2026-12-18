import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { criarFonteDaColeta } from '../src/fontes/coleta';
import type { FonteDeDados } from '../src/fontes/modelo';
import { coleta, votacao } from './apoio';

let fonteAtual: FonteDeDados;

vi.mock('@/fontes/escolher', () => ({
  fonteDeDados: () => fonteAtual,
}));

const { default: PaginaDoCongresso } = await import('../src/app/congresso/page');

describe('PaginaDoCongresso', () => {
  const pl = (numero: string, ementa: string) => ({ sigla: 'PL', numero, ano: 2026, ementa, idCasa: null, url: null });
  const base = criarFonteDaColeta(
    coleta({
      votacoes: [
        votacao('camara:1-1', '2026-10-01', {
          descricao: 'Aprovado o Requerimento de Urgência (Art. 155 do RICD).',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
        votacao('camara:1-2', '2026-10-02', {
          descricao: 'Aprovado o Projeto de Lei nº 2.338, de 2026.',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
        votacao('camara:2-1', '2026-10-03', {
          descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.',
          proposicao: pl('10', 'Cria vagas em escolas públicas.'),
        }),
        votacao('senado:9', '2026-10-04', {
          descricao: 'Aprovada a Redação Final.',
          proposicao: pl('2.338', 'Dispõe sobre o uso de inteligência artificial.'),
        }),
      ],
    }),
    { tipo: 'exemplo' },
  );

  let listarSpy: ReturnType<typeof vi.fn<FonteDeDados['listarVotacoes']>>;

  beforeEach(() => {
    listarSpy = vi.fn((opcoes) => base.listarVotacoes(opcoes));
    fonteAtual = {
      ...base,
      listarVotacoes: listarSpy,
    };
  });

  it('chama listarVotacoes uma vez para a página filtrada (com contarSemTipos) e uma para cada casa', async () => {
    const elemento = await PaginaDoCongresso({ searchParams: Promise.resolve({ tema: 'tecnologia' }) });
    const html = renderToStaticMarkup(elemento);

    expect(listarSpy).toHaveBeenCalledTimes(3);
    expect(listarSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tema: 'tecnologia',
        tipos: ['decisao', 'autoridade'],
        contarSemTipos: true,
      }),
    );
    expect(listarSpy).toHaveBeenNthCalledWith(2, { casa: 'camara', limite: 1 });
    expect(listarSpy).toHaveBeenNthCalledWith(3, { casa: 'senado', limite: 1 });

    expect(html).toContain('1 votação com estes filtros.');
    expect(html).toContain('2 pedidos e procedimentos ficam de fora');
  });

  it('desativa contarSemTipos quando mostrar=tudo e mantém 3 chamadas', async () => {
    const elemento = await PaginaDoCongresso({ searchParams: Promise.resolve({ mostrar: 'tudo' }) });
    const html = renderToStaticMarkup(elemento);

    expect(listarSpy).toHaveBeenCalledTimes(3);
    expect(listarSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tipos: undefined,
        contarSemTipos: false,
      }),
    );
    expect(html).toContain('4 votações com estes filtros.');
    expect(html).not.toContain('ficam de fora');
    expect(html).not.toContain('fica de fora');
  });

  it('mostra erro na busca curta, não conta como filtro ativo e omite q inválido do recorte e dos links', async () => {
    const elemento = await PaginaDoCongresso({ searchParams: Promise.resolve({ q: 'a' }) });
    const html = renderToStaticMarkup(elemento);

    expect(listarSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        busca: undefined,
      }),
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('<strong>Erro:</strong> Digite pelo menos 2 letras ou números para filtrar por texto.');
    expect(html).toContain('2 votações.');
    expect(html).not.toContain('2 votações com estes filtros.');
    expect(html).toContain('href="/congresso?mostrar=tudo">Mostrar tudo</a>');
    expect(html).toContain('>Limpar filtros</a>');
  });
});
