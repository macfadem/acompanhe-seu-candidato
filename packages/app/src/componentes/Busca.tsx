import { useId } from 'react';
import { MINIMO_DA_BUSCA } from '@/apresentacao/busca';

interface Props {
  acao: string;
  valor?: string;
  rotulo: string;
  erro?: string;
  /** Campos escondidos que acompanham a busca (por exemplo, quem já está na comparação). */
  manter?: readonly { nome: string; valor: string }[];
}

/** Formulário GET: a busca funciona sem JavaScript e o resultado tem endereço próprio. */
export function Busca({ acao, valor = '', rotulo, erro, manter = [] }: Props) {
  const idCampo = useId();
  const idDica = `${idCampo}-dica`;
  const idErro = `${idCampo}-erro`;
  const descritoPor = erro ? `${idErro} ${idDica}` : idDica;

  return (
    <form action={acao} method="get" role="search" className="busca" noValidate>
      {manter.map((campo) => (
        <input key={`${campo.nome}-${campo.valor}`} type="hidden" name={campo.nome} value={campo.valor} />
      ))}
      <label htmlFor={idCampo}>{rotulo}</label>
      <div className="busca-linha">
        <input
          id={idCampo}
          name="q"
          type="search"
          defaultValue={valor}
          placeholder="Nome, partido ou estado"
          autoComplete="off"
          enterKeyHint="search"
          minLength={MINIMO_DA_BUSCA}
          required
          aria-describedby={descritoPor}
          aria-invalid={erro ? true : undefined}
        />
        <button type="submit">Buscar</button>
      </div>
      <p id={idDica} className="busca-dica">
        Digite pelo menos {MINIMO_DA_BUSCA} caracteres.
      </p>
      {erro ? (
        <p id={idErro} className="busca-erro" role="alert">
          <strong>Erro:</strong> {erro}
        </p>
      ) : null}
    </form>
  );
}
