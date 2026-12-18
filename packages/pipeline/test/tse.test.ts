import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ArquivoCandidatos,
  contarEleitos,
  fonteTse,
  lerCandidatos,
  resumoCandidatos,
  urlDatasetTse,
} from '../src/tse/candidatos.js';
import { conferirEleitos, tituloAnotacaoSituacao } from '../src/tse-cli.js';
import { decodificarLatin1, linhasCsv } from '../src/tse/csv.js';
import { gravarCandidatos } from '../src/tse/gravar-candidatos.js';
import { ErroFormato } from '../src/validar.js';
import { bancoEmMemoria, contar } from './banco-apoio.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
/** Fixture sintética (Latin-1) com o cabeçalho real do TSE de 07/10/2026; pessoas e partidos fictícios. */
const bytes = readFileSync(path.join(AQUI, 'fixtures', 'tse-consulta-cand-2026-sintetico.csv'));
const texto = decodificarLatin1(bytes);

function serializar(linhas: string[][]): string {
  return linhas.map((l) => l.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

describe('CSV do TSE', () => {
  it('aspas, aspas duplicadas, ";" dentro de aspas, \\r\\n e \\n', () => {
    const csv = '"a";"b ""c"";d";3\r\n"x;y";;"z"\n"última"';
    expect([...linhasCsv(csv)]).toEqual([
      ['a', 'b "c";d', '3'],
      ['x;y', '', 'z'],
      ['última'],
    ]);
    expect(() => [...linhasCsv('"aberta;sem fim\n')]).toThrow(/aspas não fechadas/);
  });

  it('cobre quebras internas, \\r isolado, linhas vazias, separador no fim e aspas no meio do campo', () => {
    // Quebra de linha dentro de campo entre aspas + aspas duplicadas consecutivas
    expect([...linhasCsv('"linha 1\nlinha 2";"a""""b";c\r\n"d\r\ne";f')]).toEqual([
      ['linha 1\nlinha 2', 'a""b', 'c'],
      ['d\r\ne', 'f'],
    ]);
    // \r isolado e linhas vazias ignoradas
    expect([...linhasCsv('\r\n\n\ra;b\rc;d\r\n\r\ne;f\n')]).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ]);
    // Separador no fim da linha e no fim do arquivo
    expect([...linhasCsv('a;b;\n"c";')]).toEqual([
      ['a', 'b', ''],
      ['c', ''],
    ]);
    expect([...linhasCsv(';')]).toEqual([['', '']]);
    expect([...linhasCsv('')]).toEqual([]);
    expect([...linhasCsv('""')]).toEqual([]);
    expect([...linhasCsv('""\n')]).toEqual([]);
    // Aspas literais no meio de campo sem aspas e texto após aspa de fechamento
    expect([...linhasCsv('a"b;c""d;"e"f')]).toEqual([['a"b', 'c""d', 'ef']]);
    // Número de linha em aspas não fechadas (incluindo quebras internas)
    expect(() => [...linhasCsv('a;b\nc;d\n"aberta')]).toThrow('CSV: aspas não fechadas a partir da linha 3');
    expect(() => [...linhasCsv('a;b\r\n"linha 2\nlinha 3\nlinha 4')]).toThrow(
      'CSV: aspas não fechadas a partir da linha 4',
    );
    expect(() => [...linhasCsv('a;b\n"a""b\nsem fim')]).toThrow('CSV: aspas não fechadas a partir da linha 3');
  });

  it('decodifica Latin-1 (acentos de 1 byte)', () => {
    expect(bytes.toString('utf8')).toContain('\uFFFD'); // como UTF-8, os acentos quebram
    expect(texto).toContain('ANA DA SAÚDE');
  });
});

