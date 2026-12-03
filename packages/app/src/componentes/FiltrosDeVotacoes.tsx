import Link from 'next/link';
import { ROTULO_CASA } from '@/apresentacao/rotulos';
import { OUTROS_ASSUNTOS, TEMAS, temFiltro, type FiltrosDoCongresso } from '@/apresentacao/votacoes';

/** Formulário GET: funciona sem JavaScript e o endereço guarda os filtros (dá para compartilhar). */
export function FiltrosDeVotacoes({ filtros }: { filtros: FiltrosDoCongresso }) {
  return (
    <form className="filtros-votacoes" method="get" action="/congresso" role="search" aria-label="Filtrar votações">
      <p className="campo campo-largo">
        <label htmlFor="filtro-busca">Buscar</label>
        <input
          id="filtro-busca"
          type="search"
          name="q"
          defaultValue={filtros.busca}
          maxLength={80}
          placeholder="Número ou palavra, ex.: PL 2338, escola"
        />
      </p>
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
        {temFiltro(filtros) ? <Link href="/congresso">Limpar filtros</Link> : null}
      </p>
    </form>
  );
}
