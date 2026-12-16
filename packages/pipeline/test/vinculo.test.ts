import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ClienteHttpTexto, ErroHttp } from '../src/http.js';
import { lerCandidatos } from '../src/tse/candidatos.js';
import { decodificarLatin1 } from '../src/tse/csv.js';
import { gravarCandidatos } from '../src/tse/gravar-candidatos.js';
import { ErroFormato, validar } from '../src/validar.js';
import { ArquivoManuais, casar, normalizarNome } from '../src/vinculo/casar.js';
import { gravarVinculos } from '../src/vinculo/gravar-vinculos.js';
import {
  CAMARA_API,
  CAMARA_CSV_DEPUTADOS,
  listaCamara,
  listaSenado,
  nomesCivisCamara,
  type ParlamentarLista,
  SENADO_LISTA_ATUAL,
} from '../src/vinculo/listas.js';
import { contarPorCargo, fontesVinculo, resumoVinculos } from '../src/vinculo/resumo.js';
import { formatarFaixaLegislaturas, resolverOpcoesLegislaturas } from '../src/vinculo-cli.js';
import { clienteFalso } from './apoio.js';
import { bancoEmMemoria, contar } from './banco-apoio.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const candidatos = lerCandidatos(
  decodificarLatin1(readFileSync(path.join(AQUI, 'fixtures', 'tse-consulta-cand-2026-sintetico.csv'))),
).candidatos;
const sq = (nomeUrna: string) => candidatos.find((c) => c.nomeUrna === nomeUrna)!.sqCandidato;

// Formatos reais das listas (conferidos no GitHub Actions em 07/10/2026); pessoas fictícias.
const urlDeputados = (leg: number, pagina?: number) =>
  `${CAMARA_API}/deputados?idLegislatura=${leg}&itens=100&ordem=ASC&ordenarPor=nome${pagina ? `&pagina=${pagina}` : ''}`;
const deputado = (id: number, nome: string, siglaUf: string, siglaPartido: string, idLegislatura: number) => ({
  id,
  uri: `${CAMARA_API}/deputados/${id}`,
  nome,
  siglaPartido,
  uriPartido: '',
  siglaUf,
  idLegislatura,
  urlFoto: '',
  email: null,
});
const CSV_DEPUTADOS = [
  'uri;nome;idLegislaturaInicial;idLegislaturaFinal;nomeCivil;cpf;siglaSexo;urlRedeSocial;urlWebsite;dataNascimento;dataFalecimento;ufNascimento;municipioNascimento',
  `${CAMARA_API}/deputados/1001;Ana da Saúde;56;57;ANA FICTICIA DE SOUZA;11111111111;F;;;1980-01-01;;MG;Belo Horizonte`,
  `${CAMARA_API}/deputados/1002;Bruno do Povo;57;57;"BRUNO EXEMPLO DA SILVA JÚNIOR";22222222222;M;;;1975-05-05;;MG;Contagem`,
  `${CAMARA_API}/deputados/1003;Daniel;57;57;DANIEL DE TAL;33333333333;M;;;1970-02-02;;SP;São Paulo`,
  `${CAMARA_API}/deputados/1004;Fernando Exemplar;55;57;FERNANDO EXEMPLAR;44444444444;M;;;1965-03-03;;MG;Uberaba`,
  `${CAMARA_API}/deputados/900;Antigo;55;55;OUTRA PESSOA;55555555555;M;;;1950-01-01;;RJ;Rio`,
].join('\r\n');

