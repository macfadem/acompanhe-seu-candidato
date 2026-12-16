import Link from 'next/link';
import type { Votacao } from '@/fontes/modelo';
import { caminhoDaVotacao, formatarData, formatarPlacar, tituloDaVotacao } from '@/apresentacao/formatos';
import { ROTULO_CASA, ROTULO_RESULTADO } from '@/apresentacao/rotulos';
import { diaDaSemana, formaDaVotacao, horaDaVotacao } from '@/apresentacao/votacoes';
import { Etiquetas } from './Etiquetas';

/** Votações agrupadas por dia, na ordem recebida (mais recentes primeiro). */
export function ListaDeVotacoes({ votacoes }: { votacoes: readonly Votacao[] }) {
  const dias: { data: string; itens: Votacao[] }[] = [];
  for (const v of votacoes) {
    const ultimo = dias.at(-1);
    if (ultimo?.data === v.data) ultimo.itens.push(v);
    else dias.push({ data: v.data, itens: [v] });
  }

  return (
    <div className="pauta">
      {dias.map(({ data, itens }) => (
        <section key={data} aria-labelledby={`dia-${data}`}>
          <h2 id={`dia-${data}`}>
            <time dateTime={data}>{formatarData(data)}</time> <span className="pauta-dia">{diaDaSemana(data)}</span>
          </h2>
          <ul>
            {itens.map((v) => {
              const hora = horaDaVotacao(v);
              const forma = formaDaVotacao(v);
              const titulo = tituloDaVotacao(v);
              return (
                <li key={v.id}>
                  <p className="pauta-casa">
                    {ROTULO_CASA[v.casa]}
                    {hora ? `, ${hora}` : null}
                  </p>
                  <Etiquetas votacao={v} />
                  <Link href={caminhoDaVotacao(v)} prefetch={false} className="pauta-titulo">
                    {titulo}
                  </Link>
                  {v.proposicao?.ementa ? <p>{v.proposicao.ementa}</p> : null}
                  {v.proposicao && v.descricao !== titulo ? <p className="pauta-votado">Em votação: {v.descricao}</p> : null}
                  <p className="pauta-resultado">
                    {ROTULO_RESULTADO[v.resultado]}
                    {v.placar ? `: ${formatarPlacar(v.placar)}` : null}
                    {forma ? ` (${forma})` : null}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
