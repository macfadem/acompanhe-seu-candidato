/**
 * Escolhe de onde o site lê, nesta ordem:
 *  1. `DADOS_ARQUIVO`: um arquivo gerado por `npm run votacoes` (desenvolvimento);
 *  2. `SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY`: o banco, só com a chave publicável;
 *  3. sem nada: os dados de exemplo (fictícios).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after } from 'next/server';
import { criarFonteDaColeta, lerColeta } from './coleta';
import { coletaDeExemplo } from './exemplo';
import type { FonteDeDados } from './modelo';
import { configuracaoDoSupabase, criarFonteDoSupabase } from './supabase';

type Ambiente = Readonly<Record<string, string | undefined>>;

function agendarComAfter(tarefa: () => Promise<void>): void {
  try {
    after(tarefa);
  } catch {
    // Fora do escopo de requisição do Next.js (ex.: testes ou scripts), a tarefa segue em memória.
  }
}

/** Uma fonte por processo: o arquivo é lido e validado uma vez (reinicie o servidor ao trocá-lo). */
let memoria: { chave: string; fonte: FonteDeDados } | undefined;

export function fonteDeDados(ambiente: Ambiente = process.env): FonteDeDados {
  const caminho = ambiente.DADOS_ARQUIVO?.trim() || null;
  const supabase = caminho ? null : configuracaoDoSupabase(ambiente);
  const chave = caminho ?? (supabase ? `supabase:${supabase.url}` : '(exemplo)');
  if (memoria?.chave === chave) return memoria.fonte;
  const fonte = caminho
    ? fonteDoArquivo(caminho)
    : supabase
      ? criarFonteDoSupabase(supabase, { agendarEmSegundoPlano: agendarComAfter })
      : fonteDeExemplo();
  memoria = { chave, fonte };
  return fonte;
}

export function fonteDeExemplo(): FonteDeDados {
  return criarFonteDaColeta(lerColeta(coletaDeExemplo(), 'os dados de exemplo'), { tipo: 'exemplo' });
}

export function fonteDoArquivo(caminho: string): FonteDeDados {
  const absoluto = resolve(caminho);
  let texto: string;
  try {
    texto = readFileSync(absoluto, 'utf8');
  } catch (erro) {
    const codigo = erro instanceof Error && 'code' in erro ? String(erro.code) : String(erro);
    throw new Error(`DADOS_ARQUIVO: não foi possível ler ${absoluto} (${codigo})`, { cause: erro });
  }
  let conteudo: unknown;
  try {
    conteudo = JSON.parse(texto);
  } catch (erro) {
    throw new Error(`DADOS_ARQUIVO: ${absoluto} não é um JSON válido`, { cause: erro });
  }
  const coleta = lerColeta(conteudo, absoluto);
  return criarFonteDaColeta(coleta, {
    tipo: 'arquivo',
    caminho: absoluto,
    geradoEm: coleta.geradoEm ?? null,
    intervalo: coleta.intervalo ?? null,
  });
}
