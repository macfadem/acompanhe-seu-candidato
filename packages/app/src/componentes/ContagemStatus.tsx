import type { ReactNode } from 'react';

/** Resumo curto de contagem ou aviso dinâmico anunciado como mensagem de status. */
export function ContagemStatus({
  children,
  acao,
  className = 'contagem',
}: {
  children: ReactNode;
  acao?: ReactNode;
  className?: string;
}) {
  if (!acao) {
    return (
      <p className={className} role="status">
        {children}
      </p>
    );
  }

  return (
    <p className={className}>
      <span role="status">{children}</span> {acao}
    </p>
  );
}
