import Link from 'next/link';
import type { Votacao } from '@/fontes/modelo';
import { caminhoDaVotacao, formatarData, formatarPlacar } from '@/apresentacao/formatos';
import { ROTULO_RESULTADO } from '@/apresentacao/rotulos';
import { formaDaVotacao, horaDaVotacao, ROTULO_TIPO, tipoDaVotacao } from '@/apresentacao/votacoes';

interface Props {
  atual: Pick<Votacao, 'id'>;
  votacoes: readonly Votacao[];
}

/** Todas as votações da mesma proposição na mesma casa, da mais antiga para a mais recente. */
export function VotacoesDaProposicao({ atual, votacoes }: Props) {
  return (
    <ol className="linha-do-tempo">
      {votacoes.map((v) => {
        const ehAtual = v.id === atual.id;
        const hora = horaDaVotacao(v);
        const forma = formaDaVotacao(v);
        const texto = (
          <>
            <span className="linha-do-tempo-quando">
              <time dateTime={v.data}>{formatarData(v.data)}</time>
              {hora ? `, ${hora}` : null} · {ROTULO_TIPO[tipoDaVotacao(v)]}
            </span>
            <span className="linha-do-tempo-o-que">{v.descricao}</span>
            <span className="linha-do-tempo-resultado">
              {ROTULO_RESULTADO[v.resultado]}
              {v.placar ? `: ${formatarPlacar(v.placar)}` : null}
              {forma ? ` (${forma})` : null}
            </span>
          </>
        );
        return (
          <li key={v.id} className={ehAtual ? 'linha-do-tempo-atual' : undefined}>
            {ehAtual ? (
              <div aria-current="page">
                {texto}
                <span className="linha-do-tempo-marca">Esta votação</span>
              </div>
            ) : (
              <Link href={caminhoDaVotacao(v)} prefetch={false}>
                {texto}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}