describe('candidatos do TSE (guiado pelo cabeçalho)', () => {
  it('lê só deputados federais e senadores, com a situação da totalização', () => {
    const leitura = lerCandidatos(texto);
    expect(leitura).toMatchObject({ linhas: 10, foraDoEscopo: 3, avisos: [] });
    expect(leitura.candidatos.map((c) => [c.cargo, c.uf, c.situacaoTotalizacao])).toEqual([
      ['deputado_federal', 'MG', 'ELEITO POR QP'],
      ['deputado_federal', 'MG', 'ELEITO POR MÉDIA'],
      ['deputado_federal', 'MG', 'SUPLENTE'],
      ['deputado_federal', 'SP', 'NÃO ELEITO'],
      ['deputado_federal', 'SP', null], // #NULO: sem totalização
      ['senador', 'MG', 'ELEITO'],
      ['senador', 'SP', 'NÃO ELEITO'],
    ]);
    expect(leitura.candidatos[1]).toEqual({
      sqCandidato: '130000000002',
      ano: 2026,
      cargo: 'deputado_federal',
      uf: 'MG',
      numero: 2222,
      nomeUrna: 'BRUNO "DO POVO"',
      nomeCivil: 'BRUNO EXEMPLO; JÚNIOR',
      partido: 'PXB',
      federacao: 'FED X',
      cdSituacaoTotalizacao: 3,
      situacaoTotalizacao: 'ELEITO POR MÉDIA',
      geradoEmTse: '2026-10-07T09:59:27',
    });
    expect(leitura.candidatos[0]?.federacao).toBeNull();
    expect(contarEleitos(leitura.candidatos)).toEqual({ deputado_federal: 2, senador: 1 });
  });

  it('não carrega dados pessoais do arquivo (CPF, título, e-mail, nascimento)', () => {
    const json = JSON.stringify(lerCandidatos(texto));
    for (const proibido of ['00000000000', '000000000000', 'NÃO DIVULGÁVEL', '01/01/1980', 'Cpf', 'cpf']) {
      expect(json).not.toContain(proibido);
    }
  });

  it('nome social, quando informado, substitui o nome de registro (que não é guardado)', () => {
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0]!;
    const comSocial = [...linhas[1]!];
    comSocial[cab.indexOf('NM_SOCIAL_CANDIDATO')] = 'ANA SOCIAL DE SOUZA';
    const leitura = lerCandidatos(serializar([cab, comSocial, linhas[2]!]));
    expect(leitura.candidatos.map((c) => c.nomeCivil)).toEqual(['ANA SOCIAL DE SOUZA', 'BRUNO EXEMPLO; JÚNIOR']);
    expect(JSON.stringify(leitura)).not.toContain('ANA FICTÍCIA DE SOUZA');
  });

  it('a ordem das colunas não importa; coluna obrigatória ausente é erro', () => {
    const linhas = [...linhasCsv(texto)];
    const ordem = linhas[0]!.map((_, i) => i).reverse();
    const invertido = serializar(linhas.map((l) => ordem.map((i) => l[i]!)));
    expect(lerCandidatos(invertido).candidatos).toEqual(lerCandidatos(texto).candidatos);

    const semSituacao = linhas.map((l) => l.filter((_, i) => linhas[0]![i] !== 'DS_SIT_TOT_TURNO'));
    expect(() => lerCandidatos(serializar(semSituacao))).toThrow(ErroFormato);
    expect(() => lerCandidatos(serializar(semSituacao))).toThrow(/DS_SIT_TOT_TURNO/);
  });

  it('avisa sobre código de situação novo, divergente, SQ repetido e linha quebrada', () => {
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0]!;
    const col = (nome: string) => cab.indexOf(nome);
    const copia = (i: number, mudar: Record<string, string>) => {
      const l = [...linhas[i]!];
      for (const [k, v] of Object.entries(mudar)) l[col(k)] = v;
      return l;
    };
    const csv = serializar([
      cab,
      copia(1, { CD_SIT_TOT_TURNO: '9', DS_SIT_TOT_TURNO: 'NOVA SITUAÇÃO' }),
      copia(2, { DS_SIT_TOT_TURNO: 'ELEITA POR MÉDIA' }),
      copia(3, {}),
      copia(3, { NM_URNA_CANDIDATO: 'OUTRO NOME' }),
      linhas[4]!.slice(0, 10),
    ]);
    const { candidatos, avisos } = lerCandidatos(csv);
    expect(avisos.map((a) => a.tipo).sort()).toEqual([
      'candidato_repetido',
      'linha_invalida',
      'situacao_desconhecida',
      'situacao_divergente',
    ]);
    expect(candidatos).toHaveLength(3);
    expect(candidatos[0]?.situacaoTotalizacao).toBe('NOVA SITUAÇÃO'); // guarda o texto oficial
  });

  it('rejeita SQ_CANDIDATO com mais de 20 dígitos tanto na leitura do CSV quanto no schema ArquivoCandidatos', () => {
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0]!;
    const longa = [...linhas[1]!];
    longa[cab.indexOf('SQ_CANDIDATO')] = '9'.repeat(21);
    const { candidatos, avisos } = lerCandidatos(serializar([cab, longa]));
    expect(candidatos).toHaveLength(0);
    expect(avisos.map((a) => a.tipo)).toEqual(['linha_invalida', 'nenhum_candidato']);
    expect(avisos[0]?.detalhe).toContain('SQ_CANDIDATO');

    const base = lerCandidatos(texto);
    expect(
      ArquivoCandidatos.safeParse({
        ano: 2026,
        candidatos: [{ ...base.candidatos[0]!, sqCandidato: '9'.repeat(21) }],
      }).success,
    ).toBe(false);
  });

  it('limita avisos detalhados a 5 por tipo e registra a contagem exata do excedente', () => {
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0] ?? [];
    const modelo = linhas[1] ?? [];
    const curta = (linhas[4] ?? []).slice(0, 10);
    const col = (nome: string) => cab.indexOf(nome);
    const copia = (mudar: Record<string, string>) => {
      const l = [...modelo];
      for (const [k, v] of Object.entries(mudar)) l[col(k)] = v;
      return l;
    };
    const invalidas = Array.from({ length: 200 }, () => curta);
    const situacoesNovas = Array.from({ length: 8 }, (_, idx) =>
      copia({
        SQ_CANDIDATO: String(990000000000 + idx),
        CD_SIT_TOT_TURNO: '9',
        DS_SIT_TOT_TURNO: 'NOVA SITUAÇÃO',
      }),
    );
    const csv = serializar([cab, ...invalidas, ...situacoesNovas]);
    const { avisos, candidatos } = lerCandidatos(csv);

    expect(candidatos).toHaveLength(8);
    const deLinhaInvalida = avisos.filter((a) => a.tipo === 'linha_invalida');
    expect(deLinhaInvalida).toHaveLength(6);
    expect(deLinhaInvalida[5]).toEqual({ tipo: 'linha_invalida', detalhe: '… e mais 195' });

    const deSituacaoNova = avisos.filter((a) => a.tipo === 'situacao_desconhecida');
    expect(deSituacaoNova).toHaveLength(6);
    expect(deSituacaoNova[5]).toEqual({ tipo: 'situacao_desconhecida', detalhe: '… e mais 3' });

    // Preserva a ordem de inserção dos tipos
    expect(avisos.map((a) => a.tipo)).toEqual([
      ...Array(6).fill('linha_invalida'),
      ...Array(6).fill('situacao_desconhecida'),
    ]);
  });

  it('resumo para a página da execução: só contagens, com a fonte', () => {
    const md = resumoCandidatos(lerCandidatos(texto));
    expect(md).toContain('## Candidatos do TSE 2026');
    expect(md).toContain('| ELEITO POR QP | 1 |');
    expect(md).toContain('| sem totalização \\(#NULO\\) | 1 |');
    expect(md).toContain('| MG | 2 / 3 | 1 / 1 |');
    expect(md).toContain('| SP | 0 / 2 | 0 / 1 |');
    expect(md).toContain(fonteTse(2026));
    expect(md).not.toContain('ANA FICTÍCIA'); // nenhum nome no resumo
  });

  it('escapa pipes, links e quebras de linha em situações e avisos no resumo', () => {
    const injecao = 'ELEITO | [inert-marker](https://example.invalid)';
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0]!;
    const modificada = [...linhas[1]!];
    modificada[cab.indexOf('DS_SIT_TOT_TURNO')] = injecao;
    const leitura = lerCandidatos(serializar([cab, modificada]));
    const md = resumoCandidatos(leitura);

    expect(md).not.toContain(`| ${injecao} | 1 |`);
    expect(md).not.toContain('[inert-marker](https://example.invalid)');
    expect(md).toContain('| ELEITO \\| \\[inert-marker\\]\\(https://example.invalid\\) | 1 |');
    expect(leitura.candidatos[0]?.situacaoTotalizacao).toBe(injecao); // dado bruto preservado
  });

  it('suporta outros anos de eleição federal (ex.: 2030) e rejeita anos inválidos (ex.: 2028)', () => {
    const linhas = [...linhasCsv(texto)];
    const cab = linhas[0]!;
    const iAno = cab.indexOf('ANO_ELEICAO');
    const texto2030 = serializar([
      cab,
      ...linhas.slice(1).map((l) => l.map((v, i) => (i === iAno && v === '2026' ? '2030' : v))),
    ]);
    const leitura2030 = lerCandidatos(texto2030, 2030);
    expect(leitura2030.ano).toBe(2030);
    expect(leitura2030.candidatos).toHaveLength(7);
    expect(leitura2030.candidatos.every((c) => c.ano === 2030)).toBe(true);

    const md2030 = resumoCandidatos(leitura2030);
    expect(md2030).toContain('## Candidatos do TSE 2030');
    expect(md2030).toContain(urlDatasetTse(2030));
    expect(md2030).not.toContain('2026');

    expect(() => lerCandidatos(texto, 2028)).toThrow(/inválido/);
    expect(() => urlDatasetTse(2028)).toThrow(/inválido/);
  });

  it('tse-cli: confere 54 senadores em 2026 e 27 em 2030 e gera avisos com o ano correto', () => {
    expect(conferirEleitos(2026, { deputado_federal: 513, senador: 54 })).toBeNull();
    expect(conferirEleitos(2026, { deputado_federal: 513, senador: 27 })).toContain('513 deputados federais e 54 senadores');

    expect(conferirEleitos(2030, { deputado_federal: 513, senador: 27 })).toBeNull();
    expect(conferirEleitos(2030, { deputado_federal: 513, senador: 54 })).toContain('513 deputados federais e 27 senadores');
    expect(() => conferirEleitos(2028, { deputado_federal: 513, senador: 27 })).toThrow(/inválido/);

    expect(tituloAnotacaoSituacao(2026, 'senador')).toBe('TSE 2026 — senador por situação');
    expect(tituloAnotacaoSituacao(2030, 'deputado_federal')).toBe('TSE 2030 — deputado federal por situação');
  });

  it('ArquivoCandidatos rejeita ano fora de 2018..2100, numero <= 0 e totalização desemparelhada', () => {
    const candidatoBase = lerCandidatos(texto).candidatos[0]!;
    expect(ArquivoCandidatos.safeParse({ ano: 2026, candidatos: [candidatoBase] }).success).toBe(true);
    expect(
      ArquivoCandidatos.safeParse({
        ano: 2026,
        candidatos: [{ ...candidatoBase, cdSituacaoTotalizacao: null, situacaoTotalizacao: null }],
      }).success,
    ).toBe(true);

    expect(ArquivoCandidatos.safeParse({ ano: 2017, candidatos: [] }).success).toBe(false);
    expect(ArquivoCandidatos.safeParse({ ano: 2101, candidatos: [] }).success).toBe(false);
    expect(ArquivoCandidatos.safeParse({ ano: 2026, candidatos: [{ ...candidatoBase, ano: 2017 }] }).success).toBe(false);
    expect(ArquivoCandidatos.safeParse({ ano: 2026, candidatos: [{ ...candidatoBase, ano: 2101 }] }).success).toBe(false);
    expect(ArquivoCandidatos.safeParse({ ano: 2026, candidatos: [{ ...candidatoBase, numero: 0 }] }).success).toBe(false);
    expect(ArquivoCandidatos.safeParse({ ano: 2026, candidatos: [{ ...candidatoBase, numero: -10 }] }).success).toBe(false);
    expect(
      ArquivoCandidatos.safeParse({
        ano: 2026,
        candidatos: [{ ...candidatoBase, cdSituacaoTotalizacao: 1, situacaoTotalizacao: null }],
      }).success,
    ).toBe(false);
    expect(
      ArquivoCandidatos.safeParse({
        ano: 2026,
        candidatos: [{ ...candidatoBase, cdSituacaoTotalizacao: null, situacaoTotalizacao: 'ELEITO' }],
      }).success,
    ).toBe(false);
  });

  it('lerCandidatos emite aviso nenhum_candidato quando há linhas mas nenhum candidato no escopo', () => {
    const leitura = lerCandidatos(texto, 2030);
    expect(leitura.linhas).toBe(10);
    expect(leitura.foraDoEscopo).toBe(10);
    expect(leitura.candidatos).toEqual([]);
    expect(leitura.avisos).toEqual([
      expect.objectContaining({
        tipo: 'nenhum_candidato',
        detalhe: expect.stringContaining('2030'),
      }),
    ]);
  });
});

