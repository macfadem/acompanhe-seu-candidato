/** Formato canônico do código de candidato do TSE (`SQ_CANDIDATO`): 1 a 20 dígitos. */
export const SQ_CANDIDATO_REGEX = /^\d{1,20}$/;

/** True se o texto é um `SQ_CANDIDATO` válido (1 a 20 dígitos numéricos). */
export function sqCandidatoValido(sq: string): boolean {
  return SQ_CANDIDATO_REGEX.test(sq);
}
