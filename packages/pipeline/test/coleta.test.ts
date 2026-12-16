import { describe, expect, it } from 'vitest';
import {
  coletarCamara,
  ORIGEM_CAMARA,
  RespostaListaCamara,
  urlListaVotacoesCamara,
  urlVotacaoCamara,
  urlVotosCamara,
} from '../src/camara.js';
import { coletar } from '../src/coleta.js';
import { ErroHttp } from '../src/http.js';
import { juntarColetas, ordenarColeta } from '../src/juntar.js';
import { coletarSenado, ORIGEM_SENADO, RespostaVotacoesSenado, urlVotacoesSenado } from '../src/senado.js';
import { validar } from '../src/validar.js';
import { clienteFalso, fixture } from './apoio.js';

describe('coletar', () => {
  it('ordena votações por data e votos na mesma ordem', async () => {
    const respostaInvertida = [...(fixture('senado-votacao-2026-06.json') as unknown[])].reverse();
    const cliente = clienteFalso({ [urlVotacoesSenado('2026-06-01', '2026-06-30')]: respostaInvertida });
    const coleta = await coletar({ de: '2026-06-01', ate: '2026-06-30', casas: ['senado'], cliente });
    expect(coleta.votacoes.map((v) => v.data)).toEqual(['2026-06-09', '2026-06-10', '2026-06-16']);
    expect(coleta.votos[0]?.votacaoId).toBe('senado:7092');
    expect(coleta.votos.at(-1)?.votacaoId).toBe('senado:7095');
  });

  it('Senado sem votações no período (corpo vazio) não é erro', async () => {
    const cliente = clienteFalso({ [urlVotacoesSenado('2026-07-20', '2026-07-31')]: null });
    const coleta = await coletar({ de: '2026-07-20', ate: '2026-07-31', casas: ['senado'], cliente });
    expect(coleta.votacoes).toEqual([]);
  });

  it('recusa datas inválidas antes de chamar a rede', async () => {
    const cliente = clienteFalso({});
    await expect(coletar({ de: '2026-02-30', ate: '2026-03-01', cliente })).rejects.toThrow(/inexistente/);
    expect(cliente.chamadas).toEqual([]);
  });

  it('falha alto se a resposta inteira mudar de formato (não é mais uma lista)', async () => {
    const cliente = clienteFalso({ [urlVotacoesSenado('2026-06-01', '2026-06-30')]: { erro: 'formato novo' } });
    await expect(coletar({ de: '2026-06-01', ate: '2026-06-30', casas: ['senado'], cliente })).rejects.toThrow(
      /Formato inesperado/,
    );
  });

  it('uma votação de plenário fora do formato fica de fora, com aviso; as outras seguem', async () => {
    const resposta = [
      ...(fixture('senado-votacao-2026-06.json') as unknown[]),
      { codigoSessaoVotacao: 9999, dataSessao: 20260617, informeLegislativo: { siglaColegiado: 'PLEN' } },
    ];
    const cliente = clienteFalso({ [urlVotacoesSenado('2026-06-01', '2026-06-30')]: resposta });
    const coleta = await coletar({ de: '2026-06-01', ate: '2026-06-30', casas: ['senado'], cliente });
    expect(coleta.votacoes).toHaveLength(3);
    expect(coleta.avisos).toEqual([
      expect.objectContaining({
        tipo: 'formato_inesperado',
        votacaoId: 'senado:9999',
        detalhe: expect.stringContaining('dataSessao'),
      }),
    ]);
  });

  it('votação de comissão fora do formato é ignorada sem aviso (fora do MVP)', async () => {
    const resposta = [{ codigoSessaoVotacao: 9998, informeLegislativo: { siglaColegiado: 'CCJ' } }];
    const cliente = clienteFalso({ [urlVotacoesSenado('2026-06-01', '2026-06-30')]: resposta });
    const coleta = await coletar({ de: '2026-06-01', ate: '2026-06-30', casas: ['senado'], cliente });
    expect(coleta.avisos).toEqual([]);
  });

  it('inicia Câmara e Senado em paralelo e limita concorrência por host separadamente', async () => {
    const itemCamara = validar(RespostaListaCamara, fixture('camara-votacoes-lista-2026-06.json'), 'lista').dados.find(
      (x) => x.siglaOrgao === 'PLEN',
    );
    const votacaoSenado = validar(RespostaVotacoesSenado, fixture('senado-votacao-2026-06.json'), 'senado')[0];
    if (!itemCamara || !votacaoSenado) throw new Error('fixtures ausentes');

    const rotas: Record<string, unknown> = {
      [urlListaVotacoesCamara('2026-01-01', '2026-01-31')]: {
        dados: [{ ...itemCamara, id: '101-1', data: '2026-01-10' }],
        links: [],
      },
      [urlListaVotacoesCamara('2026-02-01', '2026-02-28')]: {
        dados: [{ ...itemCamara, id: '102-1', data: '2026-02-10' }],
        links: [],
      },
      [urlListaVotacoesCamara('2026-03-01', '2026-03-31')]: {
        dados: [{ ...itemCamara, id: '103-1', data: '2026-03-10' }],
        links: [],
      },
      [urlVotosCamara('101-1')]: new ErroHttp(404, urlVotosCamara('101-1')),
      [urlVotacaoCamara('101-1')]: { dados: { id: '101-1', proposicoesAfetadas: [] } },
      [urlVotosCamara('102-1')]: { dados: [] },
      [urlVotacaoCamara('102-1')]: { dados: { id: '102-1', proposicoesAfetadas: [] } },
      [urlVotosCamara('103-1')]: { dados: [] },
      [urlVotacaoCamara('103-1')]: { dados: { id: '103-1', proposicoesAfetadas: [] } },
      [urlVotacoesSenado('2026-01-01', '2026-01-31')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8001, dataSessao: '2026-01-15' },
        { codigoSessaoVotacao: 9001, dataSessao: 20260115, informeLegislativo: { siglaColegiado: 'PLEN' } },
      ],
      [urlVotacoesSenado('2026-02-01', '2026-02-28')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8002, dataSessao: '2026-02-15' },
      ],
      [urlVotacoesSenado('2026-03-01', '2026-03-31')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8003, dataSessao: '2026-03-15' },
      ],
    };

    const ativasPorHost = new Map<string, number>();
    const picoPorHost = new Map<string, number>();
    const pendentes: Array<{ url: string; origem: string; resolver: () => void }> = [];

    const cliente = {
      getJson(url: string) {
        const origem = new URL(url).origin;
        const ativas = (ativasPorHost.get(origem) ?? 0) + 1;
        ativasPorHost.set(origem, ativas);
        picoPorHost.set(origem, Math.max(picoPorHost.get(origem) ?? 0, ativas));
        return new Promise<unknown>((resolve, reject) => {
          pendentes.push({
            url,
            origem,
            resolver: () => {
              ativasPorHost.set(origem, (ativasPorHost.get(origem) ?? 1) - 1);
              if (!Object.hasOwn(rotas, url)) {
                reject(new Error(`URL inesperada: ${url}`));
                return;
              }
              const resposta = rotas[url];
              if (resposta instanceof Error) {
                reject(resposta);
                return;
              }
              resolve(structuredClone(resposta));
            },
          });
        });
      },
    };

    const promessa = coletar({
      de: '2026-01-01',
      ate: '2026-03-31',
      casas: ['camara', 'senado'],
      concorrencia: 2,
      cliente,
    });
    await new Promise((r) => setTimeout(r, 0));

    // Regressão: falha se coletar() voltar a executar casas em sequência ou se a concorrência mensal cair para 1.
    expect(ativasPorHost.get(ORIGEM_CAMARA)).toBe(2);
    expect(ativasPorHost.get(ORIGEM_SENADO)).toBe(2);

    // Resolve todo o Senado antes de liberar a Câmara para testar independência de limitadores e ordem dos avisos.
    while (pendentes.some((p) => p.origem === ORIGEM_SENADO)) {
      const idx = pendentes.findIndex((p) => p.origem === ORIGEM_SENADO);
      const [tarefa] = pendentes.splice(idx, 1);
      tarefa?.resolver();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(ativasPorHost.get(ORIGEM_SENADO)).toBe(0);
    expect(ativasPorHost.get(ORIGEM_CAMARA)).toBe(2);

    while (pendentes.length > 0) {
      const tarefa = pendentes.pop();
      tarefa?.resolver();
      await new Promise((r) => setTimeout(r, 0));
    }

    const coleta = await promessa;
    expect(picoPorHost.get(ORIGEM_CAMARA)).toBe(2);
    expect(picoPorHost.get(ORIGEM_SENADO)).toBe(2);
    expect(coleta.votacoes).toHaveLength(6);
    // Câmara continua antes do Senado na junção (mesmo com Senado terminando primeiro).
    expect(coleta.avisos.map((a) => a.votacaoId)).toEqual(['camara:101-1', 'senado:9001']);
  });

  it('saída multi-mês em paralelo é idêntica byte a byte à execução sequencial', async () => {
    const itemCamara = validar(RespostaListaCamara, fixture('camara-votacoes-lista-2026-06.json'), 'lista').dados.find(
      (x) => x.id === '2633410-8',
    );
    const votosCamara = fixture('camara-votos-2633410-8-trecho.json');
    const votacaoSenado = validar(RespostaVotacoesSenado, fixture('senado-votacao-2026-06.json'), 'senado')[0];
    if (!itemCamara || !votacaoSenado) throw new Error('fixtures ausentes');

    const urlJanC = urlListaVotacoesCamara('2026-01-01', '2026-01-31');
    const urlJanCP2 = `${urlJanC}&pagina=2`;
    const urlFevC = urlListaVotacoesCamara('2026-02-01', '2026-02-28');
    const urlMarC = urlListaVotacoesCamara('2026-03-01', '2026-03-31');

    const rotas: Record<string, unknown> = {
      [urlJanC]: {
        dados: [{ ...itemCamara, id: '201-1', data: '2026-01-10', dataHoraRegistro: '2026-01-10T18:00:00' }],
        links: [{ rel: 'next', href: urlJanCP2 }],
      },
      [urlJanCP2]: {
        dados: [{ ...itemCamara, id: '201-2', data: '2026-01-20', dataHoraRegistro: '2026-01-20T18:00:00' }],
        links: [],
      },
      [urlFevC]: {
        dados: [{ ...itemCamara, id: '202-1', data: '2026-02-10', dataHoraRegistro: '2026-02-10T18:00:00' }],
        links: [],
      },
      [urlMarC]: {
        dados: [{ ...itemCamara, id: '203-1', data: '2026-03-10', dataHoraRegistro: '2026-03-10T18:00:00' }],
        links: [],
      },
      [urlVotosCamara('201-1')]: votosCamara,
      [urlVotacaoCamara('201-1')]: { dados: { id: '201-1', proposicoesAfetadas: [] } },
      [urlVotosCamara('201-2')]: new ErroHttp(404, urlVotosCamara('201-2')),
      [urlVotacaoCamara('201-2')]: { dados: { id: '201-2', proposicoesAfetadas: [] } },
      [urlVotosCamara('202-1')]: { dados: [] },
      [urlVotacaoCamara('202-1')]: { dados: { id: '202-1', proposicoesAfetadas: [] } },
      [urlVotosCamara('203-1')]: votosCamara,
      [urlVotacaoCamara('203-1')]: { dados: { id: '203-1', proposicoesAfetadas: [] } },
      [urlVotacoesSenado('2026-01-01', '2026-01-31')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8201, dataSessao: '2026-01-12' },
        { codigoSessaoVotacao: 9201, dataSessao: 20260112, informeLegislativo: { siglaColegiado: 'PLEN' } },
      ],
      [urlVotacoesSenado('2026-02-01', '2026-02-28')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8202, dataSessao: '2026-02-12' },
      ],
      [urlVotacoesSenado('2026-03-01', '2026-03-31')]: [
        { ...votacaoSenado, codigoSessaoVotacao: 8203, dataSessao: '2026-03-12' },
      ],
    };

    // Atrasos invertidos (janeiro demora mais que março) para forçar conclusões fora de ordem.
    const atrasos = new Map<string, number>([
      [urlJanC, 30],
      [urlFevC, 15],
      [urlMarC, 5],
      [urlVotacoesSenado('2026-01-01', '2026-01-31'), 25],
      [urlVotacoesSenado('2026-02-01', '2026-02-28'), 10],
      [urlVotacoesSenado('2026-03-01', '2026-03-31'), 2],
    ]);
    const clienteForaDeOrdem = {
      async getJson(url: string) {
        const ms = atrasos.get(url) ?? 5;
        await new Promise((r) => setTimeout(r, ms));
        const resposta = rotas[url];
        if (resposta instanceof Error) throw resposta;
        return structuredClone(resposta);
      },
    };

    const paralela = await coletar({
      de: '2026-01-01',
      ate: '2026-03-31',
      casas: ['camara', 'senado'],
      concorrencia: 3,
      cliente: clienteForaDeOrdem,
    });

    const clienteSeq = clienteFalso(rotas);
    const camaraSeq = await coletarCamara(clienteSeq, '2026-01-01', '2026-03-31', 1);
    const senadoSeq = await coletarSenado(clienteSeq, '2026-01-01', '2026-03-31', 1);
    const sequencial = ordenarColeta(juntarColetas(camaraSeq, senadoSeq));

    expect(paralela.avisos.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(paralela)).toBe(JSON.stringify(sequencial));
  });
});
