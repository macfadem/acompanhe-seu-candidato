/**
 * Classificação das votações por regras de texto, as mesmas para todas as votações e todos os
 * parlamentares: o **tipo** (o que estava em votação) e os **temas** (palavras da ementa).
 * Não usa IA e não avalia o mérito. Serve ao site (filtros e etiquetas) e aos próximos jobs
 * (resumo semanal e alertas). As regras aparecem por extenso na página "Como funciona".
 */
import { normalizarTexto } from '@acompanhe/dominio';
import type { Proposicao, Votacao } from './tipos.js';

/**
 * - `decisao`: o conteúdo da proposta — texto principal, substitutivo, emenda, destaque, turno
 *   de PEC, emendas da outra casa, admissibilidade de medida provisória.
 * - `autoridade`: escolha de autoridade (embaixador, ministro do TCU, conselheiro do CNJ ou do CNMP).
 * - `procedimento`: pedidos e passos do processo — requerimentos (urgência, adiamento, retirada de
 *   pauta), preferência, recurso, redação final e emenda de redação.
 *
 * Na dúvida, a votação fica como `decisao`: o filtro padrão do site nunca esconde o que não reconhece.
 */
export const TIPOS_DE_VOTACAO = ['decisao', 'autoridade', 'procedimento'] as const;
export type TipoDeVotacao = (typeof TIPOS_DE_VOTACAO)[number];

export type VotacaoParaClassificar = Pick<Votacao, 'descricao'> & {
  proposicao: Pick<Proposicao, 'ementa'> | null;
};

/** Sem acento, minúsculas e espaços simples: a forma em que todas as regras abaixo comparam. */
export { normalizarTexto };

/**
 * O começo da descrição oficial antes do objeto da votação: "Votação nominal do/da/dos/das"
 * (Senado) e o verbo do resultado (Câmara), com o aposto opcional (", por unanimidade,",
 * ", em apreciação preliminar,") e o artigo.
 */
const ABERTURA =
  /^(?:votacao nominal d[oa]s? )?(?:(?:aprovad|rejeitad|mantid|deferid|indeferid|prejudicad|retirad)[oa]s?(?:, [^,]{1,60},)? )?(?:(?:o|a|os|as) )?/;

/** O objeto da votação, quando ele é um pedido ou um passo do processo. */
const OBJETO_DE_PROCEDIMENTO = /^(?:requerimentos?|redacao final|emendas? de redacao|recursos?|preferencias?)(?![a-z])/;

/** Registros de plenário que não votam o conteúdo de nada. */
const PROCEDIMENTO_NA_DESCRICAO = [/^alteracao do regime de tramitacao/, /^realizar o encaminhamento/, /^encerrad[oa] a discussao/];

const AUTORIDADE = [
  /(?<![a-z])escolhe (?:o|a) (?:senhor|senhora|sr|sra)(?![a-z])/,
  /(?<![a-z])(?:o nome|a indicacao) d[oa] (?:senhor|senhora|sr|sra)(?![a-z])/,
  /(?<![a-z])aprova a (?:escolha|indicacao)(?![a-z])/,
  /(?<![a-z])escolha de (?:autoridade|chefe de missao)/,
  /(?<![a-z])indicacao para (?:chefiar|compor|exercer|o cargo)(?![a-z])/,
];

export function tipoDaVotacao(votacao: VotacaoParaClassificar): TipoDeVotacao {
  const descricao = normalizarTexto(votacao.descricao);
  const objeto = descricao.replace(ABERTURA, '');
  if (OBJETO_DE_PROCEDIMENTO.test(objeto) || PROCEDIMENTO_NA_DESCRICAO.some((r) => r.test(descricao))) {
    return 'procedimento';
  }
  const texto = `${normalizarTexto(votacao.proposicao?.ementa ?? '')} ${descricao}`;
  if (AUTORIDADE.some((r) => r.test(texto))) return 'autoridade';
  return 'decisao';
}