function clienteListas(): ClienteHttpTexto {
  const json = clienteFalso({
    [urlDeputados(57)]: {
      dados: [deputado(1001, 'Ana da Saúde', 'MG', 'PXA', 57), deputado(1002, 'Bruno do Povo', 'MG', 'PXB', 57)],
      links: [{ rel: 'next', href: urlDeputados(57, 2) }],
    },
    [urlDeputados(57, 2)]: {
      dados: [deputado(1003, 'Daniel', 'SP', 'PXA', 57), deputado(1004, 'Fernando Exemplar', 'MG', 'PXA', 57)],
      links: [{ rel: 'self', href: urlDeputados(57, 2) }],
    },
    // Na legislatura anterior a UF era outra: vale a mais recente.
    [urlDeputados(56)]: { dados: [deputado(1001, 'Ana da Saúde', 'RJ', 'PXZ', 56), deputado(900, 'Antigo', 'RJ', 'PXA', 56)], links: [] },
    [SENADO_LISTA_ATUAL]: {
      ListaParlamentarEmExercicio: {
        Parlamentares: {
          Parlamentar: [
            {
              IdentificacaoParlamentar: {
                CodigoParlamentar: '5001',
                NomeParlamentar: 'Gabi',
                NomeCompletoParlamentar: 'Gabriela Modelo',
                SiglaPartidoParlamentar: 'PXC',
                UfParlamentar: 'SP',
                EmailParlamentar: 'x@senado.leg.br',
              },
              Mandato: {},
            },
            {
              IdentificacaoParlamentar: { CodigoParlamentar: '5002', NomeParlamentar: 'Outro', NomeCompletoParlamentar: 'Outro Senador', UfParlamentar: 'MG' },
            },
          ],
        },
      },
    },
  });
  return {
    ...json,
    async getTexto(url) {
      if (url !== CAMARA_CSV_DEPUTADOS) throw new Error(`URL não prevista: ${url}`);
      return `﻿${CSV_DEPUTADOS}`;
    },
  };
}

async function listas(): Promise<ParlamentarLista[]> {
  const cliente = clienteListas();
  return [
    ...(await listaCamara(cliente, { legislaturas: [56, 57], atual: 57, minimoNaAtual: 4 })),
    ...(await listaSenado(cliente, { minimo: 2 })),
  ];
}

