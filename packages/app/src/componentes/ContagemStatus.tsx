import type { ReactNode } from 'react';

/** Resumo curto de contagem de resultados anunciado como mensagem de status. */
export function ContagemStatus({ children }: { children: ReactNode }) {
  return (
    <p className="contagem" role="status">
      {children}
    </p>
  );
}
