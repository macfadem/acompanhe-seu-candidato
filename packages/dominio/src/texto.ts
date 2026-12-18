/** Remove acentos (decomposição NFD + remoção das marcas diacríticas combinantes U+0300–U+036F). */
export function semAcentos(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Forma canônica para comparar textos em português: sem acento, minúsculas e espaços simples. */
export function normalizarTexto(texto: string): string {
  return semAcentos(texto).toLowerCase().replace(/\s+/g, ' ').trim();
}
