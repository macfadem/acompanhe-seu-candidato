import type { ReactNode } from 'react';

type Props =
  | { tituloId: string; rotulo?: never; children: ReactNode }
  | { rotulo: string; tituloId?: never; children: ReactNode };

/**
 * Contêiner com rolagem horizontal focável por teclado para tabelas largas,
 * sem duplicar landmarks de região das seções ao redor.
 */
export function TabelaRolavel({ tituloId, rotulo, children }: Props) {
  return (
    <div className="rolagem" tabIndex={0} role="group" aria-labelledby={tituloId} aria-label={rotulo}>
      {children}
    </div>
  );
}
