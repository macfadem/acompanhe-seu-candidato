-- Substitui o índice simples voto_parlamentar_idx por um índice composto em
-- (parlamentar_id, votacao_id) para que a paginação de votos por parlamentar
-- ordenada por votacao_id use Index Scan ordenado sem Sort.
--
-- Sem CONCURRENTLY: aplicarMigracoes executa cada migração dentro de BEGIN/COMMIT.
-- Consultas filtradas apenas por parlamentar_id continuam atendidas pela coluna líder
-- do índice B-tree; consultas por votacao_id seguem usando voto_pkey.

create index if not exists voto_parlamentar_votacao_idx
  on public.voto (parlamentar_id, votacao_id);

drop index if exists public.voto_parlamentar_idx;