describe('gravação dos candidatos (Postgres em memória com as migrações)', () => {
  let db: Awaited<ReturnType<typeof bancoEmMemoria>>;
  beforeAll(async () => {
    db = await bancoEmMemoria();
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  it('grava, repete sem duplicar e não volta para um arquivo mais antigo', async () => {
    const { candidatos } = lerCandidatos(texto);
    expect(await gravarCandidatos(db, candidatos, { tamanhoLote: 3 })).toEqual({ novos: 7, atualizados: 0, mantidos: 0 });
    expect(await gravarCandidatos(db, candidatos)).toEqual({ novos: 0, atualizados: 7, mantidos: 0 });
    const antigos = candidatos.map((c) => ({ ...c, situacaoTotalizacao: null, cdSituacaoTotalizacao: null, geradoEmTse: '2026-10-06T08:00:00' }));
    expect(await gravarCandidatos(db, antigos)).toEqual({ novos: 0, atualizados: 0, mantidos: 7 });
    expect(await contar(db, 'candidato_tse', "situacao_totalizacao = 'ELEITO POR QP'")).toBe(1);
    expect(await contar(db, 'candidato_tse', 'situacao_totalizacao is null')).toBe(1);
  });

  it('arquivo mais novo atualiza todas as 11 colunas mutáveis e preserva foto_url', async () => {
    const { candidatos } = lerCandidatos(texto);
    const original = candidatos[0]!;
    const fotoUrl = 'https://example.invalid/fotos/130000000001.jpg';
    await db.query('update public.candidato_tse set foto_url = $1 where sq_candidato = $2', [fotoUrl, original.sqCandidato]);

    const atualizado = {
      sqCandidato: original.sqCandidato,
      ano: 2030,
      cargo: 'senador' as const,
      uf: 'SP',
      numero: 555,
      nomeUrna: 'ANA ATUALIZADA',
      nomeCivil: 'ANA SOCIAL ATUALIZADA',
      partido: 'PXB',
      federacao: 'FED Z',
      cdSituacaoTotalizacao: 1,
      situacaoTotalizacao: 'ELEITO',
      geradoEmTse: '2026-10-08T14:30:00',
    };

    expect(await gravarCandidatos(db, [atualizado])).toEqual({ novos: 0, atualizados: 1, mantidos: 0 });

    const { rows } = await db.query(
      `select
        sq_candidato,
        ano,
        cargo,
        uf,
        numero,
        nome_urna,
        nome_civil,
        partido,
        federacao,
        cd_situacao_totalizacao,
        situacao_totalizacao,
        to_char(gerado_em_tse, 'YYYY-MM-DD"T"HH24:MI:SS') as gerado_em_tse,
        foto_url
      from public.candidato_tse
      where sq_candidato = $1`,
      [original.sqCandidato],
    );
    expect(rows[0]).toEqual({
      sq_candidato: original.sqCandidato,
      ano: 2030,
      cargo: 'senador',
      uf: 'SP',
      numero: 555,
      nome_urna: 'ANA ATUALIZADA',
      nome_civil: 'ANA SOCIAL ATUALIZADA',
      partido: 'PXB',
      federacao: 'FED Z',
      cd_situacao_totalizacao: 1,
      situacao_totalizacao: 'ELEITO',
      gerado_em_tse: '2026-10-08T14:30:00',
      foto_url: fotoUrl,
    });
  });

  it('visitante anônimo lê, mas não escreve', async () => {
    await db.exec('set role anon');
    try {
      expect(await contar(db, 'candidato_tse')).toBe(7);
      await expect(db.exec("delete from public.candidato_tse where uf = 'MG'")).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec('reset role');
    }
  });
});
