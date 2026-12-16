import { coletarCamara, ORIGEM_CAMARA } from './camara.js';
import { validarData } from './datas.js';
import { type ClienteHttp, criarCliente } from './http.js';
import { juntarColetas, ordenarColeta } from './juntar.js';
import { coletarSenado, ORIGEM_SENADO } from './senado.js';
import type { Casa, Coleta } from './tipos.js';

export const ORIGENS_OFICIAIS = [ORIGEM_CAMARA, ORIGEM_SENADO] as const;

export interface OpcoesColeta {
  de: string;
  ate: string;
  casas?: readonly Casa[];
  /** Requisições simultâneas na Câmara (padrão 3; mais que isso gera HTTP 429). */
  concorrencia?: number;
  cliente?: ClienteHttp;
}

/** Coleta votações nominais de plenário da Câmara e/ou do Senado no intervalo. */
export async function coletar(opcoes: OpcoesColeta): Promise<Coleta> {
  const {
    de,
    ate,
    casas = ['camara', 'senado'],
    concorrencia = 3,
    cliente = criarCliente({ origensPermitidas: ORIGENS_OFICIAIS }),
  } = opcoes;
  validarData(de);
  validarData(ate);
  const tarefas: Array<Promise<Coleta>> = [];
  if (casas.includes('camara')) tarefas.push(coletarCamara(cliente, de, ate, concorrencia));
  if (casas.includes('senado')) tarefas.push(coletarSenado(cliente, de, ate, concorrencia));
  const partes = await Promise.all(tarefas);
  return ordenarColeta(juntarColetas(...partes));
}
