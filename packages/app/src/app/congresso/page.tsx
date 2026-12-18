import type { Metadata } from 'next';
import Link from 'next/link';
import { fonteDeDados } from '@/fontes/escolher';
import { plural } from '@/apresentacao/formatos';
import {
  caminhoDoCongresso,
  erroDaBuscaDeVotacoes,
  lerFiltrosDoCongresso,
  temFiltro,
  TIPOS_PADRAO,
} from '@/apresentacao/votacoes';
import { ContagemStatus } from '@/componentes/ContagemStatus';
import { FiltrosDeVotacoes } from '@/componentes/FiltrosDeVotacoes';
import { ListaDeVotacoes } from '@/componentes/ListaDeVotacoes';
import { GradeDeNumeros } from '@/componentes/Numeros';
import { Paginacao } from '@/componentes/Paginacao';

export const metadata: Metadata = {
  title: 'Votações do Congresso',
  description:
    'As votações de plenário da Câmara e do Senado, da mais recente para a mais antiga, com tema, resultado e como cada partido votou.',
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const POR_PAGINA = 40;

export default async function PaginaDoCongresso({ searchParams }: Props) {
  const filtros = lerFiltrosDoCongresso(await searchParams);
  const erroBusca = erroDaBuscaDeVotacoes(filtros.busca);
  const filtrosValidos = erroBusca ? { ...filtros, busca: '' } : filtros;
  const fonte = fonteDeDados();
  const recorte = { casa: filtros.casa ?? undefined, tema: filtros.tema ?? undefined, busca: filtrosValidos.busca || undefined };
  const tipos = filtros.mostrar === 'tudo' ? undefined : TIPOS_PADRAO;

  const [pagina, camara, senado] = await Promise.all([
    fonte.listarVotacoes({
      ...recorte,
      tipos,
      limite: POR_PAGINA,
      deslocamento: (filtros.pagina - 1) * POR_PAGINA,
      contarSemTipos: Boolean(tipos),
    }),
    fonte.listarVotacoes({ casa: 'camara', limite: 1 }),
    fonte.listarVotacoes({ casa: 'senado', limite: 1 }),
  ]);
  const escondidas = tipos ? (pagina.totalSemTipos ?? pagina.total) - pagina.total : 0;
  const paginas = Math.max(1, Math.ceil(pagina.total / POR_PAGINA));

  return (
    <>
      <header className="abertura">
        <h1>O que o Congresso votou</h1>
        <p>
          As votações de plenário da Câmara e do Senado, da mais recente para a mais antiga. Toque numa votação para
          ver o que estava em jogo, o placar e como cada partido votou.
        </p>
      </header>

      <GradeDeNumeros
        itens={[
          {
            chave: 'total',
            rotulo: 'votações de plenário no período coletado',
            valor: camara.total + senado.total,
            largo: true,
          },
          {
            chave: 'camara',
            rotulo: 'na Câmara',
            valor: camara.total,
          },
          {
            chave: 'senado',
            rotulo: 'no Senado',
            valor: senado.total,
          },
        ]}
      />

      <FiltrosDeVotacoes filtros={filtros} erroBusca={erroBusca} />

      <ContagemStatus
        acao={
          escondidas > 0 ? (
            <Link href={caminhoDoCongresso({ ...filtrosValidos, mostrar: 'tudo', pagina: 1 })}>Mostrar tudo</Link>
          ) : undefined
        }
      >
        {pagina.total === 0
          ? 'Nenhuma votação com estes filtros.'
          : `${plural(pagina.total, 'votação', 'votações')}${temFiltro(filtros) ? ' com estes filtros' : ''}.`}
        {escondidas > 0
          ? ` ${plural(escondidas, 'pedido ou procedimento fica', 'pedidos e procedimentos ficam')} de fora (urgência, adiamento, retirada de pauta, redação final).`
          : null}
      </ContagemStatus>

      {pagina.itens.length === 0 && pagina.total > 0 ? (
        <p className="vazio">
          Esta página não existe mais. <Link href={caminhoDoCongresso({ ...filtrosValidos, pagina: 1 })}>Voltar à primeira</Link>
        </p>
      ) : (
        <ListaDeVotacoes votacoes={pagina.itens} />
      )}

      <Paginacao pagina={filtros.pagina} paginas={paginas} caminho={(p) => caminhoDoCongresso({ ...filtrosValidos, pagina: p })} />

      <p className="nota-fonte">
        Tipo e temas saem de regras de texto, as mesmas para todas as votações. <Link href="/sobre#classificacao">Veja as regras</Link>.
        Na votação simbólica, a fonte oficial não registra o voto de cada parlamentar.
      </p>
    </>
  );
}
