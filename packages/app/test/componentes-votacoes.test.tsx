import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ERRO_MINIMO_DA_BUSCA_DE_VOTACOES, lerFiltrosDoCongresso } from '../src/apresentacao/votacoes';
import { Etiquetas } from '../src/componentes/Etiquetas';
import { FiltrosDeVotacoes } from '../src/componentes/FiltrosDeVotacoes';
import { ListaDeVotacoes } from '../src/componentes/ListaDeVotacoes';
import { Paginacao } from '../src/componentes/Paginacao';
import { TabelaRolavel } from '../src/componentes/TabelaRolavel';
import { VotacoesDaProposicao } from '../src/componentes/VotacoesDaProposicao';
import { VotosPorPartido } from '../src/componentes/VotosPorPartido';
import { parlamentar, votacao, voto } from './apoio';

const proposicao = (ementa: string) => ({ sigla: 'PL', numero: '10', ano: 2026, ementa, idCasa: null, url: null });

describe('Etiquetas', () => {
  it('nas listas, mostra o tipo só quando não é decisão; cada tema leva ao Congresso filtrado', () => {
    const decisao = renderToStaticMarkup(
      <Etiquetas votacao={{ descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.', proposicao: proposicao('Cria vagas em escolas públicas.') }} />,
    );
    expect(decisao).not.toContain('Decide a proposta');
    expect(decisao).toContain('href="/congresso?tema=educacao">Educação</a>');

    const pedido = renderToStaticMarkup(<Etiquetas votacao={{ descricao: 'Aprovado o Requerimento.', proposicao: null }} />);
    expect(pedido).toContain('Pedido ou procedimento');
  });

  it('na página da votação, o tipo aparece sempre; sem tipo a mostrar e sem tema, nada', () => {
    const v = { descricao: 'Mantido o texto.', proposicao: null };
    expect(renderToStaticMarkup(<Etiquetas votacao={v} mostrarDecisao />)).toContain('Decide a proposta');
    expect(renderToStaticMarkup(<Etiquetas votacao={v} />)).toBe('');
  });
});

describe('VotosPorPartido', () => {
  const ana = parlamentar('camara:1', 'Ana');
  const bia = parlamentar('camara:2', 'Bia');

  it('tabela com uma linha por partido, colunas de voto e total', () => {
    const html = renderToStaticMarkup(
      <VotosPorPartido
        votacao={{ secreta: false }}
        votos={[
          { voto: voto('camara:9-1', 'camara:1', { partido: 'PEX' }), parlamentar: ana },
          { voto: voto('camara:9-1', 'camara:2', { categoria: 'nao', partido: 'PFI' }), parlamentar: bia },
        ]}
      />,
    );
    expect(html).toContain('<th scope="row">PEX</th>');
    expect(html).toContain('<th scope="row">PFI</th>');
    expect(html).toContain('Abstenção ou obstrução');
    expect(html).not.toContain('Votou (secreta)');
  });

  it('votação secreta: só participação, sem colunas de sim e não', () => {
    const html = renderToStaticMarkup(
      <VotosPorPartido votacao={{ secreta: true }} votos={[{ voto: voto('senado:9', 'camara:1', { categoria: 'secreto' }), parlamentar: ana }]} />,
    );
    expect(html).toContain('Votou (secreta)');
    expect(html).not.toContain('>Sim<');
    expect(html).not.toContain('>Não<');
  });

  it('envolve a tabela em contêiner focável com role="group" e sem role="region"', () => {
    const html = renderToStaticMarkup(
      <VotosPorPartido
        votacao={{ secreta: false }}
        votos={[{ voto: voto('camara:9-1', 'camara:1', { partido: 'PEX' }), parlamentar: ana }]}
      />,
    );
    expect(html).toContain('class="rolagem"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Registros de cada partido nesta votação"');
    expect(html).not.toContain('role="region"');
  });

  it('sem votos, não desenha tabela', () => {
    expect(renderToStaticMarkup(<VotosPorPartido votacao={{ secreta: false }} votos={[]} />)).toBe('');
  });
});

describe('TabelaRolavel', () => {
  it('renderiza contêiner .rolagem focável por teclado com grupo nomeado', () => {
    const html = renderToStaticMarkup(
      <TabelaRolavel rotulo="Tabela de exemplo">
        <table>
          <tbody>
            <tr>
              <td>Dado</td>
            </tr>
          </tbody>
        </table>
      </TabelaRolavel>,
    );
    expect(html).toBe(
      '<div class="rolagem" tabindex="0" role="group" aria-label="Tabela de exemplo"><table><tbody><tr><td>Dado</td></tr></tbody></table></div>',
    );
  });
});

describe('ListaDeVotacoes', () => {
  it('agrupa por dia com o dia da semana e diz o que estava em votação e como foi decidida', () => {
    const html = renderToStaticMarkup(
      <ListaDeVotacoes
        votacoes={[
          votacao('camara:5-2', '2026-12-02', {
            dataHora: '2026-12-02T21:56:00',
            descricao: 'Aprovado o Requerimento de Urgência (Art. 155 do RICD).',
            nominal: false,
            placar: null,
            proposicao: proposicao('Cria vagas em escolas públicas.'),
          }),
        ]}
      />,
    );
    expect(html).toContain('02/12/2026');
    expect(html).toContain('quarta-feira');
    expect(html).toContain('<article aria-labelledby="votacao-camara-5-2">');
    expect(html).toContain('<h3 id="votacao-camara-5-2" class="pauta-titulo"><a href="/votacao/camara/5-2">PL 10/2026</a></h3>');
    expect(html).toContain('Câmara dos Deputados, 21:56');
    expect(html).toContain('Pedido ou procedimento');
    expect(html).toContain('Em votação: Aprovado o Requerimento de Urgência');
    expect(html).toContain('Aprovada (votação simbólica)');
  });
});

describe('VotacoesDaProposicao', () => {
  it('marca a votação atual e liga as outras', () => {
    const a = votacao('camara:7-1', '2026-10-01', { descricao: 'Aprovado o Requerimento.' });
    const b = votacao('camara:7-2', '2026-10-01', { descricao: 'Aprovado o Projeto de Lei nº 10, de 2026.' });
    const html = renderToStaticMarkup(<VotacoesDaProposicao atual={b} votacoes={[a, b]} />);
    expect(html).toContain('href="/votacao/camara/7-1"');
    expect(html).not.toContain('href="/votacao/camara/7-2"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('Esta votação');
  });
});

describe('Paginacao', () => {
  const caminho = (p: number) => `/congresso?pagina=${p}`;

  it('some quando há uma página só', () => {
    expect(renderToStaticMarkup(<Paginacao pagina={1} paginas={1} caminho={caminho} />)).toBe('');
  });

  it('no meio, liga as duas vizinhas', () => {
    const html = renderToStaticMarkup(<Paginacao pagina={2} paginas={3} caminho={caminho} />);
    expect(html).toContain('href="/congresso?pagina=1"');
    expect(html).toContain('href="/congresso?pagina=3"');
    expect(html).toContain('Página 2 de 3');
  });
});

describe('FiltrosDeVotacoes', () => {
  it('estado inicial: usa noValidate, minLength opcional, dica persistente ligada por aria-describedby e sem erro', () => {
    const html = renderToStaticMarkup(<FiltrosDeVotacoes filtros={lerFiltrosDoCongresso({})} />);

    expect(html).toMatch(/novalidate=""/i);
    expect(html).toMatch(/minlength="2"/i);
    expect(html).not.toContain('required');
    expect(html).toContain('<div class="campo campo-largo">');
    expect(html).toContain('<p id="filtro-busca-dica" class="busca-dica">Digite pelo menos 2 letras ou números para buscar.</p>');
    expect(html).toContain('aria-describedby="filtro-busca-dica"');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Limpar filtros');
  });

  it('estado de erro: marca aria-invalid, exibe role="alert" com Erro:, referencia erro e dica, e mantém Limpar filtros', () => {
    const html = renderToStaticMarkup(
      <FiltrosDeVotacoes filtros={lerFiltrosDoCongresso({ q: 'a' })} erroBusca={ERRO_MINIMO_DA_BUSCA_DE_VOTACOES} />,
    );

    expect(html).toContain('value="a"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="filtro-busca-erro filtro-busca-dica"');
    expect(html).toContain(
      `<p id="filtro-busca-erro" class="busca-erro" role="alert"><strong>Erro:</strong> ${ERRO_MINIMO_DA_BUSCA_DE_VOTACOES}</p>`,
    );
    expect(html).toContain('Limpar filtros');
  });

  it('busca válida: preserva o termo sem aria-invalid nem role="alert" e mostra Limpar filtros', () => {
    const html = renderToStaticMarkup(<FiltrosDeVotacoes filtros={lerFiltrosDoCongresso({ q: 'pl' })} />);

    expect(html).toContain('value="pl"');
    expect(html).toContain('aria-describedby="filtro-busca-dica"');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('Limpar filtros');
  });
});
