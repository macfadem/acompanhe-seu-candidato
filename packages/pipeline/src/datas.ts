import { hojeEmBrasilia, validarData } from '@acompanhe/dominio';

export { hojeEmBrasilia, validarData };

function paraDate(data: string): Date {
  validarData(data);
  return new Date(`${data}T00:00:00Z`);
}

function paraTexto(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function somarDias(data: string, dias: number): string {
  const d = paraDate(data);
  d.setUTCDate(d.getUTCDate() + dias);
  return paraTexto(d);
}

/**
 * Quebra [de, ate] em janelas que nunca atravessam um mês.
 * A API da Câmara aceita no máximo 3 meses por consulta; janelas mensais ficam bem abaixo disso.
 */
export function janelasMensais(de: string, ate: string): Array<{ de: string; ate: string }> {
  const inicio = paraDate(de);
  const fim = paraDate(ate);
  if (inicio > fim) throw new Error(`Intervalo invertido: ${de} é depois de ${ate}`);
  const janelas: Array<{ de: string; ate: string }> = [];
  let cursor = inicio;
  while (cursor <= fim) {
    const fimDoMes = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0));
    const fimJanela = fimDoMes < fim ? fimDoMes : fim;
    janelas.push({ de: paraTexto(cursor), ate: paraTexto(fimJanela) });
    cursor = new Date(fimJanela);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return janelas;
}
