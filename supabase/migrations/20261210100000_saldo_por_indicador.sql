-- Saldo por indicador no painel do consultor (pedido do Eduardo, 10/12/2026).
-- O consultor vê, para cada indicador: quantos clientes ele indicou, quantos fechou (vendas aprovadas),
-- quanto ainda deve de Pix e quanto já pagou. O dinheiro continua fora da plataforma (modelo de 27/10):
-- o consultor só marca, venda por venda, que fez o Pix do indicador.
--
-- Também entram indicadores que não estão mais (ou nunca estiveram) na carteira dele, mas têm clientes com ele
-- (ex.: indicador sem consultor cujo QR caiu nele). Quem deve Pix aparece até o saldo zerar.

alter table public.vendas add column pix_indicador_em timestamptz;
comment on column public.vendas.pix_indicador_em is 'Quando o consultor marcou que fez o Pix da parte do indicador. Vazio = ainda deve.';

-- O consultor marca (ou desmarca) que fez o Pix do indicador numa venda aprovada.
create or replace function public.marcar_pix_indicador(p_venda uuid, p_pago boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v public.vendas;
begin
  select * into v from public.vendas where id = p_venda and consultor_id = auth.uid() for update;
  if not found then raise exception 'Venda não encontrada' using errcode = 'P0001'; end if;
  if p_pago and v.status <> 'aprovado' then raise exception 'Só dá para marcar o Pix de venda aprovada' using errcode = 'P0001'; end if;
  if p_pago and v.indicador_id is null then raise exception 'Esta venda não tem indicador' using errcode = 'P0001'; end if;
  update public.vendas set pix_indicador_em = case when p_pago then coalesce(pix_indicador_em, now()) end where id = v.id;
end $$;

-- Lista do painel "Meus indicadores": carteira + quem tem cliente com o consultor.
drop function if exists public.meus_indicadores();
create function public.meus_indicadores()
returns table (id uuid, nome text, perfil text, tipo_pessoa text, canais text[], leads bigint, aprovados bigint,
  a_repassar numeric, ja_pago numeric, na_carteira boolean, consultor_desde timestamptz)
language sql stable security definer set search_path = public as $$
  with meus as (
    select i.id from public.indicadores i where i.consultor_id = auth.uid()
    union
    select l.indicador_id from public.leads l where l.consultor_id = auth.uid() and l.indicador_id is not null
    union
    select v.indicador_id from public.vendas v where v.consultor_id = auth.uid() and v.indicador_id is not null
  ),
  aprov as (
    select v.indicador_id, count(*) as n,
      coalesce(sum(s.indicador) filter (where v.pix_indicador_em is null), 0) as deve,
      coalesce(sum(s.indicador) filter (where v.pix_indicador_em is not null), 0) as pago
    from public.vendas v cross join lateral private.split_venda(v.valor_adesao, v.aliquota, v.bonificacao_pct) s
    where v.consultor_id = auth.uid() and v.status = 'aprovado' and v.indicador_id is not null
    group by v.indicador_id
  )
  select i.id, p.nome, i.perfil, p.tipo_pessoa,
    coalesce((select array_agg('CANAL ' || lpad(c.numero::text, 2, '0') order by c.numero) from public.canais c where c.indicador_id = i.id), '{}'),
    (select count(*) from public.leads l where l.indicador_id = i.id and l.consultor_id = auth.uid()),
    coalesce(a.n, 0), coalesce(a.deve, 0), coalesce(a.pago, 0),
    i.consultor_id is not distinct from auth.uid(),
    case when i.consultor_id = auth.uid() then i.consultor_desde end
  from meus m
  join public.indicadores i on i.id = m.id
  join public.profiles p on p.id = i.id
  left join aprov a on a.indicador_id = i.id
  order by 8 desc, 6 desc, 2;
$$;

-- Vendas aprovadas de um indicador com o consultor: quanto é a parte dele e se o Pix já foi feito.
create or replace function public.vendas_do_meu_indicador(p_indicador uuid)
returns table (id uuid, cliente text, data_venda date, valor_adesao numeric, valor_indicador numeric, pix_indicador_em timestamptz)
language sql stable security definer set search_path = public as $$
  select v.id, v.cliente, v.data_venda, v.valor_adesao, s.indicador, v.pix_indicador_em
  from public.vendas v cross join lateral private.split_venda(v.valor_adesao, v.aliquota, v.bonificacao_pct) s
  where v.consultor_id = auth.uid() and v.indicador_id = p_indicador and v.status = 'aprovado'
  order by (v.pix_indicador_em is null) desc, v.data_venda desc, v.created_at desc;
$$;

revoke all on function public.marcar_pix_indicador(uuid, boolean), public.meus_indicadores(), public.vendas_do_meu_indicador(uuid) from public, anon;
grant execute on function public.marcar_pix_indicador(uuid, boolean), public.meus_indicadores(), public.vendas_do_meu_indicador(uuid) to authenticated;

-- Indicador: a "planilha" dele, um consultor por linha. Só contagens e valores (LGPD: nada de dado do cliente).
--   indicados   clientes que chegaram ao consultor com os códigos do indicador
--   fechados    vendas aprovadas (Verdinho)
--   a_receber   parte do indicador nas aprovadas que o consultor ainda não marcou como paga
--   recebido    parte do indicador nas aprovadas que o consultor marcou como paga
create or replace function public.indicacoes_por_consultor()
returns table (consultor_id uuid, consultor text, consultor_foto text, meu_consultor boolean, indicados bigint,
  fechados bigint, a_receber numeric, recebido numeric, ultima_indicacao timestamptz)
language sql stable security definer set search_path = public as $$
  with l as (
    select consultor_id, count(*) as n, max(created_at) as ultima from public.leads where indicador_id = auth.uid() group by consultor_id
  ),
  v as (
    select x.consultor_id, count(*) as n,
      coalesce(sum(s.indicador) filter (where x.pix_indicador_em is null), 0) as deve,
      coalesce(sum(s.indicador) filter (where x.pix_indicador_em is not null), 0) as pago
    from public.vendas x cross join lateral private.split_venda(x.valor_adesao, x.aliquota, x.bonificacao_pct) s
    where x.indicador_id = auth.uid() and x.status = 'aprovado'
    group by x.consultor_id
  ),
  k as (select consultor_id from l union select consultor_id from v)
  select c.id, c.nome_exibicao, c.foto_url,
    c.id is not distinct from (select i.consultor_id from public.indicadores i where i.id = auth.uid()),
    coalesce(l.n, 0), coalesce(v.n, 0), coalesce(v.deve, 0), coalesce(v.pago, 0), l.ultima
  from k join public.consultores c on c.id = k.consultor_id
  left join l on l.consultor_id = c.id left join v on v.consultor_id = c.id
  order by 4 desc, 5 desc, 2;
$$;
revoke all on function public.indicacoes_por_consultor() from public, anon;
grant execute on function public.indicacoes_por_consultor() to authenticated;
