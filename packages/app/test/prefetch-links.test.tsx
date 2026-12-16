import Link from 'next/link';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartaoParlamentar } from '../src/componentes/CartaoParlamentar';
import { Etiquetas } from '../src/componentes/Etiquetas';
import { ListaDeVotacoes } from '../src/componentes/ListaDeVotacoes';
import { ListaDeVotos } from '../src/componentes/ListaDeVotos';
import { VotacoesDaProposicao } from '../src/componentes/VotacoesDaProposicao';
import { criarFonteDaColeta } from '../src/fontes/coleta';
import type { FonteDeDados } from '../src/fontes/modelo';
import { coleta, parlamentar, votacao, voto } from './apoio';

let fonteAtual: FonteDeDados;

vi.mock('@/fontes/escolher', () => ({
  fonteDeDados: () => fonteAtual,
}));

const { default: PaginaDeComparar } = await import('../src/app/comparar/page');
const { default: Inicio } = await import('../src/app/page');
const { default: PaginaDaVotacao, generateMetadata } = await import('../src/app/votacao/[casa]/[idCasa]/page');

type LinkProps = ComponentProps<typeof Link>;

const EXPANDIR = new Set<unknown>([CartaoParlamentar, Etiquetas, VotacoesDaProposicao]);

function coletarLinks(no: ReactNode, acumulador: ReactElement<LinkProps>[] = []): ReactElement<LinkProps>[] {
  if (Array.isArray(no)) {
    for (const item of no) coletarLinks(item, acumulador);
    return acumulador;
  }
  if (!isValidElement<{ children?: ReactNode; acao?: ReactNode }>(no)) return acumulador;
  if (no.type === Link) {
    acumulador.push(no as ReactElement<LinkProps>);
    return acumulador;
  }
  if (EXPANDIR.has(no.type)) {
    const renderizado = (no.type as (props: unknown) => ReactNode)(no.props);
    coletarLinks(renderizado, acumulador);
    return acumulador;
  }
  if (no.props.acao !== undefined) coletarLinks(no.props.acao, acumulador);
  if (no.props.children !== undefined) coletarLinks(no.props.children, acumulador);
  return acumulador;
}

const proposicaoEducacao = {
  sigla: 'PL',
  numero: '10',
  ano: 2026,
  ementa: 'Cria vagas em escolas públicas.',
  idCasa: '10',
  url: 'https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao=10',
};

describe('prefetch={false} em listas, grades, cartões e etiquetas', () => {
  it('CartaoParlamentar desabilita prefetch nos links de perfil e de comparação', () => {
    const ana = parlamentar('camara:1', 'Ana Exemplo', { partido: 'PEX', uf: 'SP' });
    const links = coletarLinks(CartaoParlamentar({ parlamentar: ana }));

    expect(links).toHaveLength(2);
    for (const link of links) expect(link.props.prefetch).toBe(false);
    expect(links.map((l) => l.props.href)).toEqual(['/parlamentar/camara/1', '/comparar?p=camara%3A1']);
  });

  it('ListaDeVotos desabilita prefetch nos links de votação e de tema', () => {
    const v = votacao('camara:10-1', '2026-10-01', { proposicao: proposicaoEducacao });
    const links = coletarLinks(
      ListaDeVotos({
        parlamentar: { partido: 'PEX', uf: 'SP' },
        itens: [{ votacao: v, voto: voto(v.id, 'camara:1') }],
      }),
    );

    expect(links).toHaveLength(3);
    for (const link of links) expect(link.props.prefetch).toBe(false);
    expect(links.map((l) => l.props.href)).toEqual([
      '/votacao/camara/10-1',
      '/congresso?tema=educacao',
      '/votacao/camara/10-1',
    ]);
  });

  it('ListaDeVotacoes desabilita prefetch nos links de votação e de tema', () => {
    const v = votacao('camara:10-1', '2026-10-01', { proposicao: proposicaoEducacao });
    const links = coletarLinks(ListaDeVotacoes({ votacoes: [v] }));

    expect(links).toHaveLength(2);
    for (const link of links) expect(link.props.prefetch).toBe(false);
    expect(links.map((l) => l.props.href)).toEqual(['/congresso?tema=educacao', '/votacao/camara/10-1']);
  });

  it('VotacoesDaProposicao desabilita prefetch nos links das outras votações', () => {
    const a = votacao('camara:10-1', '2026-10-01', { proposicao: proposicaoEducacao });
    const b = votacao('camara:10-2', '2026-10-02', { proposicao: proposicaoEducacao });
    const links = coletarLinks(VotacoesDaProposicao({ atual: b, votacoes: [a, b] }));

    expect(links).toHaveLength(1);
    expect(links[0]?.props.prefetch).toBe(false);
    expect(links[0]?.props.href).toBe('/votacao/camara/10-1');
  });

  it('Etiquetas desabilita prefetch nos links de tema', () => {
    const links = coletarLinks(
      Etiquetas({ votacao: { descricao: 'Aprovado o PL 10/2026.', proposicao: proposicaoEducacao } }),
    );

    expect(links).toHaveLength(1);
    expect(links[0]?.props.prefetch).toBe(false);
    expect(links[0]?.props.href).toBe('/congresso?tema=educacao');
  });
});

