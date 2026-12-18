import Link from 'next/link';
import { ROTULO_CASA } from '@/apresentacao/rotulos';
import {
  MINIMO_DA_BUSCA_DE_VOTACOES,
  OUTROS_ASSUNTOS,
  TEMAS,
  temFiltro,
  type FiltrosDoCongresso,
} from '@/apresentacao/votacoes';

interface Props {
  filtros: FiltrosDoCongresso;
  erroBusca?: string;
}

/** Formulário GET: funciona sem JavaScript e o endereço guarda os filtros (dá para compartilhar). */
export function FiltrosDeVotacoes({ filtros, erroBusca }: Props) {
  const idDica = 'filtro-busca-dica';
  const idErro = 'filtro-busca-erro';
  const descritoPor = erroBusca ? `${idErro} ${idDica}` : idDica;

  return (
    <form className="filtros-votacoes" method="get" action="/congresso" role="search" aria-label="Filtrar votações" noValidate>
      <div className="campo campo-largo">
        <label htmlFor="filtro-busca">Buscar</label>
        <input
          id="filtro-busca"
          type="search"
          name="q"
          defaultValue={filtros.busca}
          minLength={MINIMO_DA_BUSCA_DE_VOTACOES}
          maxLength={80}
          placeholder="Ex.: PL 2338 ou escola"
          aria-describedby={descritoPor}
          aria-invalid={erroBusca ? true : undefined}
        />
        <p id={idDica} className="busca-dica">
          Digite pelo menos {MINIMO_DA_BUSCA_DE_VOTACOES} letras ou números para buscar.
        </p>
        {erroBusca ? (
          <p id={idErro} className="busca-erro" role="alert">
            <strong>Erro:</strong> {erroBusca}
          </p>
        ) : null}
      </div>
      <p className="campo">
        <label htmlFor="filtro-casa">Casa</label>
        <select id="filtro-casa" name="casa" defaultValue={filtros.casa ?? ''}>
          <option value="">Câmara e Senado</option>
          <option value="camara">Só a {ROTULO_CASA.camara}</option>
          <option value="senado">Só o {ROTULO_CASA.senado}</option>
        </select>
      </p>
      <p className="campo">
        <label htmlFor="filtro-tema">Tema</label>
        <select id="filtro-tema" name="tema" defaultValue={filtros.tema ?? ''}>
          <option value="">Todos os temas</option>
          {TEMAS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
          <option value={OUTROS_ASSUNTOS}>Outros assuntos</option>
        </select>
      </p>
      <p className="campo">
        <label htmlFor="filtro-mostrar">O que mostrar</label>
        <select id="filtro-mostrar" name="mostrar" defaultValue={filtros.mostrar === 'tudo' ? 'tudo' : ''}>
          <option value="">Decisões e autoridades</option>
          <option value="tudo">Tudo, com pedidos e procedimentos</option>
        </select>
      </p>
      <p className="campo-acoes">
        <button type="submit" className="botao">
          Filtrar
        </button>
        {temFiltro(filtros) || filtros.busca !== '' ? <Link href="/congresso">Limpar filtros</Link> : null}
      </p>
    </form>
  );
}
