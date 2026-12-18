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
import { configuracaoDoSupabase, criarFonteDoSupabase, ehErroForaDeEscopoDeRequisicao } from './supabase';

export { ehErroForaDeEscopoDeRequisicao };

type Ambiente = Readonly<Record<string, string | undefined>>;

const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '[::1]']);

function validadeDeTesteLocal(url: string, ambiente: Ambiente): number | undefined {
  const bruto = ambiente.SUPABASE_CACHE_TTL_MS?.trim();
  if (!bruto) return undefined;
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return undefined;
  }
  if (!HOSTS_LOCAIS.has(hostname)) return undefined;
  const valor = Number(bruto);
  return Number.isInteger(valor) && valor > 0 ? valor : undefined;
}

export function agendarComAfter(
  tarefa: () => Promise<void>,
  agendar: (tarefa: () => Promise<void>) => void = after,
): void {
  try {
    agendar(tarefa);
  } catch (erro) {
    if (!ehErroForaDeEscopoDeRequisicao(erro)) {
      console.error('Next.js after(): falha inesperada ao agendar tarefa em segundo plano:', erro);
    }
    // Fora do escopo de requisição do Next.js (ex.: testes ou scripts), a tarefa segue em memória.
  }
}

/** Uma fonte por processo: o arquivo é lido e validado uma vez (reinicie o servidor ao trocá-lo). */
let memoria: { chave: string; fonte: FonteDeDados } | undefined;

export function fonteDeDados(ambiente: Ambiente = process.env): FonteDeDados {
  const caminho = ambiente.DADOS_ARQUIVO?.trim() || null;
  const supabase = caminho ? null : configuracaoDoSupabase(ambiente);
  const validadeEmMs = supabase ? validadeDeTesteLocal(supabase.url, ambiente) : undefined;
  const chave = caminho ?? (supabase ? `supabase:${supabase.url}:${validadeEmMs ?? ''}` : '(exemplo)');
  if (memoria?.chave === chave) return memoria.fonte;
  const fonte = caminho
    ? fonteDoArquivo(caminho)
    : supabase
      ? criarFonteDoSupabase(supabase, {
          agendarEmSegundoPlano: agendarComAfter,
          ...(validadeEmMs !== undefined ? { validadeEmMs } : {}),
        })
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