describe('prefetch={false} e metadados desacoplados nas páginas', () => {
  const ana = parlamentar('camara:1', 'Ana Exemplo', { partido: 'PEX', uf: 'SP' });
  const bruno = parlamentar('camara:2', 'Bruno Modelo', { partido: 'PFI', uf: 'RJ' });
  const carla = parlamentar('camara:3', 'Carla Busca', { partido: 'PEX', uf: 'MG' });
  const v1 = votacao('camara:10-1', '2026-10-01', { proposicao: proposicaoEducacao });
  const v2 = votacao('camara:10-2', '2026-10-02', { proposicao: proposicaoEducacao });

  const base = criarFonteDaColeta(
    coleta({
      parlamentares: [ana, bruno, carla],
      votacoes: [v1, v2],
      votos: [
        voto(v1.id, ana.id, { categoria: 'sim' }),
        voto(v1.id, bruno.id, { categoria: 'nao' }),
        voto(v2.id, ana.id, { categoria: 'sim' }),
        voto(v2.id, bruno.id, { categoria: 'sim' }),
      ],
    }),
    { tipo: 'exemplo' },
  );

  let resumoSpy: ReturnType<typeof vi.fn<FonteDeDados['buscarResumoVotacao']>>;
  let detalheSpy: ReturnType<typeof vi.fn<FonteDeDados['buscarVotacao']>>;

  beforeEach(() => {
    resumoSpy = vi.fn((casa, idCasa) => base.buscarResumoVotacao(casa, idCasa));
    detalheSpy = vi.fn((casa, idCasa) => base.buscarVotacao(casa, idCasa));
    fonteAtual = {
      ...base,
      buscarResumoVotacao: resumoSpy,
      buscarVotacao: detalheSpy,
    };
  });

  it('generateMetadata da votação usa buscarResumoVotacao e nunca chama buscarVotacao', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ casa: 'camara', idCasa: '10-1' }) });
    expect(meta).toEqual({ title: 'PL 10/2026, 01/10/2026' });
    expect(resumoSpy).toHaveBeenCalledTimes(1);
    expect(resumoSpy).toHaveBeenCalledWith('camara', '10-1');
    expect(detalheSpy).not.toHaveBeenCalled();

    const ausente = await generateMetadata({ params: Promise.resolve({ casa: 'camara', idCasa: '999-1' }) });
    expect(ausente).toEqual({ title: 'Página não encontrada' });
    expect(detalheSpy).not.toHaveBeenCalled();

    const invalido = await generateMetadata({ params: Promise.resolve({ casa: 'camara', idCasa: 'invalido' }) });
    expect(invalido).toEqual({ title: 'Página não encontrada' });
    expect(detalheSpy).not.toHaveBeenCalled();
  });

  it('PaginaDaVotacao chama buscarVotacao e desabilita prefetch nos links de votantes, temas e proposição', async () => {
    const arvore = await PaginaDaVotacao({ params: Promise.resolve({ casa: 'camara', idCasa: '10-1' }) });
    expect(detalheSpy).toHaveBeenCalledTimes(1);

    const links = coletarLinks(arvore);
    const breadcrumb = links.filter((l) => l.props.href === '/congresso');
    const deLista = links.filter((l) => l.props.href !== '/congresso');

    expect(breadcrumb).toHaveLength(1);
    expect(breadcrumb[0]?.props.prefetch).toBeUndefined();
    expect(deLista.map((l) => l.props.href)).toEqual([
      '/congresso?tema=educacao',
      '/votacao/camara/10-2',
      '/parlamentar/camara/1',
      '/parlamentar/camara/2',
    ]);
    for (const link of deLista) expect(link.props.prefetch).toBe(false);
  });

  it('PaginaDeComparar desabilita prefetch em todos os links dinâmicos da página', async () => {
    const arvore = await PaginaDeComparar({
      searchParams: Promise.resolve({ p: ['camara:1', 'camara:2'], q: 'Carla' }),
    });
    const links = coletarLinks(arvore);

    expect(links.length).toBeGreaterThanOrEqual(7);
    for (const link of links) expect(link.props.prefetch).toBe(false);
    const hrefs = links.map((l) => l.props.href);
    expect(hrefs).toContain('/comparar?p=camara%3A2');
    expect(hrefs).toContain('/comparar?p=camara%3A1&p=camara%3A2&p=camara%3A3');
    expect(hrefs).toContain('/parlamentar/camara/1');
    expect(hrefs).toContain('/votacao/camara/10-1');
  });

  it('Inicio desabilita prefetch na grade de UFs e mantém o padrão no link para /congresso', async () => {
    const arvore = await Inicio();
    const links = coletarLinks(arvore);

    const ufs = links.filter((l) => typeof l.props.href === 'string' && l.props.href.startsWith('/uf/'));
    const congresso = links.filter((l) => l.props.href === '/congresso');

    expect(ufs).toHaveLength(27);
    for (const link of ufs) expect(link.props.prefetch).toBe(false);
    expect(congresso).toHaveLength(1);
    expect(congresso[0]?.props.prefetch).toBeUndefined();
  });
});