describe('listas oficiais', () => {
  it('Câmara: pagina, fica com a legislatura mais recente e pega só o nome civil do CSV', async () => {
    const camara = await listaCamara(clienteListas(), { legislaturas: [56, 57], atual: 57, minimoNaAtual: 4 });
    expect(camara).toHaveLength(5);
    expect(camara.find((p) => p.id === 'camara:1001')).toEqual({
      id: 'camara:1001',
      casa: 'camara',
      idCasa: '1001',
      nome: 'Ana da Saúde',
      nomeCivil: 'ANA FICTICIA DE SOUZA',
      uf: 'MG',
      partido: 'PXA',
      referencia: '57',
    });
    expect(camara.find((p) => p.id === 'camara:900')).toMatchObject({ uf: 'RJ', referencia: '56', nomeCivil: 'OUTRA PESSOA' });
    const texto = JSON.stringify(camara);
    for (const pessoal of ['11111111111', '1980-01-01', 'Belo Horizonte']) expect(texto).not.toContain(pessoal); // CPF, nascimento
  });

  it('legislatura futura (58ª): ignora enquanto não existe; quando existir, vale a UF nova', async () => {
    const base = clienteListas();
    const semAinda = { ...base, getJson: async (url: string) => (url.includes('idLegislatura=58') ? Promise.reject(new ErroHttp(400, url)) : base.getJson(url)) };
    expect(await listaCamara(semAinda, { legislaturas: [57, 58], atual: 57, minimoNaAtual: 4 })).toHaveLength(4);

    const novato = deputado(2001, 'Novata', 'BA', 'PXC', 58);
    const comNovato = { ...base, getJson: async (url: string) => (url.includes('idLegislatura=58') ? { dados: [novato], links: [] } : base.getJson(url)) };
    const lista = await listaCamara(comNovato, { legislaturas: [57, 58], atual: 57, minimoNaAtual: 4 });
    expect(lista.find((p) => p.id === 'camara:2001')).toMatchObject({ uf: 'BA', referencia: '58' });

    // Erro na legislatura atual não é ignorado.
    const quebrada = { ...base, getJson: async (url: string) => Promise.reject(new ErroHttp(400, url)) };
    await expect(listaCamara(quebrada, { legislaturas: [57], atual: 57 })).rejects.toThrow(/HTTP 400/);
  });

  it('virada da 58ª legislatura: em 2027-01-31 a 58ª é futura; em 2027-02-01 vira atual com trava de 513 e erro 4xx estrito', async () => {
    const base = clienteListas();
    const sem58: ClienteHttpTexto = {
      ...base,
      getJson: async (url: string) => {
        if (url.includes('idLegislatura=58') || url.includes('idLegislatura=59')) {
          return Promise.reject(new ErroHttp(400, url));
        }
        if (url.includes('idLegislatura=55')) return { dados: [], links: [] };
        return base.getJson(url);
      },
    };
    // Em 2027-01-31 a legislatura atual ainda é 57: 4xx na 58ª é ignorado.
    const emJan = await listaCamara(sem58, { data: '2027-01-31', minimoNaAtual: 4 });
    expect(emJan.length).toBeGreaterThanOrEqual(4);

    // Em 2027-02-01 a legislatura atual passa a ser 58: 4xx na 58ª falha (não é mais futura).
    await expect(listaCamara(sem58, { data: '2027-02-01' })).rejects.toThrow(/HTTP 400/);

    // Em 2027-02-01 com resposta incompleta na 58ª (menos de 513 deputados): falha com trava de 513.
    const incompleta58: ClienteHttpTexto = {
      ...base,
      getJson: async (url: string) => {
        if (url.includes('idLegislatura=59')) return Promise.reject(new ErroHttp(404, url));
        if (url.includes('idLegislatura=58')) {
          return { dados: [deputado(2001, 'Novata', 'BA', 'PXC', 58)], links: [] };
        }
        return base.getJson(url);
      },
    };
    await expect(listaCamara(incompleta58, { data: '2027-02-01' })).rejects.toThrow(/só 1 deputados na legislatura 58 \(esperado ≥ 513\)/);
  });

  it('lista menor que o esperado é erro (nunca apaga vínculos por resposta incompleta)', async () => {
    await expect(listaCamara(clienteListas(), { legislaturas: [57], atual: 57, minimoNaAtual: 513 })).rejects.toThrow(/só 4 deputados/);
    await expect(listaSenado(clienteListas())).rejects.toThrow(/só 2 senadores/);
    expect(() => nomesCivisCamara('uri;nome\nx;y')).toThrow(/nomeCivil/);

    // URI com barra final continua sendo reconhecida.
    expect(nomesCivisCamara(`uri;nomeCivil\r\n${CAMARA_API}/deputados/1001/;ANA FICTICIA DE SOUZA`)).toEqual(
      new Map([['1001', 'ANA FICTICIA DE SOUZA']]),
    );

    // CSV só com cabeçalho ou com formato de URI irreconhecível falha imediatamente.
    expect(() => nomesCivisCamara('uri;nomeCivil\r\n')).toThrow(ErroFormato);
    expect(() => nomesCivisCamara(`uri;nomeCivil\r\n${CAMARA_API}/parlamentares/1001;ANA FICTICIA DE SOUZA`)).toThrow(ErroFormato);

    // CSV truncado abaixo de minimoNaAtual falha reportando contagem e mínimo esperado.
    const base = clienteListas();
    const csvTruncado: ClienteHttpTexto = {
      ...base,
      async getTexto() {
        return [
          'uri;nomeCivil',
          `${CAMARA_API}/deputados/1001;ANA FICTICIA DE SOUZA`,
          `${CAMARA_API}/deputados/1002;BRUNO EXEMPLO DA SILVA JÚNIOR`,
        ].join('\r\n');
      },
    };
    await expect(listaCamara(csvTruncado, { legislaturas: [57], atual: 57, minimoNaAtual: 4 })).rejects.toThrow(
      /só 2 nomes civis na legislatura 57 \(esperado ≥ 4\)/,
    );

    // Quando legislaturas omite atual e nenhum deputado recebe nome civil, também falha.
    const csvSemCoincidencia: ClienteHttpTexto = {
      ...base,
      async getTexto() {
        return ['uri;nomeCivil', `${CAMARA_API}/deputados/9999;OUTRO DEPUTADO`].join('\r\n');
      },
    };
    await expect(listaCamara(csvSemCoincidencia, { legislaturas: [56], atual: 57, minimoNaAtual: 4 })).rejects.toThrow(ErroFormato);
  });

  it('Câmara: rejeita link next fora de https://dadosabertos.camara.leg.br/api/v2/ sem fazer requisição', async () => {
    const urlInicial = urlDeputados(57);
    const json = clienteFalso({
      [urlInicial]: {
        dados: [deputado(1001, 'Ana da Saúde', 'MG', 'PXA', 57)],
        links: [{ rel: 'next', href: 'http://127.0.0.1:8080/ssrf-canary' }],
      },
    });
    const cliente: ClienteHttpTexto = {
      ...json,
      async getTexto() {
        return CSV_DEPUTADOS;
      },
    };
    await expect(listaCamara(cliente, { legislaturas: [57], atual: 57, minimoNaAtual: 1 })).rejects.toThrow(ErroFormato);
    expect(json.chamadas).toEqual([urlInicial]);
  });

  it('Senado: aceita um único senador como objeto (conversão XML→JSON)', async () => {
    const cliente = clienteFalso({
      [SENADO_LISTA_ATUAL]: {
        ListaParlamentarEmExercicio: {
          Parlamentares: { Parlamentar: { IdentificacaoParlamentar: { CodigoParlamentar: '1', NomeParlamentar: 'Só', UfParlamentar: 'AC' } } },
        },
      },
    });
    expect(await listaSenado(cliente, { minimo: 1 })).toMatchObject([{ id: 'senado:1', uf: 'AC', nomeCivil: null }]);
  });

  it('sobrepõe legislaturas da Câmara, deputados.csv e Senado com concorrência máxima 3 e preferência pela legislatura mais recente', async () => {
    const esperar = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    let ativasCamara = 0;
    let picoCamara = 0;
    let ativasTotal = 0;
    let picoTotal = 0;
    let csvEmVooComLegislatura = false;
    let senadoEmVooComCamara = false;
    let legislaturasAtivas = 0;
    let csvAtivo = false;
    let senadoAtivo = false;

    const atrasoPorUrl: Record<string, number> = {
      // Legislaturas mais antigas resolvem antes da mais recente (58) para testar deduplicação.
      [urlDeputados(58)]: 80,
      [urlDeputados(57)]: 50,
      [urlDeputados(57, 2)]: 30,
      [urlDeputados(56)]: 10,
      [urlDeputados(55)]: 10,
      [CAMARA_CSV_DEPUTADOS]: 60,
      [SENADO_LISTA_ATUAL]: 60,
    };

    const respostasJson: Record<string, unknown> = {
      [urlDeputados(58)]: {
        dados: [deputado(1001, 'Ana da Saúde', 'BA', 'PXC', 58)],
        links: [],
      },
      [urlDeputados(57)]: {
        dados: [deputado(1001, 'Ana da Saúde', 'MG', 'PXA', 57), deputado(1002, 'Bruno do Povo', 'MG', 'PXB', 57)],
        links: [{ rel: 'next', href: urlDeputados(57, 2) }],
      },
      [urlDeputados(57, 2)]: {
        dados: [deputado(1003, 'Daniel', 'SP', 'PXA', 57), deputado(1004, 'Fernando Exemplar', 'MG', 'PXA', 57)],
        links: [],
      },
      [urlDeputados(56)]: {
        dados: [deputado(1001, 'Ana da Saúde', 'RJ', 'PXZ', 56), deputado(900, 'Antigo', 'RJ', 'PXA', 56)],
        links: [],
      },
      [urlDeputados(55)]: {
        dados: [deputado(900, 'Antigo', 'RS', 'PXD', 55)],
        links: [],
      },
      [SENADO_LISTA_ATUAL]: {
        ListaParlamentarEmExercicio: {
          Parlamentares: {
            Parlamentar: [
              { IdentificacaoParlamentar: { CodigoParlamentar: '5001', NomeParlamentar: 'Gabi', NomeCompletoParlamentar: 'Gabriela Modelo', UfParlamentar: 'SP' } },
            ],
          },
        },
      },
    };

    const cliente: ClienteHttpTexto = {
      async getJson(url) {
        const ehCamara = url.startsWith(CAMARA_API);
        ativasTotal += 1;
        picoTotal = Math.max(picoTotal, ativasTotal);
        if (ehCamara) {
          ativasCamara += 1;
          legislaturasAtivas += 1;
          picoCamara = Math.max(picoCamara, ativasCamara);
          if (csvAtivo) csvEmVooComLegislatura = true;
          if (senadoAtivo) senadoEmVooComCamara = true;
        } else {
          senadoAtivo = true;
          if (ativasCamara > 0) senadoEmVooComCamara = true;
        }
        try {
          await esperar(atrasoPorUrl[url] ?? 10);
          if (!(url in respostasJson)) throw new Error(`URL não prevista: ${url}`);
          return respostasJson[url];
        } finally {
          ativasTotal -= 1;
          if (ehCamara) {
            ativasCamara -= 1;
            legislaturasAtivas -= 1;
          } else {
            senadoAtivo = false;
          }
        }
      },
      async getTexto(url) {
        if (url !== CAMARA_CSV_DEPUTADOS) throw new Error(`URL não prevista: ${url}`);
        ativasTotal += 1;
        picoTotal = Math.max(picoTotal, ativasTotal);
        ativasCamara += 1;
        csvAtivo = true;
        picoCamara = Math.max(picoCamara, ativasCamara);
        if (legislaturasAtivas > 0) csvEmVooComLegislatura = true;
        if (senadoAtivo) senadoEmVooComCamara = true;
        try {
          await esperar(atrasoPorUrl[url] ?? 10);
          return CSV_DEPUTADOS;
        } finally {
          ativasTotal -= 1;
          ativasCamara -= 1;
          csvAtivo = false;
        }
      },
    };

    const [camara, senado] = await Promise.all([
      listaCamara(cliente, { legislaturas: [55, 56, 57, 58], atual: 57, minimoNaAtual: 4 }),
      listaSenado(cliente, { minimo: 1 }),
    ]);

    expect(picoCamara).toBeLessThanOrEqual(3);
    expect(picoCamara).toBe(3);
    expect(picoTotal).toBe(4); // 3 na Câmara + 1 no Senado em paralelo
    expect(csvEmVooComLegislatura).toBe(true);
    expect(senadoEmVooComCamara).toBe(true);
    expect(senado).toHaveLength(1);
    // Deduplicação continua preferindo a legislatura mais recente mesmo com 55/56 resolvendo antes.
    expect(camara.find((p) => p.id === 'camara:1001')).toMatchObject({ uf: 'BA', partido: 'PXC', referencia: '58', nomeCivil: 'ANA FICTICIA DE SOUZA' });
    expect(camara.find((p) => p.id === 'camara:900')).toMatchObject({ uf: 'RJ', partido: 'PXA', referencia: '56', nomeCivil: 'OUTRA PESSOA' });
  });

  it('Câmara: falha na paginação lança ErroFormato sem unhandledRejection mesmo quando deputados.csv também rejeita', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const urlInicial = urlDeputados(57);
      const cliente: ClienteHttpTexto = {
        async getJson(url) {
          if (url !== urlInicial) throw new Error(`URL não prevista: ${url}`);
          await new Promise((resolve) => setTimeout(resolve, 20));
          return {
            dados: [deputado(1001, 'Ana da Saúde', 'MG', 'PXA', 57)],
            links: [{ rel: 'next', href: 'http://127.0.0.1:8080/ssrf-canary' }],
          };
        },
        async getTexto(url) {
          throw new ErroHttp(404, url);
        },
      };

      await expect(listaCamara(cliente, { legislaturas: [57], atual: 57, minimoNaAtual: 1 })).rejects.toThrow(ErroFormato);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('casamento por nome civil + UF', () => {
  it('normaliza acento, pontuação e caixa', () => {
    expect(normalizarNome('Acácio da Silva Favacho Neto')).toBe(normalizarNome('ACÁCIO DA SILVA FAVACHO NETO'));
    expect(normalizarNome("João D'Ávila-Souza  Jr.")).toBe('JOAO D AVILA SOUZA JR');
  });

  it('liga automaticamente só o par único; o resto vira sugestão (só para eleitos)', async () => {
    const r = casar(candidatos, await listas());
    expect(r.vinculos).toEqual([
      { sqCandidato: sq('ANA DA SAÚDE'), parlamentarId: 'camara:1001', casa: 'camara', metodo: 'nome_civil_uf' },
      { sqCandidato: sq('FERNANDO'), parlamentarId: 'camara:1004', casa: 'camara', metodo: 'nome_civil_uf' }, // deputado eleito senador
      { sqCandidato: sq('GABI'), parlamentarId: 'senado:5001', casa: 'senado', metodo: 'nome_civil_uf' },
      { sqCandidato: sq('DANIEL'), parlamentarId: 'camara:1003', casa: 'camara', metodo: 'nome_civil_uf' }, // não eleito: liga, mas sem revisão
    ].sort((a, b) => a.sqCandidato.localeCompare(b.sqCandidato)));
    // Nome civil diferente, mas nome de urna = nome parlamentar na mesma UF: sugestão, não vínculo.
    expect(r.sugestoes).toEqual([
      expect.objectContaining({ sqCandidato: sq('BRUNO "DO POVO"'), parlamentarId: 'camara:1002', motivo: 'nome_urna_uf' }),
    ]);
    expect(r.sugestoes[0]?.candidato).toBe('BRUNO "DO POVO" (PXB-MG), deputado federal');

    const porCargo = contarPorCargo(candidatos, r);
    expect(porCargo.deputado_federal).toEqual({ eleitos: 2, naCasaDoCargo: 1, soNaOutraCasa: 0, semVinculo: 1, comSugestao: 1 });
    expect(porCargo.senador).toEqual({ eleitos: 1, naCasaDoCargo: 0, soNaOutraCasa: 1, semVinculo: 0, comSugestao: 0 });
  });

  it('homônimos: dois pares ou dois candidatos para o mesmo parlamentar não ligam sozinhos', async () => {
    const lista = await listas();
    const duplicada = [...lista, { ...lista.find((p) => p.id === 'camara:1001')!, id: 'camara:7777', idCasa: '7777' }];
    const r1 = casar(candidatos, duplicada);
    expect(r1.vinculos.some((v) => v.sqCandidato === sq('ANA DA SAÚDE'))).toBe(false);
    expect(r1.sugestoes.filter((s) => s.motivo === 'nome_civil_ambiguo').map((s) => s.parlamentarId)).toEqual(['camara:1001', 'camara:7777']);

    const ana = candidatos.find((c) => c.nomeUrna === 'ANA DA SAÚDE')!;
    const r2 = casar([...candidatos, { ...ana, sqCandidato: '999', nomeUrna: 'OUTRA ANA' }], lista);
    expect(r2.vinculos.some((v) => v.parlamentarId === 'camara:1001')).toBe(false);
  });

  it('ajustes manuais: vincular confirma a sugestão, bloquear desfaz um automático', async () => {
    const manuais = validar(
      ArquivoManuais,
      [
        { sqCandidato: sq('BRUNO "DO POVO"'), parlamentarId: 'camara:1002', acao: 'vincular', nota: 'conferido na página da Câmara' },
        { sqCandidato: sq('DANIEL'), parlamentarId: 'camara:1003', acao: 'bloquear' },
        { sqCandidato: '123', parlamentarId: 'senado:1', acao: 'vincular' },
      ],
      'manuais',
    );
    const r = casar(candidatos, await listas(), manuais);
    expect(r.vinculos).toContainEqual({ sqCandidato: sq('BRUNO "DO POVO"'), parlamentarId: 'camara:1002', casa: 'camara', metodo: 'manual' });
    expect(r.vinculos.some((v) => v.parlamentarId === 'camara:1003')).toBe(false);
    expect(r.sugestoes).toEqual([]);
    expect(r.manuaisSemCandidato).toEqual(['123']);
  });

  it('o arquivo vinculos-manuais.json do repositório é válido', () => {
    const arquivo = JSON.parse(readFileSync(path.join(AQUI, '..', 'vinculos-manuais.json'), 'utf8')) as unknown;
    expect(() => validar(ArquivoManuais, arquivo, 'vinculos-manuais.json')).not.toThrow();
  });

  it('resumo: contagens, sugestões com dados públicos e fontes dinâmicas por ano', async () => {
    const r = casar(candidatos, await listas());
    const md2026 = resumoVinculos(candidatos, r);
    expect(md2026).toContain('| Deputado federal | 2 | 1 | 0 | 1 | 1 |');
    expect(md2026).toContain('| Senador | 1 | 0 | 1 | 0 | 0 |');
    expect(md2026).toContain('Bruno do Povo \\(PXB-MG\\), Câmara 1002');
    expect(md2026).toContain('Fontes: TSE (candidatos 2026, CC-BY)');

    const candidatos2030 = candidatos.map((c) => ({ ...c, ano: 2030 }));
    const md2030 = resumoVinculos(candidatos2030, r);
    expect(md2030).toContain(fontesVinculo(2030));
    expect(md2030).not.toContain('candidatos 2026');
  });

  it('vinculo-cli: resolve overrides de legislatura e formata faixas dinamicamente', () => {
    expect(resolverOpcoesLegislaturas({ data: '2027-01-31' })).toEqual({ atual: 57, legislaturas: [58, 57, 56, 55] });
    expect(resolverOpcoesLegislaturas({ data: '2027-02-01' })).toEqual({ atual: 58, legislaturas: [59, 58, 57, 56] });
    expect(resolverOpcoesLegislaturas({ legislaturaAtual: '58' })).toEqual({ atual: 58, legislaturas: [59, 58, 57, 56] });
    expect(resolverOpcoesLegislaturas({ legislaturaAtual: '58', legislaturas: '56,57,58,59' })).toEqual({
      atual: 58,
      legislaturas: [59, 58, 57, 56],
    });
    expect(() => resolverOpcoesLegislaturas({ legislaturaAtual: '0' })).toThrow(/inválida/);
    expect(() => resolverOpcoesLegislaturas({ legislaturas: '57,abc' })).toThrow(/inválida/);

    expect(formatarFaixaLegislaturas([58, 57, 56, 55])).toBe('legislaturas 55 a 58');
    expect(formatarFaixaLegislaturas([59, 58, 57, 56])).toBe('legislaturas 56 a 59');
    expect(formatarFaixaLegislaturas([58])).toBe('legislatura 58');
    expect(formatarFaixaLegislaturas([55, 57, 58])).toBe('legislaturas 55, 57, 58');
  });

  it('escapa pipes e links em sugestões e ajustes manuais sem candidato no resumo', () => {
    const injecao = 'ELEITO | [inert-marker](https://example.invalid)';
    const md = resumoVinculos(candidatos, {
      vinculos: [],
      sugestoes: [
        {
          sqCandidato: injecao,
          parlamentarId: 'camara:1',
          motivo: 'nome_urna_uf',
          candidato: injecao,
          parlamentar: injecao,
        },
      ],
      manuaisSemCandidato: [injecao],
    });
    expect(md).not.toContain('[inert-marker](https://example.invalid)');
    const linha = md.split('\n').find((l) => l.includes('inert-marker') && l.startsWith('|'));
    expect(linha).toBeDefined();
    expect(linha?.replace(/\\\|/g, '').split('|')).toHaveLength(6); // 4 colunas => 5 pipes delimitadores
  });
});

describe('gravação dos vínculos (Postgres em memória com as migrações)', () => {
  let db: Awaited<ReturnType<typeof bancoEmMemoria>>;
  beforeAll(async () => {
    db = await bancoEmMemoria();
    await gravarCandidatos(db, candidatos);
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  it('substitui os vínculos do ano numa transação; anônimo só lê', async () => {
    const { vinculos } = casar(candidatos, await listas());
    expect(await gravarVinculos(db, 2026, vinculos)).toEqual({ antes: 0, depois: 4 });
    expect(await gravarVinculos(db, 2026, vinculos.slice(0, 2))).toEqual({ antes: 4, depois: 2 });
    expect(await contar(db, 'vinculo_parlamentar')).toBe(2);

    // Candidato que não está em candidato_tse: a chave estrangeira falha e nada muda.
    await expect(gravarVinculos(db, 2026, [{ sqCandidato: '1', parlamentarId: 'camara:1', casa: 'camara', metodo: 'manual' }])).rejects.toThrow();
    expect(await contar(db, 'vinculo_parlamentar')).toBe(2);

    await db.exec('set role anon');
    try {
      expect(await contar(db, 'vinculo_parlamentar')).toBe(2);
      await expect(db.exec('delete from public.vinculo_parlamentar')).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  });
});
