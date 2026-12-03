import Link from 'next/link';

interface Props {
  pagina: number;
  paginas: number;
  /** Endereço de cada página, com os filtros de agora. */
  caminho: (pagina: number) => string;
}

/** Anterior e próxima, com "página X de Y". Some quando há uma página só. */
export function Paginacao({ pagina, paginas, caminho }: Props) {
  if (paginas <= 1) return null;
  return (
    <nav className="paginacao" aria-label="Páginas">
      {pagina > 1 ? (
        <Link href={caminho(pagina - 1)} rel="prev">
          ← Mais recentes
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      <span className="paginacao-onde">
        Página {pagina} de {paginas}
      </span>
      {pagina < paginas ? (
        <Link href={caminho(pagina + 1)} rel="next">
          Mais antigas →
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
    </nav>
  );
}