/**
 * Palavras de cada tema, já sem acento. Regras da lista:
 * - `palavra` casa com a palavra inteira (ou com a expressão inteira, se tiver espaços);
 * - `prefixo*` casa com qualquer palavra que comece assim (`hospita*`: hospital, hospitalar);
 * - `^expressao` só casa no começo da ementa (`^denomina*`: "Denomina o viaduto…").
 * Uma votação pode ter vários temas; a que não cita nenhuma palavra fica em "outros assuntos".
 * Em ordem alfabética do nome, que é a ordem em que o site mostra.
 */
export const TEMAS = [
  {
    id: 'campo',
    nome: 'Agro e campo',
    palavras: ['agricult*', 'agropecuari*', 'agronegocio', 'agrari*', 'agricola*', 'rural', 'rurais', 'pecuari*', 'pesca', 'pescador*', 'pesqueir*', 'aquicultura', 'safra*', 'agrotox*', 'defensivos agricolas', 'irrigac*', 'leite', 'gado', 'bovin*', 'sement*', 'fertilizante*'],
  },
  {
    id: 'social',
    nome: 'Assistência social, crianças e idosos',
    palavras: ['assistencia social', 'assistencial', 'assistenciais', 'bolsa familia', 'pobreza', 'fome', 'seguranca alimentar', 'crianca*', 'adolescen*', 'infancia', 'infantil', 'infantis', 'idoso*', 'idosa*', 'deficiencia', 'deficiencias', 'deficient*', 'autis*', 'cuidador*', 'beneficio de prestacao continuada', 'bpc', 'cadastro unico', 'cadunico', 'vulnerab*', 'juventude', 'jovem', 'jovens', 'orfa*', 'orfao', 'acolhimento'],
  },
  {
    id: 'cidades',
    nome: 'Cidades, moradia e saneamento',
    palavras: ['moradia*', 'habitac*', 'minha casa', 'saneamento', 'esgot*', 'agua', 'aguas', 'urban*', 'cidade', 'cidades', 'regularizacao fundiaria', 'aluguel', 'alugueis', 'condominio*', 'iluminacao publica', 'pavimenta*', 'drenagem', 'enchente*', 'inundac*', 'defesa civil', 'desastre*', 'calamidade*', 'imovel', 'imoveis'],
  },
  {
    id: 'consumidor',
    nome: 'Consumidor e serviços',
    palavras: ['consumidor*', 'procon', 'tarifa*', 'conta de luz', 'contas de luz', 'telefon*', 'telecomunica*', 'plano de saude', 'planos de saude', 'cobranca*', 'superendividamento', 'endividamento', 'consignad*', 'bancari*', 'reembolso*'],
  },
  {
    id: 'cultura',
    nome: 'Cultura, esporte e turismo',
    palavras: ['cultur*', 'artist*', 'arte', 'artes', 'musica*', 'musical', 'musicais', 'cinema*', 'audiovisua*', 'patrimonio cultural', 'patrimonio historico', 'museu*', 'biblioteca*', 'esport*', 'desport*', 'atleta*', 'futebol', 'olimpi*', 'paralimpi*', 'copa do mundo', 'turis*', 'carnava*', 'festival*', 'circo*', 'teatro*'],
  },
  {
    id: 'direitos',
    nome: 'Direitos e igualdade',
    palavras: ['direitos humanos', 'igualdade', 'racial', 'raciais', 'racismo', 'indigena*', 'povos originarios', 'quilombol*', 'discrimina*', 'preconceito*', 'lgbt*', 'homofobia', 'transfobia', 'liberdade de expressao', 'liberdade religiosa', 'liberdade de imprensa', 'refugiad*', 'migrante*', 'imigra*', 'escravo', 'escrava', 'escravidao', 'tortura', 'populacao negra', 'acessibilidade', 'intolerancia'],
  },
  {
    id: 'economia',
    nome: 'Economia e impostos',
    palavras: ['tribut*', 'imposto*', 'icms', 'ipi', 'iss', 'iptu', 'ipva', 'itr', 'cofins', 'pis', 'pasep', 'csll', 'irpf', 'irpj', 'cbs', 'ibs', 'aliquota*', 'isencao', 'isencoes', 'renuncia de receita', 'renuncias de receita', 'orcament*', 'fiscal', 'fiscais', 'divida*', 'credito extraordinario', 'creditos extraordinarios', 'credito suplementar', 'credito especial', 'economi*', 'macroeconomi*', 'empresa*', 'empresari*', 'microempre*', 'empreended*', 'simples nacional', 'mei', 'banco central', 'juros', 'inflacao', 'cambi*', 'comercio', 'aduan*', 'industria*', 'exportac*', 'importac*', 'concorrencia', 'valores mobiliarios', 'falencia*', 'recuperacao judicial'],
  },
  {
    id: 'educacao',
    nome: 'Educação',
    palavras: ['educa*', 'escola*', 'ensino', 'professor*', 'estudant*', 'aluno*', 'aluna*', 'universidad*', 'universitari*', 'creche*', 'enem', 'fies', 'prouni', 'alfabetiza*', 'merenda', 'pedagog*', 'docente*', 'magisterio'],
  },
  {
    id: 'energia',
    nome: 'Energia e mineração',
    palavras: ['energia', 'energetic*', 'eletric*', 'petroleo', 'gas natural', 'gas de cozinha', 'combustive*', 'biocombust*', 'etanol', 'biodiesel', 'hidrogenio', 'minera*', 'minerio*', 'petrobras', 'eolic*', 'solar', 'nuclear', 'hidreletric*', 'pre-sal', 'oleodut*', 'gasodut*', 'carvao'],
  },
  {
    id: 'gestao',
    nome: 'Gestão pública e transparência',
    palavras: ['administracao publica', 'servidor publico', 'servidores publicos', 'servico publico', 'servicos publicos', 'licitac*', 'contratacao publica', 'contratacoes publicas', 'contratos administrativos', 'transparencia', 'acesso a informacao', 'dados abertos', 'improbidade', 'corrupc*', 'controle interno', 'tribunal de contas', 'tcu', 'concurso publico', 'concursos publicos', 'cargos em comissao', 'criacao de cargos', 'cria cargos', 'agencia reguladora', 'agencias reguladoras', 'estatais', 'desburocratiza*'],
  },
  {
    id: 'homenagens',
    nome: 'Homenagens e datas',
    palavras: ['dia nacional', 'semana nacional', 'mes nacional', 'institui o dia', 'institui a semana', '^denomina*', 'confere o titulo', 'titulo de capital', 'capital nacional', 'inscreve o nome', 'inscricao do nome', 'livro dos herois', 'patrono', 'patrona', 'homenage*', 'feriado*', 'data comemorativa', 'datas comemorativas', 'calendario oficial', 'calendario nacional', 'efemeride*'],
  },
  {
    id: 'justica',
    nome: 'Justiça e Judiciário',
    palavras: ['judiciari*', 'judicial', 'judiciais', 'tribunal', 'tribunais', 'juiz', 'juizes', 'juiza', 'juizas', 'magistra*', 'ministerio publico', 'defensoria*', 'codigo civil', 'processo civil', 'processo penal', 'codigo de processo', 'advoca*', 'advogad*', 'cartorio*', 'notari*', 'supremo tribunal', 'justica', 'stf', 'stj', 'cnj', 'cnmp', 'arbitragem'],
  },
  {
    id: 'ambiente',
    nome: 'Meio ambiente e clima',
    palavras: ['ambient*', 'desmat*', 'floresta*', 'florestal', 'florestais', 'poluic*', 'poluent*', 'clima', 'climatic*', 'residuo*', 'recicla*', 'lixo', 'queimada*', 'incendio florestal', 'incendios florestais', 'bioma*', 'amazonia', 'amazonica', 'pantanal', 'cerrado', 'caatinga', 'mata atlantica', 'carbono', 'emissoes', 'sustentav*', 'bioeconomia', 'animal', 'animais', 'fauna', 'flora', 'unidade de conservacao', 'unidades de conservacao', 'recursos hidricos'],
  },
  {
    id: 'mulheres',
    nome: 'Mulheres',
    palavras: ['mulher', 'mulheres', 'femini*', 'gestante*', 'gravid*', 'matern*', 'parturiente*', 'lactante*', 'maria da penha', 'violencia domestica', 'misogin*', 'menstrua*'],
  },
  {
    id: 'politica',
    nome: 'Política e eleições',
    palavras: ['eleic*', 'eleitora*', 'eleitor', 'eleitores', 'partido politico', 'partidos politicos', 'fundo partidario', 'campanha eleitoral', 'campanhas eleitorais', 'reforma politica', 'regimento interno', 'fake news', 'desinformac*', 'voto aberto', 'emenda parlamentar', 'emendas parlamentares', 'mandato*', 'inelegib*', 'plebiscito*', 'referendo*', 'urna*'],
  },
  {
    id: 'previdencia',
    nome: 'Previdência e aposentadoria',
    palavras: ['previdenc*', 'aposentad*', 'aposentar', 'inss', 'pensao por morte', 'pensoes por morte', 'pensao especial', 'pensoes especiais', 'pensionista*', 'regime proprio'],
  },
  {
    id: 'exterior',
    nome: 'Relações exteriores e defesa',
    palavras: ['tratado*', 'acordo entre', 'acordo de cooperacao', 'convencao sobre', 'convencao interamericana', 'convencao internacional', 'relacoes exteriores', 'diplomat*', 'embaixad*', 'consulad*', 'forcas armadas', 'defesa nacional', 'servico militar', 'exercito', 'marinha', 'aeronautica', 'fronteira*', 'mercosul', 'cooperacao internacional', 'cooperacao juridica internacional', 'auxilio juridico mutuo', 'republica federativa do brasil e', 'onu'],
  },
  {
    id: 'saude',
    nome: 'Saúde',
    palavras: ['saude', 'sus', 'hospita*', 'medicament*', 'medicac*', 'medico', 'medicos', 'medica', 'medicas', 'medicina', 'enferm*', 'vacina*', 'doenca*', 'epidemi*', 'pandemi*', 'sanitari*', 'farmac*', 'cancer', 'oncolog*', 'paciente*', 'cirurgi*', 'odontolog*', 'telessaude', 'anvisa', 'obesidade', 'dengue', 'hiv', 'aids'],
  },
  {
    id: 'seguranca',
    nome: 'Segurança pública',
    palavras: ['seguranca publica', 'polici*', 'crime', 'crimes', 'crimina*', 'penal', 'penais', 'penas', 'presidi*', 'penitenciari*', 'prisional', 'prisao', 'prisoes', 'arma de fogo', 'armas de fogo', 'armamento*', 'trafico', 'milicia*', 'homicidio*', 'latrocinio*', 'roubo*', 'furto*', 'estupro*', 'guarda municipal', 'guardas municipais', 'bombeiro*', 'seguranca privada', 'drogas', 'entorpecente*', 'violencia'],
  },
  {
    id: 'tecnologia',
    nome: 'Tecnologia, ciência e internet',
    palavras: ['internet', 'digita*', 'tecnolog*', 'inteligencia artificial', 'dados pessoais', 'protecao de dados', 'redes sociais', 'rede social', 'ciber*', 'software*', 'inovac*', 'ciencia', 'ciencias', 'cientific*', 'telecomunica*', 'criptoativo*', 'computac*', 'algoritmo*', 'semicondutor*', 'startup*', 'satelite*', 'espacial'],
  },
  {
    id: 'trabalho',
    nome: 'Trabalho e emprego',
    palavras: ['trabalh*', 'emprego*', 'desemprego', 'empregad*', 'salari*', 'clt', 'sindica*', 'aprendiz*', 'estagio', 'estagios', 'estagiario*', 'fgts', 'jornada'],
  },
  {
    id: 'transporte',
    nome: 'Transporte e trânsito',
    palavras: ['transport*', 'de transito', 'no transito', 'do transito', 'rodovi*', 'ferrovi*', 'hidrovi*', 'estrada*', 'aeroport*', 'aviacao', 'aereo', 'aereos', 'aerea', 'aereas', 'onibus', 'veicul*', 'motorist*', 'caminhone*', 'carteira nacional de habilitacao', 'codigo de transito', 'ciclovi*', 'bicicleta*', 'mobilidade', 'portos', 'portuari*', 'passe livre', 'pedagio*', 'frete*'],
  },
] as const satisfies readonly { id: string; nome: string; palavras: readonly string[] }[];

