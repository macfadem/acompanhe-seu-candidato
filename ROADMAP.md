# Roteiro até o lançamento

Meta: site no ar até **01/02/2027**, quando toma posse a 58ª legislatura — a partir daí, quem guardou seus candidatos acompanha os eleitos.

Cada item cabe numa sessão de trabalho e vira uma branch + pull request. **Pronto quando** é o critério de aceite: o que precisa ser verdade e como conferir. As datas são metas sugeridas, não prazos.

## Referência de produto

O [Politicômetro](https://www.politicometro.org/br) (dez/2026) é a referência de como o site deve ficar: crachá com os números oficiais de cada mandato, votação com o voto de cada partido e o caminho da proposta, Congresso com pauta e filtros, tudo com a fonte e sem nota nem ranking. Ele cobre todos os cargos, do vereador ao presidente; aqui o foco continua em deputado federal e senador.

O que este projeto mantém diferente, de propósito:

- **Sem conta:** os candidatos e os eleitos de cada pessoa ficam só no aparelho dela (lá, acompanhar exige e-mail).
- **Resumo semanal com fonte em cada frase** e alertas das votações com repercussão.
- **Código aberto** (MIT), com as regras de classificação testadas e publicadas na página "Sobre".
- **Sem cor de partido** em lugar nenhum, nem nos gráficos.

## Feito

- Coleta das votações de plenário (Câmara e Senado), banco com RLS, candidatos do TSE 2026 e vínculo com a Câmara e o Senado.
- Núcleo da colinha (`packages/colinha`) e spike de notícias (GDELT).
- Site (`packages/app`) com cara de aplicativo: início por estado, busca sem acento, crachá do parlamentar (números do período e grade de registros), comparar de 2 a 5 lado a lado, votações do Congresso, página da votação e "entenda os cargos"; dados de exemplo; testes e build no CI.
- Congresso e votação no padrão da referência: tipo de cada votação (decide a proposta, escolha de autoridade, pedido ou procedimento), temas pela ementa, filtros por casa, tema, tipo e busca, paginação, "como cada partido votou" e as outras votações da mesma proposição. Regras em `packages/pipeline/src/classificacao.ts`, testadas com descrições reais.

## 1. No ar com dados reais (meta: 20/12)

- [ ] **Projeto no Supabase** (manual): criar o projeto e cadastrar os secrets, como no README. *Pronto quando* a coleta diária grava no banco.
- [ ] **Fonte do Supabase**: implementar `FonteDeDados` (`packages/app/src/fontes/modelo.ts`) lendo `parlamentar`, `votacao` e `voto` com a chave pública (anon) e o RLS, inclusive os filtros de `listarVotacoes` (tipo e tema pelas regras de `classificacao.ts`, em memória ou numa coluna calculada na gravação). *Pronto quando* `SUPABASE_URL` e `SUPABASE_ANON_KEY` trocam a fonte sem mudar nenhuma página; os testes da fonte do arquivo rodam também contra ela; nenhuma chave `service_role` chega ao site.
- [ ] **Deploy**: preview por pull request e produção no merge da `main`. *Pronto quando* cada PR ganha um link de preview.
- [ ] **Atualização sem novo deploy**: páginas em cache, revalidadas depois da coleta diária. *Pronto quando* um voto novo no banco aparece no site no mesmo dia, sem deploy.
- [ ] **Paginação dos votos do crachá** (hoje, os 50 mais recentes), com os mesmos filtros de tipo e tema do Congresso. *Pronto quando* há anterior/próxima com o total certo e o recorte tem teste.

## 2. Crachá completo de deputado e senador (meta: 10/01)

Cada item é uma coleta nova no pipeline (API oficial → modelo → migração → testes com respostas gravadas) e um bloco novo no crachá, sempre com a fonte e a data da atualização. Em ordem de valor para quem lê.

- [ ] **Orientação de bancada** (Câmara: `/votacoes/{id}/orientacoes`). *Pronto quando* a tabela "como cada partido votou" mostra o que cada liderança orientou, e o crachá conta "votou igual à orientação do partido em X de Y votações em que houve orientação" — contagem, não nota.
- [ ] **Presença nas sessões** (Câmara: presença em eventos do plenário; o Senado não publica lista de presença). *Pronto quando* o crachá mostra "presença registrada em N de M sessões deliberativas", só no período em exercício, e o texto explica por que o Senado fica sem esse número.
- [ ] **Cota parlamentar** (Câmara: `/deputados/{id}/despesas`; Senado: CEAPS). *Pronto quando* o crachá mostra o total do ano, as maiores categorias e os maiores fornecedores, com link para cada nota, e avisa que as notas entram com atraso.
- [ ] **Propostas e o que virou lei**: quantos projetos apresentou (autoria principal × coautoria) e quais viraram lei. *Pronto quando* cada número leva à lista na fonte e os temas usam as mesmas regras do Congresso.
- [ ] **Mandato e contato**: desde quando está no cargo, até quando, quantas vezes foi eleito, telefone e e-mail do gabinete. *Pronto quando* tudo vem das listas oficiais e do TSE, com a data.
- [ ] **Patrimônio declarado e contas de campanha** (TSE). *Pronto quando* o valor vem da declaração de cada eleição, sem correção, com o ano e o link — e sem a descrição dos bens (traz endereços).
- [ ] **O que está e o que não está neste crachá**: um bloco que diz, item por item, se o dado existe e quem publica. *Pronto quando* dado ausente aparece como "não disponível", nunca como zero.
- [ ] **Discursos e comissões**: quantas vezes falou no plenário (com o resumo oficial) e em quais comissões está. *Pronto quando* cada item leva à fonte.

## 3. Congresso (meta: 17/01)

- [ ] **O caminho da proposta**: apresentada → comissões → plenário de uma casa → outra casa → sanção, a partir da tramitação oficial. *Pronto quando* a página da votação mostra a situação de hoje e o link da tramitação completa.
- [ ] **Pauta e agenda do plenário**: o que está marcado para votar e as sessões da semana, nas duas casas. *Pronto quando* a aba Congresso mostra os próximos dias com a fonte de cada casa e a hora da última consulta.
- [ ] **Plenário em bolinhas** (composição da casa e o voto a voto de cada votação). Decidir antes: sem cor de partido, as bolinhas se diferenciam por forma (cheia = sim, vazada = não…). *Pronto quando* o desenho tem uma tabela equivalente para leitor de tela.
- [ ] **O que virou lei**: votações cujo resultado já foi sancionado. *Pronto quando* cada lei aponta para o texto oficial.

## 4. Meus candidatos e meus eleitos, sem conta (meta: 24/01)

- [ ] **Guardar meus candidatos**: UF e busca de candidatos do TSE 2026 por nome ou número (deputado federal e senador), com `@acompanhe/colinha`. *Pronto quando* tudo fica só no aparelho (conferido na aba Rede do navegador) e os limites por cargo valem.
- [ ] **Meus eleitos**: da lista para a página de cada eleito, pelo `vinculo_parlamentar`, com "o que mudou desde a sua última visita" (calculado no aparelho). *Pronto quando* os três casos têm teste: eleito com id, eleito novato ainda sem id e não eleito.
- [ ] **Compartilhar e importar** por link `#c=` e por arquivo. *Pronto quando*, depois de importar, o fragmento some da barra de endereço, e analytics e relatório de erros nunca registram `location.hash`.
- [ ] **Como funciona**: o que fica no aparelho e o que vai ao servidor, na página "Sobre" (que já explica as fontes, as categorias de voto e as regras de tipo e tema). *Pronto quando* cada afirmação aponta para a fonte ou para o código.
- [ ] **Card para compartilhar**: imagem do crachá e da votação (Open Graph e formato de stories), com os mesmos campos para todo mundo. *Pronto quando* o link colado no WhatsApp mostra o card e o card não tem cor de partido.

## 5. Notícias, resumo e alertas

- [ ] **Fonte de notícias**: decidir com os números do spike da GDELT (ou adiar para depois do lançamento). *Pronto quando* a decisão e os números estão no README.
- [ ] **Resumo semanal por IA** (decidido: semanal, não diário): usa só as votações da semana que decidem propostas (`tipoDaVotacao`), cada frase cita a votação de origem e nunca recomenda candidato. *Pronto quando* um verificador automático confere que toda votação e todo número citados existem nos dados, e a chave da API só existe como secret.
- [ ] **Alertas de votações importantes** (decidido: critério de repercussão na imprensa; aviso no app, push opcional). *Pronto quando* a regra tem testes com exemplos reais e o alerta aparece no app.

## 6. Lançamento (posse em 01/02/2027)

- [ ] **Acessibilidade** (WCAG 2.2 AA): teclado, contraste e leitor de tela. *Pronto quando* o axe roda no CI sem erros e o roteiro manual foi feito.
- [ ] **Segurança e privacidade**: cabeçalhos (CSP, Referrer-Policy) e política de privacidade. *Pronto quando* a CSP não usa `unsafe-inline` para scripts e um teste ponta a ponta prova que a lista de candidatos não sai do aparelho.
- [ ] **Testes ponta a ponta** (Playwright): início → parlamentar → fonte oficial; Congresso com filtros → votação; meus candidatos: guardar → compartilhar → importar. *Pronto quando* rodam no CI contra o build.
- [ ] **Desempenho**: *pronto quando* a página do parlamentar tem LCP abaixo de 2,5 s no perfil móvel do Lighthouse.
- [ ] **Posse da 58ª legislatura** (semana de 01/02): *pronto quando* a coleta e o vínculo pegam os ids novos dos eleitos.

## Depois do lançamento

- **Perguntar ao assistente (MCP)**: um servidor MCP com as mesmas consultas do site (buscar parlamentar, votos, votação, comparar), sempre devolvendo a fonte.
- **Outros cargos** (governador, deputado estadual, prefeito, vereador): cada assembleia e câmara municipal publica de um jeito.
- **Emendas parlamentares** (Portal da Transparência): para onde foi o dinheiro de cada mandato.
