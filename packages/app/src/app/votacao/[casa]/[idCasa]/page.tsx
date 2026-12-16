import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { CATEGORIAS_VOTO } from '@acompanhe/pipeline/tipos';
import { fonteDeDados } from '@/fontes/escolher';
import { ehCasa } from '@/fontes/modelo';
import { caminhoDoParlamentar, formatarData, formatarPlacar, partidoUf, plural, tituloDaVotacao } from '@/apresentacao/formatos';
import { ROTULO_CASA, ROTULO_RESULTADO, ROTULO_VOTO } from '@/apresentacao/rotulos';
import { EXPLICACAO_TIPO, formaDaVotacao, horaDaVotacao, tipoDaVotacao } from '@/apresentacao/votacoes';
import { Etiquetas } from '@/componentes/Etiquetas';
import { Legenda } from '@/componentes/Legenda';
import { VotacoesDaProposicao } from '@/componentes/VotacoesDaProposicao';
import { VotosPorPartido } from '@/componentes/VotosPorPartido';

type Props = { params: Promise<{ casa: string; idCasa: string }> };

const ID_VOTACAO = /^[0-9]{1,12}(-[0-9]{1,6})?$/;

const carregarResumo = cache(async (casa: string, idCasa: string) => {
  if (!ehCasa(casa) || !ID_VOTACAO.test(idCasa)) return null;
  return fonteDeDados().buscarResumoVotacao(casa, idCasa);
});

const carregar = cache(async (casa: string, idCasa: string) => {
  if (!ehCasa(casa) || !ID_VOTACAO.test(idCasa)) return null;
  return fonteDeDados().buscarVotacao(casa, idCasa);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { casa, idCasa } = await params;
  const votacao = await carregarResumo(casa, decodeURIComponent(idCasa));
  if (!votacao) return { title: 'Página não encontrada' };
  return { title: `${tituloDaVotacao(votacao).slice(0, 60)}, ${formatarData(votacao.data)}` };
}

export default async function PaginaDaVotacao({ params }: Props) {
  const { casa, idCasa } = await params;
  const detalhe = await carregar(casa, decodeURIComponent(idCasa));
  if (!detalhe) notFound();
  const { votacao, votos, daMesmaProposicao } = detalhe;
  const tipo = tipoDaVotacao(votacao);
  const hora = horaDaVotacao(votacao);
  const forma = formaDaVotacao(votacao);

  const grupos = CATEGORIAS_VOTO.map((categoria) => ({ categoria, itens: votos.filter((v) => v.voto.categoria === categoria) })).filter(
    (g) => g.itens.length > 0,
  );

  return (
    <>
      <nav aria-label="Navegação" className="caminho">
        <Link href="/congresso">Votações do Congresso</Link>
      </nav>

      <header className="abertura">
        <p className="sobretitulo">
          {ROTULO_CASA[votacao.casa]}, <time dateTime={votacao.data}>{formatarData(votacao.data)}</time>
          {hora ? `, ${hora}` : null}
        </p>
        <h1>{tituloDaVotacao(votacao)}</h1>
        <Etiquetas votacao={votacao} mostrarDecisao />
        {votacao.proposicao?.ementa ? <p>{votacao.proposicao.ementa}</p> : null}
      </header>

      <section className="secao" aria-labelledby="titulo-em-votacao">
        <h2 id="titulo-em-votacao">O que foi votado</h2>
        {votacao.proposicao ? <p>{votacao.descricao}</p> : null}
        <p className="nota-fonte">{EXPLICACAO_TIPO[tipo]}</p>
        <p className="resultado">
          <span className="carimbo">{ROTULO_RESULTADO[votacao.resultado]}</span>
          {votacao.placar ? <span>{formatarPlacar(votacao.placar)}</span> : null}
          {forma ? <span>{forma.charAt(0).toUpperCase() + forma.slice(1)}</span> : null}
        </p>
        {votacao.secreta ? <p className="nota-fonte">Na votação secreta, a fonte informa quem votou, não a escolha.</p> : null}
        {!votacao.nominal && !votacao.secreta ? (
          <p className="nota-fonte">Na votação simbólica, a fonte oficial não registra o voto de cada parlamentar.</p>
        ) : null}
        <p className="links">
          <a href={votacao.urlFonte}>Ver na fonte oficial</a>
          {votacao.proposicao?.url ? <a href={votacao.proposicao.url}>Ver a proposição</a> : null}
        </p>
      </section>

      {daMesmaProposicao.length > 1 ? (
        <section className="secao" aria-labelledby="titulo-proposicao">
          <h2 id="titulo-proposicao">Esta proposição no plenário</h2>
          <p className="contagem">
            {plural(daMesmaProposicao.length, 'votação', 'votações')} de {tituloDaVotacao(votacao)}{' '}
            {votacao.casa === 'camara' ? 'na Câmara' : 'no Senado'} no período coletado, da mais antiga para a mais recente.
          </p>
          <VotacoesDaProposicao atual={votacao} votacoes={daMesmaProposicao} />
        </section>
      ) : null}

      {votos.length > 0 ? (
        <section className="secao" aria-labelledby="titulo-partidos">
          <h2 id="titulo-partidos">Como cada partido votou</h2>
          <p className="contagem">
            Partido de cada parlamentar no dia da votação. Partidos em ordem do número de registros; empate, em ordem
            alfabética.
          </p>
          <VotosPorPartido votacao={votacao} votos={votos} />
          {votacao.casa === 'camara' ? (
            <p className="nota-fonte">A Câmara não lista quem não votou: a coluna “Não votou” conta só os registros publicados.</p>
          ) : null}
        </section>
      ) : null}

      {votos.length > 0 ? (
        <section className="secao" aria-labelledby="titulo-registros">
          <h2 id="titulo-registros">Como cada um votou</h2>
          <p className="contagem">{plural(votos.length, 'registro', 'registros')} nos dados carregados, em ordem alfabética.</p>
          {grupos.map(({ categoria, itens }) => (
            <section key={categoria} className="grupo" aria-labelledby={`grupo-${categoria}`}>
              <h3 id={`grupo-${categoria}`}>
                {ROTULO_VOTO[categoria]} <span>{itens.length}</span>
              </h3>
              <ul className="nomes">
                {itens.map(({ voto, parlamentar }) => (
                  <li key={parlamentar.id}>
                    <Link href={caminhoDoParlamentar(parlamentar)} prefetch={false}>
                      {parlamentar.nome}
                    </Link>
                    <span className="sigla">{partidoUf(voto.partido, voto.uf)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
      ) : null}

      <Legenda />
    </>
  );
}
