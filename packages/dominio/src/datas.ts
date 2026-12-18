const FORMATO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Aceita só AAAA-MM-DD de uma data que existe (rejeita 2026-02-30). */
export function validarData(data: string): void {
  const m = FORMATO.exec(data);
  if (!m) throw new Error(`Data inválida: "${data}" (use AAAA-MM-DD)`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== data) throw new Error(`Data inexistente: "${data}"`);
}

/** Data de hoje no horário de Brasília, que é o fuso das datas nas duas casas. */
export function hojeEmBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
}
