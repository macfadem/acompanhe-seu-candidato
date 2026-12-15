import type { Votacao, VotoComParlamentar } from '@/fontes/modelo';
import { colunasDaVotacao, ROTULO_COLUNA, votosPorPartido } from '@/apresentacao/votacoes';
import { TabelaRolavel } from '@/componentes/TabelaRolavel';

interface Props {
  votacao: Pick<Votacao, 'secreta'>;
  votos: readonly VotoComParlamentar[];
}

/**
 * Quantos de cada partido votaram de cada jeito, com o partido de cada parlamentar na data da
 * votação. Só contagens do registro oficial: sem cor de partido, sem "a favor" ou "contra" do site.
 */
export function VotosPorPartido({ votacao, votos }: Props) {
  const linhas = votosPorPartido(votos);
  if (linhas.length === 0) return null;
  const colunas = colunasDaVotacao(votacao);
  return (
    <TabelaRolavel rotulo="Registros de cada partido nesta votação">
      <table className="tabela tabela-compacta">
        <caption className="sr-only">Registros de cada partido nesta votação</caption>
        <thead>
          <tr>
            <th scope="col">Partido</th>
            {colunas.map((c) => (
              <th key={c} scope="col">
                {ROTULO_COLUNA[c]}
              </th>
            ))}
            <th scope="col" className="coluna-total">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha) => (
            <tr key={linha.partido}>
              <th scope="row">{linha.partido}</th>
              {colunas.map((c) => (
                <td key={c}>{linha[c]}</td>
              ))}
              <td className="coluna-total">{linha.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TabelaRolavel>
  );
}