export type IdTema = (typeof TEMAS)[number]['id'];
export type Tema = (typeof TEMAS)[number];

/** Filtro para as votações sem nenhum tema reconhecido. */
export const OUTROS_ASSUNTOS = 'outros' as const;

export function ehIdTema(valor: string): valor is IdTema {
  return TEMAS.some((t) => t.id === valor);
}

interface NoTrie {
  filhos: (NoTrie | undefined)[];
  exatos: number[] | null;
  prefixos: number[] | null;
  inicioExatos: number[] | null;
  inicioPrefixos: number[] | null;
}

const INVALIDO = 255;
const TAMANHO_ALFABETO = 38; // a-z (26) + 0-9 (10) + ' ' (1) + '-' (1)
const INDICE_CARACTERE = new Uint8Array(128).fill(INVALIDO);
for (let c = 97; c <= 122; c++) INDICE_CARACTERE[c] = c - 97; // a-z -> 0..25
for (let c = 48; c <= 57; c++) INDICE_CARACTERE[c] = 26 + (c - 48); // 0-9 -> 26..35
INDICE_CARACTERE[32] = 36; // ' '
INDICE_CARACTERE[45] = 37; // '-'

function ehCaractereDePalavra(codigo: number): boolean {
  return (codigo >= 97 && codigo <= 122) || (codigo >= 48 && codigo <= 57);
}

