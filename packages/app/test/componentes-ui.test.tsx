import { CATEGORIAS_VOTO } from '@acompanhe/pipeline/tipos';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ROTULO_GRUPO, resumirRegistros } from '../src/apresentacao/registros';
import { ROTULO_VOTO } from '../src/apresentacao/rotulos';
import { lerFiltrosDoCongresso } from '../src/apresentacao/votacoes';
import { Busca } from '../src/componentes/Busca';
import { CartaoParlamentar, Monograma } from '../src/componentes/CartaoParlamentar';
import { FiltrosDeVotacoes } from '../src/componentes/FiltrosDeVotacoes';
import { GradeDeRegistros } from '../src/componentes/GradeDeRegistros';
import { Legenda } from '../src/componentes/Legenda';
import { Numeros } from '../src/componentes/Numeros';
import { AvisoDeExemplo, PeriodoDaColeta } from '../src/componentes/OrigemDosDados';
import { parlamentar, votacao, voto } from './apoio';

afterEach(cleanup);

describe('Busca', () => {
  it('renderiza formulário GET com rótulo, valor inicial e campos escondidos', () => {
    const { container } = render(
      <Busca
        acao="/comparar"
        valor="Ana"
        rotulo="Incluir mais alguém"
        manter={[
          { nome: 'p', valor: 'camara:1' },
          { nome: 'p', valor: 'camara:2' },
        ]}
      />,
    );

    const form = screen.getByRole('search');
    expect(form.getAttribute('action')).toBe('/comparar');
    expect(form.getAttribute('method')).toBe('get');

    const campo = screen.getByLabelText('Incluir mais alguém') as HTMLInputElement;
    expect(campo.value).toBe('Ana');
    expect(campo.getAttribute('name')).toBe('q');

    const escondidos = [...container.querySelectorAll('input[type="hidden"]')].map((el) => [
      el.getAttribute('name'),
      el.getAttribute('value'),
    ]);
    expect(escondidos).toEqual([
      ['p', 'camara:1'],
      ['p', 'camara:2'],
    ]);
    expect(screen.getByRole('button', { name: 'Buscar' })).toBeTruthy();
  });
});

