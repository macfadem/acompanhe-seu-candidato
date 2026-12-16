/**
 * Leitor de CSV no formato dos arquivos do TSE: separador ";", campos de texto entre
 * aspas (aspas internas duplicadas: ""), números sem aspas, linhas com \r\n ou \n.
 * Sem dependência externa; o arquivo inteiro (≈ 12 MB) cabe na memória.
 */

/** Decodifica bytes Latin-1 (ISO-8859-1), a codificação dos arquivos do TSE. */
export function decodificarLatin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
}

/** Percorre as linhas do CSV (cada uma como lista de campos). Lança erro em aspas não fechadas. */
export function* linhasCsv(texto: string, separador = ';'): Generator<string[]> {
  const tamanho = texto.length;
  const codSeparador = separador.length === 1 ? separador.charCodeAt(0) : -1;
  let linha: string[] = [];
  let numeroLinha = 1;
  let proxNl = texto.indexOf('\n');
  let i = 0;

  while (i < tamanho) {
    let campo: string;
    if (texto.charCodeAt(i) === 34) {
      let inicio = i + 1;
      let fim = texto.indexOf('"', inicio);
      if (fim === -1) {
        while (proxNl !== -1) {
          numeroLinha++;
          proxNl = texto.indexOf('\n', proxNl + 1);
        }
        throw new Error(`CSV: aspas não fechadas a partir da linha ${numeroLinha}`);
      }
      if (texto.charCodeAt(fim + 1) !== 34) {
        while (proxNl !== -1 && proxNl < fim) {
          numeroLinha++;
          proxNl = texto.indexOf('\n', proxNl + 1);
        }
        campo = texto.slice(inicio, fim);
        i = fim + 1;
      } else {
        campo = '';
        while (true) {
          while (proxNl !== -1 && proxNl < fim) {
            numeroLinha++;
            proxNl = texto.indexOf('\n', proxNl + 1);
          }
          if (texto.charCodeAt(fim + 1) === 34) {
            campo += texto.slice(inicio, fim + 1);
            inicio = fim + 2;
            fim = texto.indexOf('"', inicio);
            if (fim === -1) {
              while (proxNl !== -1) {
                numeroLinha++;
                proxNl = texto.indexOf('\n', proxNl + 1);
              }
              throw new Error(`CSV: aspas não fechadas a partir da linha ${numeroLinha}`);
            }
          } else {
            campo += texto.slice(inicio, fim);
            i = fim + 1;
            break;
          }
        }
      }
      // Caracteres literais após a aspa de fechamento (antes de separador ou quebra de linha).
      if (i < tamanho) {
        const prox = texto.charCodeAt(i);
        if (prox !== codSeparador && prox !== 10 && prox !== 13) {
          const restoInicio = i;
          i++;
          while (i < tamanho) {
            const c = texto.charCodeAt(i);
            if (c === codSeparador || c === 10 || c === 13) break;
            i++;
          }
          campo += texto.slice(restoInicio, i);
        }
      }
    } else {
      const inicio = i;
      while (i < tamanho) {
        const c = texto.charCodeAt(i);
        if (c === codSeparador || c === 10 || c === 13) break;
        i++;
      }
      campo = texto.slice(inicio, i);
    }

    if (i < tamanho) {
      const c = texto.charCodeAt(i);
      if (c === codSeparador) {
        linha.push(campo);
        i++;
        if (i === tamanho) {
          linha.push('');
          yield linha;
          return;
        }
        continue;
      }
      if (c === 13 && texto.charCodeAt(i + 1) === 10) i += 2;
      else i++;
      if (proxNl !== -1 && proxNl < i) proxNl = texto.indexOf('\n', i);
      linha.push(campo);
      if (!(linha.length === 1 && linha[0] === '')) yield linha; // ignora linhas vazias
      linha = [];
      numeroLinha++;
    } else if (campo !== '' || linha.length > 0) {
      linha.push(campo);
      yield linha;
    }
  }
}