function criarNoTrie(): NoTrie {
  return {
    filhos: new Array<NoTrie | undefined>(TAMANHO_ALFABETO),
    exatos: null,
    prefixos: null,
    inicioExatos: null,
    inicioPrefixos: null,
  };
}

function adicionarTema(lista: number[] | null, indiceTema: number): number[] {
  if (lista === null) return [indiceTema];
  if (!lista.includes(indiceTema)) lista.push(indiceTema);
  return lista;
}

function construirTrieDeTemas(): NoTrie {
  const raiz = criarNoTrie();
  for (let indiceTema = 0; indiceTema < TEMAS.length; indiceTema++) {
    const tema = TEMAS[indiceTema];
    if (tema === undefined) continue;
    for (const palavra of tema.palavras) {
      const noComeco = palavra.startsWith('^');
      const prefixo = palavra.endsWith('*');
      const miolo = palavra.slice(noComeco ? 1 : 0, prefixo ? -1 : undefined);
      let no = raiz;
      for (let i = 0; i < miolo.length; i++) {
        const codigo = miolo.charCodeAt(i);
        const slot = codigo < 128 ? (INDICE_CARACTERE[codigo] ?? INVALIDO) : INVALIDO;
        if (slot === INVALIDO) {
          throw new Error(`Caractere não suportado no padrão de tema "${palavra}": "${miolo[i]}"`);
        }
        let proximo = no.filhos[slot];
        if (proximo === undefined) {
          proximo = criarNoTrie();
          no.filhos[slot] = proximo;
        }
        no = proximo;
      }
      if (noComeco) {
        if (prefixo) {
          no.inicioPrefixos = adicionarTema(no.inicioPrefixos, indiceTema);
        } else {
          no.inicioExatos = adicionarTema(no.inicioExatos, indiceTema);
        }
      } else if (prefixo) {
        no.prefixos = adicionarTema(no.prefixos, indiceTema);
      } else {
        no.exatos = adicionarTema(no.exatos, indiceTema);
      }
    }
  }
  return raiz;
}