describe('CartaoParlamentar e Monograma', () => {
  it('exibe iniciais, link para o parlamentar, cargo e link padrão de comparar', () => {
    const ana = parlamentar('camara:990001', 'Ana Exemplo', { partido: 'PEX', uf: 'SP' });
    const { container } = render(
      <ul>
        <CartaoParlamentar parlamentar={ana} />
      </ul>,
    );

    expect(container.querySelector('.monograma')?.textContent).toBe('AE');
    const linkPerfil = screen.getByRole('link', { name: 'Ana Exemplo' });
    expect(linkPerfil.getAttribute('href')).toBe('/parlamentar/camara/990001');
    expect(screen.getByText('Deputado(a) federal, PEX-SP')).toBeTruthy();

    const linkComparar = screen.getByRole('link', { name: 'Comparar Ana Exemplo' });
    expect(linkComparar.getAttribute('href')).toBe('/comparar?p=camara%3A990001');
  });

  it('mostra cargo de senador, ação personalizada e monograma grande', () => {
    const bruno = parlamentar('senado:9901', 'Bruno Modelo', { partido: 'PFI', uf: 'RJ' });
    render(
      <ul>
        <CartaoParlamentar parlamentar={bruno} acao={<a href="/acao">Incluir</a>} />
      </ul>,
    );

    expect(screen.getByText('Senador(a), PFI-RJ')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Incluir' }).getAttribute('href')).toBe('/acao');
    expect(screen.queryByRole('link', { name: /Comparar/ })).toBeNull();

    const { container } = render(<Monograma nome="Bruno Modelo" grande />);
    const monograma = container.querySelector('.monograma-grande');
    expect(monograma?.textContent).toBe('BM');
    expect(monograma?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('FiltrosDeVotacoes', () => {
  it('esconde "Limpar filtros" quando nenhum filtro está ativo', () => {
    render(<FiltrosDeVotacoes filtros={lerFiltrosDoCongresso({})} />);

    const form = screen.getByRole('search', { name: 'Filtrar votações' });
    expect(form.getAttribute('action')).toBe('/congresso');
    expect(screen.getByLabelText('Buscar')).toBeTruthy();
    expect(screen.getByLabelText('Casa')).toBeTruthy();
    expect(screen.getByLabelText('Tema')).toBeTruthy();
    expect(screen.getByLabelText('O que mostrar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filtrar' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Limpar filtros' })).toBeNull();
  });

  it('preenche os filtros ativos e mostra o link "Limpar filtros"', () => {
    render(
      <FiltrosDeVotacoes
        filtros={{
          busca: 'PL 9001',
          casa: 'camara',
          tema: 'educacao',
          mostrar: 'tudo',
          pagina: 1,
        }}
      />,
    );

    expect((screen.getByLabelText('Buscar') as HTMLInputElement).value).toBe('PL 9001');
    expect((screen.getByLabelText('Casa') as HTMLSelectElement).value).toBe('camara');
    expect((screen.getByLabelText('Tema') as HTMLSelectElement).value).toBe('educacao');
    expect((screen.getByLabelText('O que mostrar') as HTMLSelectElement).value).toBe('tudo');
    expect(screen.getByRole('link', { name: 'Limpar filtros' }).getAttribute('href')).toBe('/congresso');
  });
});

describe('GradeDeRegistros', () => {
  it('não renderiza nada quando não há registros', () => {
    const { container } = render(<GradeDeRegistros registros={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('agrupa por mês, liga cada quadrado à votação e mostra legenda só dos grupos presentes', () => {
    const v1 = votacao('camara:10-1', '2026-09-10');
    const v2 = votacao('camara:11-1', '2026-10-05');
    const { container } = render(
      <GradeDeRegistros
        registros={[
          { votacao: v1, voto: voto(v1.id, 'camara:1', { categoria: 'sim' }) },
          { votacao: v2, voto: null },
        ]}
      />,
    );

    const meses = [...container.querySelectorAll('.grade-mes h3')].map((h) => h.textContent);
    expect(meses).toHaveLength(2);

    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/votacao/camara/10-1', '/votacao/camara/11-1']);
    expect(links[0]?.className).toContain('quadrado-voto');
    expect(links[0]?.getAttribute('aria-label')).toContain('10/09/2026');
    expect(links[1]?.className).toContain('quadrado-sem_registro');
    expect(links[1]?.getAttribute('aria-label')).toContain('Sem registro');

    const legenda = container.querySelector('.grade-legenda') as HTMLElement;
    expect(within(legenda).getByText(ROTULO_GRUPO.voto)).toBeTruthy();
    expect(within(legenda).getByText(ROTULO_GRUPO.sem_registro)).toBeTruthy();
    expect(within(legenda).queryByText(ROTULO_GRUPO.ausencia)).toBeNull();
  });
});

describe('Legenda', () => {
  it('renderiza fechada por padrão e lista todas as categorias de voto', () => {
    const { container } = render(<Legenda />);

    const details = container.querySelector('details.legenda') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(screen.getByText('O que significa cada registro')).toBeTruthy();
    for (const categoria of CATEGORIAS_VOTO) {
      expect(screen.getByText(ROTULO_VOTO[categoria])).toBeTruthy();
    }
  });

  it('renderiza aberta quando recebe aberta={true}', () => {
    const { container } = render(<Legenda aberta />);
    const details = container.querySelector('details.legenda') as HTMLDetailsElement;
    expect(details.open).toBe(true);
  });
});

describe('Numeros', () => {
  it('mostra o total de votações com registro e apenas categorias com contagem positiva', () => {
    const v1 = votacao('camara:1-1', '2026-10-01');
    const v2 = votacao('camara:2-1', '2026-10-02');
    const v3 = votacao('camara:3-1', '2026-10-03');
    const resumo = resumirRegistros([
      { votacao: v1, voto: voto(v1.id, 'camara:1', { categoria: 'sim' }) },
      { votacao: v2, voto: voto(v2.id, 'camara:1', { categoria: 'abstencao' }) },
      { votacao: v3, voto: null },
    ]);

    const { container } = render(<Numeros resumo={resumo} />);
    expect(container.textContent).toContain('2 de 3');
    expect(screen.getByText('votações nominais da casa com registro deste parlamentar')).toBeTruthy();
    expect(screen.getByText('Sim')).toBeTruthy();
    expect(screen.getByText('Abstenção')).toBeTruthy();
    expect(screen.queryByText('Não')).toBeNull();
  });
});

describe('OrigemDosDados', () => {
  it('AvisoDeExemplo aparece somente quando a origem é exemplo', () => {
    render(<AvisoDeExemplo origem={{ tipo: 'exemplo' }} />);
    const aviso = screen.getByRole('complementary', { name: 'Aviso sobre dados de exemplo' });
    expect(aviso.textContent).toContain('Dados de exemplo.');
    expect(within(aviso).getByRole('link', { name: 'Saiba mais' }).getAttribute('href')).toBe('/sobre');

    cleanup();
    const { container: arquivo } = render(
      <AvisoDeExemplo origem={{ tipo: 'arquivo', caminho: '/tmp/a.json', geradoEm: null, intervalo: null }} />,
    );
    expect(arquivo.innerHTML).toBe('');

    const { container: supabase } = render(
      <AvisoDeExemplo origem={{ tipo: 'supabase', url: 'https://exemplo.supabase.co' }} />,
    );
    expect(supabase.innerHTML).toBe('');
  });

  it('PeriodoDaColeta aparece somente para arquivo com intervalo', () => {
    render(
      <PeriodoDaColeta
        origem={{
          tipo: 'arquivo',
          caminho: '/tmp/a.json',
          geradoEm: null,
          intervalo: { de: '2026-08-01', ate: '2026-10-31' },
        }}
      />,
    );
    expect(screen.getByText('Votações coletadas de 01/08/2026 a 31/10/2026.')).toBeTruthy();

    cleanup();
    const { container: semIntervalo } = render(
      <PeriodoDaColeta origem={{ tipo: 'arquivo', caminho: '/tmp/a.json', geradoEm: null, intervalo: null }} />,
    );
    expect(semIntervalo.innerHTML).toBe('');

    const { container: exemplo } = render(<PeriodoDaColeta origem={{ tipo: 'exemplo' }} />);
    expect(exemplo.innerHTML).toBe('');
  });
});
