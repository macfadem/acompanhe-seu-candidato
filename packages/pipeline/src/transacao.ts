import type { ConexaoSql } from './gravar.js';

/**
 * Executa `acao` dentro de uma transação (`begin`/`commit`). Se algo falhar,
 * tenta `rollback` dentro de um `try/catch` próprio para nunca esconder o erro original.
 */
export async function emTransacao<T>(db: ConexaoSql, acao: () => Promise<T>): Promise<T> {
  await db.query('begin');
  try {
    const resultado = await acao();
    await db.query('commit');
    return resultado;
  } catch (erro) {
    try {
      await db.query('rollback');
    } catch (erroRollback) {
      console.error(
        `Falha ao desfazer transação (rollback): ${erroRollback instanceof Error ? erroRollback.message : erroRollback}`,
      );
    }
    throw erro;
  }
}
