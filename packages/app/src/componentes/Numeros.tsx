import type { ReactNode } from 'react';
import { CATEGORIAS_VOTO } from '@acompanhe/pipeline/tipos';
import { ROTULO_VOTO } from '@/apresentacao/rotulos';
import type { Resumo } from '@/apresentacao/registros';

export interface ItemDeNumero {
  chave?: string;
  rotulo: string;
  valor: ReactNode;
  largo?: boolean;
}

/** Grade de números em lista de definição válida (`<dt>` antes de `<dd>`, invertidos visualmente no CSS). */
export function GradeDeNumeros({ itens }: { itens: readonly ItemDeNumero[] }) {
  if (itens.length === 0) return null;
  return (
    <dl className="numeros">
      {itens.map((item) => (
        <div key={item.chave ?? item.rotulo} className={item.largo ? 'numero numero-largo' : 'numero'}>
          <dt>{item.rotulo}</dt>
          <dd>{item.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Os números do período: só contagens do que a fonte registra, na ordem do modelo de dados. */
export function Numeros({ resumo }: { resumo: Resumo }) {
  const categorias = CATEGORIAS_VOTO.filter((c) => resumo.porCategoria[c] > 0);
  const itens: ItemDeNumero[] = [
    {
      chave: 'total',
      rotulo: 'votações nominais da casa com registro deste parlamentar',
      valor: (
        <>
          {resumo.comRegistro} <span>de {resumo.votacoes}</span>
        </>
      ),
      largo: true,
    },
    ...categorias.map((c) => ({
      chave: c,
      rotulo: ROTULO_VOTO[c],
      valor: resumo.porCategoria[c],
    })),
  ];
  return <GradeDeNumeros itens={itens} />;
}
