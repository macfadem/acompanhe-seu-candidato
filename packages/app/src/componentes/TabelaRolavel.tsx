import type { ReactNode } from 'react';

interface Props {
  rotulo: string;
  children: ReactNode;
}

/**
 * Contêiner com rolagem horizontal focável por teclado para tabelas largas,
 * sem duplicar landmarks de região das seções ao redor.
 */
export function TabelaRolavel({ rotulo, children }: Props) {
  return (
    <div className="rolagem" tabIndex={0} role="group" aria-label={rotulo}>
      {children}
    </div>
  );
}
