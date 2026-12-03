-- Leitura pública pela Data API do Supabase (o site usa a chave publicável, que age como o papel anon).
--
-- Desde 30/05/2026, projetos novos do Supabase não dão mais privilégio nenhum nas tabelas novas do
-- schema public: sem GRANT, a API responde 42501 (permission denied) mesmo com RLS ligado e política
-- de leitura. O GRANT decide se o papel pode tocar na tabela; o RLS decide quais linhas ele vê.
--
-- O site só precisa ler. Quem escreve são os jobs, pela conexão direta (papel postgres), então nenhum
-- papel público ganha escrita. Em projetos antigos, que já tinham o privilégio automático, este comando
-- não muda nada. Regra daqui em diante: tabela nova → GRANT e política de leitura na mesma migração.

grant select on
  public.parlamentar,
  public.votacao,
  public.voto,
  public.candidato_tse,
  public.vinculo_parlamentar
to anon, authenticated;
