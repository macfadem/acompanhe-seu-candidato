import { normalizarTexto, semAcentos } from '@acompanhe/dominio';

export { normalizarTexto, semAcentos };

/** Forma canônica para comparar rótulos das APIs: sem acento, minúsculas e espaços simples. */
export const chave = normalizarTexto;
