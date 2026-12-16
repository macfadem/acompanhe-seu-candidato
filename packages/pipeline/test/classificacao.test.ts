import { describe, expect, it } from 'vitest';
import { normalizarTexto, OUTROS_ASSUNTOS, TEMAS, temasDaVotacao, tipoDaVotacao, type TipoDeVotacao } from '../src/classificacao.js';
import type { Proposicao } from '../src/tipos.js';

/**
 * Descrições reais de votações de plenário, copiadas das APIs em 03/12/2026:
 * Câmara — GET /api/v2/votacoes?idOrgao=180 (fev a dez/2026); Senado — GET /dadosabertos/votacao (2026).
 * O voto de cada pessoa não entra aqui: só o texto oficial do que foi votado.
 */
const CASOS: readonly [descricao: string, ementa: string | null, esperado: TipoDeVotacao][] = [
  // Pedidos e passos do processo
  ['Aprovado o Requerimento de Urgência (Art. 155 do RICD).', null, 'procedimento'],
  ['Aprovado, por unanimidade, o Requerimento de Urgência (Art. 155 do RICD).', null, 'procedimento'],
  ['Aprovado o requerimento nº 1675/2026,do Sr. Felipe Carreras, que solicita urgência (art. 155) para o PL 5229/2025.', null, 'procedimento'],
  ['Aprovado o Requerimento.', null, 'procedimento'],
  ['Rejeitado o Requerimento. Sim: 119; Não: 241; Total: 360.', null, 'procedimento'],
  ['Deferido o requerimento REQ 34/2026 CDE , nos termos do artigo 104, caput, do RICD', null, 'procedimento'],
  ['Aprovada a Redação Final assinada pelo relator, Dep. Coronel Meira (PL/PE).', null, 'procedimento'],
  ['Aprovada a Redação Final, assinada pela relatora, Dep. Amanda Gentil (PP/MA).', null, 'procedimento'],
  ['Aprovada a Redação Final.', null, 'procedimento'],
  ['Aprovada a Redação Final nos termos do art. 198, parágrafo 5º do Regimento Interno da Câmara dos Deputados.', null, 'procedimento'],
  ['Aprovada a Emenda de Redação nº 4. Sim: 386; Não: 1; Total: 387.', null, 'procedimento'],
  ['Aprovada a Emenda de Redação.', null, 'procedimento'],
  ['Rejeitado o Recurso nº 7/2026 (art. 58, § 1º c/c art. 132, § 2º, RICD). Sim: 154; Não: 245; Abstenção: 3; Total: 402.', null, 'procedimento'],
  ['Rejeitada a Preferência.', null, 'procedimento'],
  ['Alteração do Regime de Tramitação desta proposição em virtude da Aprovação do REQ 3557/2026.', null, 'procedimento'],
  ['Realizar o encaminhamento do PDL-717/2024 à CCJC (tramitação simultânea), em razão da aprovação de requerimento de urgência.', null, 'procedimento'],
  ['Votação nominal do Requerimento n° 770, de 2026, de Líderes.', null, 'procedimento'],
  [
    'Votação nominal dos Requerimentos nºs 741 e 742, de 2026, do Relator, para que as Emendas nºs 84 e 87 passem a constituir proposições em separado.',
    null,
    'procedimento',
  ],

  // O conteúdo da proposta
  ['Aprovado o Substitutivo ao Projeto de Lei nº 5.967, de 2023, adotado pelo relator da Comissão de Segurança Pública e Combate ao Crime Organizado.', null, 'decisao'],
  ['Aprovada a Subemenda Substitutiva Global ao Projeto de Lei nº 1.248, de 2024, adotada pela relatora da Comissão de Educação.', null, 'decisao'],
  ['Mantido o texto.', null, 'decisao'],
  ['Mantido o texto. Sim: 252; Não: 161; Total: 413.', null, 'decisao'],
  ['Rejeitada a Emenda de Plenário nº 26.', null, 'decisao'],
  ['Rejeitadas as Emendas ao Substitutivo.', null, 'decisao'],
  ['Aprovadas as Emendas do Senado Federal ao Projeto de Lei nº 5.391, de 2020.', null, 'decisao'],
  ['Aprovada, em segundo turno, a Proposta de Emenda à Constituição n° 383, de 2017. Sim: 444; Não: 12; Total: 456.', null, 'decisao'],
  ['Aprovada a Medida Provisória nº 1.367, de 2026.', null, 'decisao'],
  [
    'Aprovado, em apreciação preliminar, o Parecer da Comissão Mista de Planos, Orçamentos Públicos e Fiscalização, na parte em que manifesta opinião favorável quanto ao atendimento dos pressupostos constitucionais de relevância e urgência e de sua adequação financeira e orçamentária, nos termos do artigo 8º da Resolução nº 01, de 2002-CN.',
    null,
    'decisao',
  ],
  ['Aprovado o Projeto de Lei Complementar nº 299, de 2026, ressalvados os destaques. Sim: 353; Não: 128; Abstenção: 5; Total: 486.', null, 'decisao'],
  ['Aprovado o Projeto de Resolução nº 22, de 2026.', null, 'decisao'],
  [
    'Votação nominal da Emenda nº 5 (Substitutivo) à Proposta de Emenda à Constituição nº 22, de 2025, nos termos do parecer de Plenário (1º Turno).',
    null,
    'decisao',
  ],
  ['Votação nominal das Emendas, subemenda e adequações redacionais do Relator, em turno suplementar, nos termos do parecer.', null, 'decisao'],
  ['Votação nominal do Art. 13 do Projeto de Lei Complementar nº 114, de 2026, destacado.', null, 'decisao'],
  [
    'Votação nominal do Substitutivo da Câmara dos Deputados ao Projeto de Lei Complementar nº 124, de 2022, na forma do texto consolidado apresentado pelo parecer.',
    null,
    'decisao',
  ],

  // Escolha de autoridade
  [
    'Votação nominal da Mensagem nº 46, de 2025 - Manuel Adalberto Carlos Montenegro Lopes da Cruz (Jamaica).',
    'Submete à apreciação do Senado Federal, de conformidade com o art. 52, inciso IV, da Constituição Federal, e com o art. 39, combinado com o art. 46, da Lei nº 11.440, de 2006, o nome do Senhor MANUEL ADALBERTO CARLOS MONTENEGRO LOPES DA CRUZ',
    'autoridade',
  ],
  [
    'Votação nominal do Ofício nº 16, de 2025 - Marcio Barra Lima (CNMP).',
    'Submete à apreciação do Senado Federal, nos termos do art. 130-A, inciso II, da Constituição Federal, a indicação do Senhor MARCIO BARRA LIMA, para compor o Conselho Nacional do Ministério Público',
    'autoridade',
  ],
  [
    'Votação nominal do Projeto de Decreto Legislativo nº 249, de 2026.',
    'Escolhe o Senhor Odair José da Cunha para o cargo de Ministro do Tribunal de Contas da União, nos termos do inciso II do § 2° do art. 73 da Constituição Federal',
    'autoridade',
  ],
  [
    'Aprovado o Projeto de Decreto Legislativo nº 995, de 2026 (Aprova a indicação do Sr. Rodrigo Otávio Soares Pacheco para o cargo de Ministro do Tribunal de Contas da União). Sim: 404; Não: 61; Abstenção: 1; Total: 466.',
    null,
    'autoridade',
  ],
];

