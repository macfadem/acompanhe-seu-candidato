import Link from 'next/link';
import type { Votacao } from '@/fontes/modelo';
import { caminhoDoCongresso, nomeDoTema, ROTULO_TIPO, temasDaVotacao, tipoDaVotacao } from '@/apresentacao/votacoes';

interface Props {
  votacao: Pick<Votacao, 'descricao' | 'proposicao'>;
  /** Nas listas, "Decide a proposta" é o caso comum e fica de fora para não poluir. */
  mostrarDecisao?: boolean;
}

/**
 * O tipo da votação e os temas da proposição, pelas mesmas regras para todas as votações.
 * Cada tema leva à lista do Congresso filtrada por ele.
 */
export function Etiquetas({ votacao, mostrarDecisao = false }: Props) {
  const tipo = tipoDaVotacao(votacao);
  const temas = temasDaVotacao(votacao);
  const comTipo = mostrarDecisao || tipo !== 'decisao';
  if (!comTipo && temas.length === 0) return null;
  return (
    <ul className="etiquetas" aria-label="Tipo e temas da votação">
      {comTipo ? <li className="etiqueta etiqueta-tipo">{ROTULO_TIPO[tipo]}</li> : null}
      {temas.map((tema) => (
        <li key={tema} className="etiqueta">
          <Link href={caminhoDoCongresso({ tema })} prefetch={false}>
            {nomeDoTema(tema)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
