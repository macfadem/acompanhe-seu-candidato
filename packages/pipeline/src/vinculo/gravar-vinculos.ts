import { type ConexaoSql, emLotes, TAMANHO_LOTE_PADRAO, type TipoColunaPg } from '../gravar.js';
import type { LinhaVinculoParlamentar } from '../linhas.js';
import { emTransacao } from '../transacao.js';
import type { Vinculo } from './casar.js';

const COLUNAS_VINCULO_PARLAMENTAR: Record<keyof LinhaVinculoParlamentar, TipoColunaPg> = {
  sq_candidato: 'text',
  parlamentar_id: 'text',
  casa: 'text',
  metodo: 'text',
};

/**
 * Substitui os vínculos dos candidatos do ano numa transação (tudo ou nada). As listas
 * oficiais já foram conferidas antes (tamanho mínimo), então uma resposta incompleta
 * nunca chega aqui para apagar vínculos.
 */
export async function gravarVinculos(
  db: ConexaoSql,
  ano: number,
  vinculos: readonly Vinculo[],
  opcoes: { tamanhoLote?: number } = {},
): Promise<{ antes: number; depois: number }> {
  return emTransacao(db, async () => {
    const { rows } = await db.query(
      `delete from public.vinculo_parlamentar
        where sq_candidato in (select sq_candidato from public.candidato_tse where ano = $1)
        returning sq_candidato`,
      [ano],
    );
    const linhas: LinhaVinculoParlamentar[] = vinculos.map((v) => ({
      sq_candidato: v.sqCandidato,
      parlamentar_id: v.parlamentarId,
      casa: v.casa,
      metodo: v.metodo,
    }));
    await emLotes(db, 'vinculo_parlamentar', COLUNAS_VINCULO_PARLAMENTAR, linhas, '', opcoes.tamanhoLote ?? TAMANHO_LOTE_PADRAO);
    return { antes: rows.length, depois: linhas.length };
  });
}