const TRIE_DE_TEMAS = construirTrieDeTemas();
const TEMAS_MARCADOS = new Uint32Array(TEMAS.length);
let geracaoDeBusca = 0;

function marcarTemas(indices: readonly number[], geracao: number): boolean {
  let marcouNovo = false;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    if (idx !== undefined && TEMAS_MARCADOS[idx] !== geracao) {
      TEMAS_MARCADOS[idx] = geracao;
      marcouNovo = true;
    }
  }
  return marcouNovo;
}

/**
 * Temas pela ementa da proposição (ou pela descrição da votação, quando não há ementa),
 * na ordem de `TEMAS`. Lista vazia = "outros assuntos".
 */
export function temasDaVotacao(votacao: VotacaoParaClassificar): IdTema[] {
  const texto = normalizarTexto(votacao.proposicao?.ementa || votacao.descricao);
  const tamanho = texto.length;
  if (tamanho === 0) return [];

  geracaoDeBusca += 1;
  if (geracaoDeBusca === 0xffffffff) {
    TEMAS_MARCADOS.fill(0);
    geracaoDeBusca = 1;
  }
  const geracao = geracaoDeBusca;
  let temAlgum = false;
  let anteriorEhPalavra = false;
  const filhosRaiz = TRIE_DE_TEMAS.filhos;

  for (let i = 0; i < tamanho; i++) {
    const codigo = texto.charCodeAt(i);
    const atualEhPalavra = ehCaractereDePalavra(codigo);
    if (!anteriorEhPalavra && codigo < 128) {
      const slotInicial = INDICE_CARACTERE[codigo];
      if (slotInicial !== undefined && slotInicial !== INVALIDO) {
        let no: NoTrie | undefined = filhosRaiz[slotInicial];
        const noComeco = i === 0;
        let j = i + 1;
        while (no !== undefined) {
          if (no.prefixos !== null && marcarTemas(no.prefixos, geracao)) {
            temAlgum = true;
          }
          if (noComeco && no.inicioPrefixos !== null && marcarTemas(no.inicioPrefixos, geracao)) {
            temAlgum = true;
          }
          if ((no.exatos !== null || (noComeco && no.inicioExatos !== null)) && (j === tamanho || !ehCaractereDePalavra(texto.charCodeAt(j)))) {
            if (no.exatos !== null && marcarTemas(no.exatos, geracao)) {
              temAlgum = true;
            }
            if (noComeco && no.inicioExatos !== null && marcarTemas(no.inicioExatos, geracao)) {
              temAlgum = true;
            }
          }
          if (j === tamanho) break;
          const proxCodigo = texto.charCodeAt(j);
          if (proxCodigo >= 128) break;
          const proxSlot = INDICE_CARACTERE[proxCodigo];
          if (proxSlot === undefined || proxSlot === INVALIDO) break;
          no = no.filhos[proxSlot];
          j += 1;
        }
      }
    }
    anteriorEhPalavra = atualEhPalavra;
  }

  if (!temAlgum) return [];
  const resultado: IdTema[] = [];
  for (let i = 0; i < TEMAS.length; i++) {
    const tema = TEMAS[i];
    if (tema !== undefined && TEMAS_MARCADOS[i] === geracao) {
      resultado.push(tema.id);
    }
  }
  return resultado;
}