const proposicao = (ementa: string | null): Proposicao => ({ sigla: 'PL', numero: '1', ano: 2026, ementa, idCasa: null, url: null });

describe('tipoDaVotacao', () => {
  it.each(CASOS)('%s → %s', (descricao, ementa, esperado) => {
    expect(tipoDaVotacao({ descricao, proposicao: proposicao(ementa) })).toBe(esperado);
  });

  it('um requerimento sobre a escolha de autoridade continua sendo pedido', () => {
    const v = {
      descricao: 'Aprovado o Requerimento de Urgência (Art. 155 do RICD).',
      proposicao: proposicao('Escolhe o Senhor Fulano para o cargo de Ministro do Tribunal de Contas da União'),
    };
    expect(tipoDaVotacao(v)).toBe('procedimento');
  });

  it('na dúvida, é decisão: o filtro padrão do site nunca esconde o que não reconhece', () => {
    expect(tipoDaVotacao({ descricao: 'Texto que nenhuma regra conhece', proposicao: null })).toBe('decisao');
    expect(tipoDaVotacao({ descricao: '', proposicao: null })).toBe('decisao');
  });
});

describe('temasDaVotacao', () => {
  const temas = (ementa: string) => temasDaVotacao({ descricao: 'Aprovado o Projeto de Lei nº 1, de 2026.', proposicao: proposicao(ementa) });

  it('lê os temas da ementa, na ordem da lista de temas', () => {
    // Ementas reais (Câmara e Senado, 2026).
    expect(temas('Institui a Política Nacional de Bioeconomia, em articulação com a implementação de diretrizes e bases do planejamento do desenvolvimento nacional equilibrado')).toEqual(['ambiente']);
    expect(
      temas('Estabelece prioridade no acesso ao Programa Minha Casa, Minha Vida algumas categorias de famílias, especialmente aquelas com crianças e adolescentes e com pessoas com câncer'),
    ).toEqual(['social', 'cidades', 'saude']);
    expect(
      temas('Altera os arts. 40, 198 e 201 da Constituição Federal, para estabelecer o direito à aposentadoria diferenciada aos agentes comunitários de saúde e aos agentes de combate às endemias'),
    ).toEqual(['previdencia', 'saude']);
    expect(temas('Altera a Lei nº 7.716, de 5 de janeiro de 1989, para incluir os crimes praticados em razão de misoginia.')).toEqual(['mulheres', 'seguranca']);
    expect(
      temas('Dispõe sobre a redução de alíquotas da Contribuição para o PIS/Pasep e da Cofins incidentes sobre a indústria química e petroquímica'),
    ).toEqual(['economia']);
  });

  it('casa a palavra inteira ou o começo dela, nunca o meio', () => {
    expect(temas('Dispõe sobre a agricultura familiar')).toEqual(['campo']); // não é "cultura"
    expect(temas('Altera a Medida Provisória e define suas atribuições para aguardar o cidadão de Minas Gerais, apenas.')).toEqual([]);
    expect(temas('Dispõe sobre o trânsito em julgado da sentença')).toEqual([]); // não é trânsito de veículos
  });

  it('"^" só vale no começo da ementa', () => {
    expect(temas('Denomina "Senado Cultural - Senador Fulano" o espaço do Senado Federal')).toEqual(['cultura', 'homenagens']);
    expect(temas('Institui a Política Nacional de Inserção Produtiva de Mulheres, denominada "Mulheres em Movimento"')).toEqual(['mulheres']);
  });

  it('sem ementa, usa a descrição da votação; sem nenhuma palavra da lista, fica em outros assuntos', () => {
    expect(temasDaVotacao({ descricao: 'Aprovada a Medida Provisória que abre crédito extraordinário para a saúde.', proposicao: null })).toEqual([
      'economia',
      'saude',
    ]);
    expect(temasDaVotacao({ descricao: 'Mantido o texto.', proposicao: null })).toEqual([]);
  });

  it('trata fronteiras com hífen corretamente (ex.: pre-sal)', () => {
    expect(temas('Exploração do pré-sal brasileiro')).toEqual(['energia']);
    expect(temas('Exploração de a-pre-sal na bacia')).toEqual(['energia']);
    expect(temas('Regime do pre-sal-2 no litoral')).toEqual(['energia']);
    expect(temas('Camada xpre-sal não deve casar')).toEqual([]);
    expect(temas('Solo pre-salino não deve casar')).toEqual([]);
  });

  it('trata pontuação, frases compostas com espaços extras e textos vazios', () => {
    expect(temas('"(saúde)", "educação": petróleo/carvão.')).toEqual(['educacao', 'energia', 'saude']);
    expect(temas('  Programa\tBolsa   Família\ne  plano   de\nsaúde  ')).toEqual(['social', 'consumidor', 'saude']);
    expect(temas('Altera a Lei de\n\tcrédito   extraordinário   para   defesa   civil')).toEqual(['cidades', 'economia']);
    expect(temasDaVotacao({ descricao: '', proposicao: null })).toEqual([]);
    expect(temasDaVotacao({ descricao: '   \t\n  ', proposicao: null })).toEqual([]);
    expect(temasDaVotacao({ descricao: 'Mantido o texto.', proposicao: proposicao('') })).toEqual([]);
    expect(temasDaVotacao({ descricao: 'Crédito extraordinário', proposicao: proposicao('   ') })).toEqual([]);
  });

  it('é equivalente à semântica de referência com RegExp para todos os padrões de TEMAS e ementas', () => {
    const paraExpressaoRef = (palavra: string): string => {
      const noComeco = palavra.startsWith('^');
      const prefixo = palavra.endsWith('*');
      const miolo = palavra.slice(noComeco ? 1 : 0, prefixo ? -1 : undefined);
      const escapado = miolo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' +');
      return `${noComeco ? '^' : '(?<![a-z0-9])'}${escapado}${prefixo ? '' : '(?![a-z0-9])'}`;
    };
    const expressoesRef = TEMAS.map((tema) => ({
      id: tema.id,
      expressao: new RegExp(tema.palavras.map(paraExpressaoRef).join('|')),
    }));
    const temasRef = (textoBruto: string) => {
      const texto = normalizarTexto(textoBruto);
      return expressoesRef.filter(({ expressao }) => expressao.test(texto)).map(({ id }) => id);
    };

    const amostras: string[] = [
      '',
      '   ',
      'Mantido o texto.',
      'Institui a Política Nacional de Bioeconomia, em articulação com a implementação de diretrizes e bases do planejamento do desenvolvimento nacional equilibrado',
      'Estabelece prioridade no acesso ao Programa Minha Casa, Minha Vida algumas categorias de famílias, especialmente aquelas com crianças e adolescentes e com pessoas com câncer',
      'Altera os arts. 40, 198 e 201 da Constituição Federal, para estabelecer o direito à aposentadoria diferenciada aos agentes comunitários de saúde e aos agentes de combate às endemias',
      'Altera a Lei nº 7.716, de 5 de janeiro de 1989, para incluir os crimes praticados em razão de misoginia.',
      'Dispõe sobre a redução de alíquotas da Contribuição para o PIS/Pasep e da Cofins incidentes sobre a indústria química e petroquímica',
      'Denomina "Senado Cultural - Senador Fulano" o espaço do Senado Federal',
      'Institui a Política Nacional de Inserção Produtiva de Mulheres, denominada "Mulheres em Movimento"',
      'Exploração do pré-sal, a-pre-sal, xpre-sal e pre-salino',
      'Dispõe sobre telecomunicações, internet e defesa do consumidor no Brasil',
    ];

    for (const tema of TEMAS) {
      for (const palavra of tema.palavras) {
        const miolo = palavra.replace(/^\^/, '').replace(/\*$/, '');
        amostras.push(
          miolo,
          `${miolo} complementar`,
          `dispõe sobre ${miolo} nacional`,
          `(${miolo}), "${miolo}".`,
          `x${miolo}`,
          `${miolo}z`,
          `a-${miolo}`,
          `${miolo}-b`,
          `${miolo}123`,
          `9${miolo}`,
        );
      }
    }

    for (const amostra of amostras) {
      expect(temas(amostra), `amostra: ${JSON.stringify(amostra)}`).toEqual(temasRef(amostra));
    }
  });

  it('a lista é consistente: ids únicos, ordem alfabética do nome e palavras já sem acento', () => {
    const ids = TEMAS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(OUTROS_ASSUNTOS);
    const nomes = TEMAS.map((t) => t.nome);
    expect(nomes).toEqual([...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')));
    for (const tema of TEMAS) {
      for (const palavra of tema.palavras) {
        expect(normalizarTexto(palavra), `${tema.id}: ${palavra}`).toBe(palavra);
        expect(palavra, `${tema.id}: ${palavra}`).toMatch(/^\^?[a-z0-9 -]+\*?$/);
      }
    }
  });
});
