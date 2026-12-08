-- Robô guardião (cartão "Robô guardião" do Trello, 08/12/2026). Substitui o Guardião v1 sem mexer nas telas do chat.
--
-- O que ele faz:
--   1. Chat: continua bloqueando telefone, e-mail, Pix e links de cliente e consultor, e agora pega os disfarces mais
--      comuns (número escrito por extenso, "arroba", "gmail", @perfil, "me passa seu número", agência e conta).
--   2. Chat: AVISA (sem bloquear) quando o consultor fala em desconto, isenção ou abatimento da adesão.
--   3. Vendas: a cada venda registrada ou atualizada, compara com a tabela de planos (Admin → Guardião) e com o valor
--      que o próprio consultor informou ao pedir o contrato no chat:
--        desconto_ato_venda       adesão registrada abaixo do valor de tabela de um plano com ato da venda (alta)
--        valor_menor_que_contrato adesão registrada abaixo do valor do pedido de contrato no chat (alta)
--        bonificacao_abaixo       bonificação informada abaixo da do plano (ou da sugerida em Admin → Split) (média)
--        reprovada_apos_contrato  venda reprovada depois que a equipe enviou o contrato (média)
--
-- O robô NÃO bloqueia venda nem mexe em dinheiro (modelo de 27/10: o admin só acompanha). Os alertas de venda são só
-- do admin; o consultor não vê. O admin marca cada alerta como revisado.

-- ===== Tabela de planos (referência do Guardião; preenchida pelos sócios) =====
create table public.planos_tabela (
  id uuid primary key default gen_random_uuid(),
  operadora text not null check (char_length(trim(operadora)) between 2 and 80),
  nome text not null check (char_length(trim(nome)) between 2 and 120),
  tem_ato_venda boolean not null default true,
  valor_adesao numeric(12,2) check (valor_adesao is null or valor_adesao > 0),
  bonificacao_pct numeric(6,2) check (bonificacao_pct is null or bonificacao_pct between 0 and 1000),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operadora, nome)
);
comment on table public.planos_tabela is 'Planos com o valor de tabela da adesão (ato da venda) e a bonificação da operadora. Referência do robô guardião.';
comment on column public.planos_tabela.valor_adesao is 'Valor cheio cobrado no ato da venda. Venda registrada abaixo disso = desconto.';
comment on column public.planos_tabela.bonificacao_pct is 'Bonificação que a operadora paga ao consultor (% da adesão). Vazio = usa a sugerida em Admin → Split.';

alter table public.planos_tabela enable row level security;
-- Consultor escolhe o plano ao registrar a venda: lê só nome, operadora e se tem ato da venda (não os valores de referência).
create policy "planos: logados leem ativos" on public.planos_tabela for select to authenticated
  using (ativo or (select private.is_admin()));
revoke all on public.planos_tabela from anon, authenticated;
grant select (id, operadora, nome, tem_ato_venda, ativo) on public.planos_tabela to authenticated;

-- ===== A venda guarda o plano =====
alter table public.vendas add column plano_id uuid references public.planos_tabela(id) on delete set null;
create index vendas_plano_idx on public.vendas (plano_id);

-- ===== Alertas =====
-- Chat: alerta que não bloqueou a mensagem (ex.: consultor falou em desconto).
alter table public.guardiao_alertas add column bloqueou boolean not null default true;
alter table public.guardiao_alertas add column revisado_por uuid references public.profiles(id) on delete set null;

create table public.guardiao_vendas (
  id uuid primary key default gen_random_uuid(),
  venda_id uuid not null references public.vendas(id) on delete cascade,
  consultor_id uuid not null references public.consultores(id) on delete cascade,
  regra text not null check (regra in ('desconto_ato_venda','valor_menor_que_contrato','bonificacao_abaixo','reprovada_apos_contrato')),
  gravidade text not null check (gravidade in ('alta','media','baixa')),
  detalhe text not null,
  valor_esperado numeric(12,2),
  valor_registrado numeric(12,2),
  revisado_em timestamptz,
  revisado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (venda_id, regra)
);
create index on public.guardiao_vendas (created_at desc);
create index on public.guardiao_vendas (consultor_id);
comment on table public.guardiao_vendas is 'O que o robô guardião achou nas vendas registradas (desconto, bonificação, valor). Só o admin lê.';

alter table public.guardiao_vendas enable row level security;
create policy "guardiao vendas: admin le" on public.guardiao_vendas for select using ((select private.is_admin()));
revoke all on public.guardiao_vendas from anon;
revoke insert, update, delete on public.guardiao_vendas from authenticated;

-- ===== Chat: o que bloqueia =====
create or replace function private.guardiao_motivos(p_texto text) returns text[]
language plpgsql immutable set search_path = public as $$
declare
  t text := lower(coalesce(p_texto, '')); m text[] := '{}'; v_seq text;
  v_num constant text := '(zero|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove)';
begin
  -- telefone (com ou sem DDD), CPF, CNPJ: grupos de dígitos no formato de contato/documento
  if t ~ '(\(?\d{2}\)?\s?)?9?\d{4}[\s.-]?\d{4}' or regexp_replace(t, '[\s.()/-]', '', 'g') ~ '\d{11,}' then
    m := m || 'número de telefone ou documento'::text;
  else
    -- número por extenso ou misturado ("nove nove 8 sete..."): 8 ou mais algarismos seguidos, com 3+ por extenso.
    v_seq := substring(t from '(((\m' || v_num || '\M|\d)[\s,.-]*){8,})');  -- grupo de fora = trecho inteiro
    if v_seq is not null and (select count(*) from regexp_matches(v_seq, '\m' || v_num || '\M', 'g')) >= 3 then
      m := m || 'número de telefone ou documento'::text;
    end if;
  end if;
  if t ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}' or t ~ '\marroba\M' or t ~ '\m(gmail|hotmail|outlook|yahoo|icloud|bol\.com|uol\.com)'
     or t ~ '\mponto\s+com\M' then
    m := m || 'e-mail'::text;
  end if;
  if t ~ '(wa\.me|whats|\mzap|\mwpp\M|telegram|t\.me/|instagram|\minsta\M|\mdirect\M|me liga|me chama no|\mface(book)?\M)'
     or t ~ '(^|\s)@[a-z0-9_.]{3,}'
     or t ~ '\m(seu|teu|meu)\s+(n[uú]mero|telefone|celular|cel|contato)\M' then
    m := m || 'contato fora da plataforma'::text;
  end if;
  if t ~ '\mpix\M' or t ~ '\mchave\s+(aleat|pix)' or t ~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
     or t ~ '\mag[eê]ncia\M.{0,30}\mconta\M' then
    m := m || 'chave Pix ou pagamento por fora'::text;
  end if;
  if t ~ '(https?://|www\.|\.com\.br|\.com\M)' then m := m || 'link externo'::text; end if;
  return m;
end $$;

-- ===== Chat: o que só avisa (a mensagem passa) =====
create or replace function private.guardiao_avisos(p_texto text, p_papel text) returns text[]
language plpgsql immutable set search_path = public as $$
declare t text := lower(coalesce(p_texto, '')); m text[] := '{}';
begin
  if p_papel = 'consultor' and t ~ ('\m(desconto|descontinho|abat(o|er|imento)|fa[cç]o por|deixo por|consigo fazer por|'
       || 'isen[tç]|sem (a )?(taxa|ades[aã]o)|tiro (a|da) (taxa|ades[aã]o)|metade da ades[aã]o)') then
    m := m || 'consultor falou em desconto na adesão'::text;
  end if;
  return m;
end $$;

create or replace function public.enviar_mensagem(p_conversa uuid, p_texto text)
returns public.mensagens language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); c public.conversas; v_papel text; v_texto text := trim(coalesce(p_texto, ''));
  v_motivos text[]; v_avisos text[]; v_msg public.mensagens; v_nome text;
begin
  select * into c from public.conversas where id = p_conversa;
  if not found or v_uid is null then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  v_papel := case when c.cliente_id = v_uid then 'cliente' when c.consultor_id = v_uid then 'consultor'
                  when private.is_equipe() then 'administrador' end;
  if v_papel is null then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  if c.status = 'encerrada' then raise exception 'Esta conversa foi encerrada' using errcode = 'P0001'; end if;
  if v_texto = '' then raise exception 'Escreva uma mensagem' using errcode = 'P0001'; end if;
  if char_length(v_texto) > 4000 then raise exception 'Mensagem muito longa' using errcode = 'P0001'; end if;

  if v_papel = 'administrador' and c.administrador_id is null then
    select nome into v_nome from public.profiles where id = v_uid;
    update public.conversas set administrador_id = v_uid where id = c.id;
    perform private.mensagem_sistema(c.id, v_nome || ', da equipe Geralindica, entrou na conversa.');
  end if;

  -- Guardião: cliente e consultor não trocam contato, e-mail, Pix nem links. A equipe fica de fora.
  if v_papel <> 'administrador' then
    v_motivos := private.guardiao_motivos(v_texto);
    v_avisos := private.guardiao_avisos(v_texto, v_papel);
  end if;
  if coalesce(array_length(v_motivos, 1), 0) > 0 then
    insert into public.mensagens (conversa_id, autor_id, autor_papel, texto, bloqueada)
    values (c.id, v_uid, v_papel, 'Mensagem bloqueada pelo Guardião Geralindica: não é permitido compartilhar '
      || array_to_string(v_motivos, ', ') || '. Continue a conversa por aqui.', true)
    returning * into v_msg;
    insert into public.guardiao_alertas (mensagem_id, conversa_id, autor_id, autor_papel, motivos, texto_original, bloqueou)
    values (v_msg.id, c.id, v_uid, v_papel, v_motivos || coalesce(v_avisos, '{}'), v_texto, true);
  else
    insert into public.mensagens (conversa_id, autor_id, autor_papel, texto) values (c.id, v_uid, v_papel, v_texto)
    returning * into v_msg;
    if coalesce(array_length(v_avisos, 1), 0) > 0 then
      insert into public.guardiao_alertas (mensagem_id, conversa_id, autor_id, autor_papel, motivos, texto_original, bloqueou)
      values (v_msg.id, c.id, v_uid, v_papel, v_avisos, v_texto, false);
    end if;
  end if;
  update public.conversas set ultima_mensagem_em = now() where id = c.id;
  return v_msg;
end $$;

-- ===== Vendas: avaliação =====
create or replace function private.brl(p numeric) returns text
language sql immutable set search_path = public as $$
  select 'R$ ' || translate(to_char(p, 'FM999,999,990.00'), ',.', '.,');
$$;

create or replace function private.guardiao_avaliar_venda(p_venda uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v public.vendas; pl public.planos_tabela; cv public.conversas; v_bonif_ref numeric; v_achou text[] := '{}';
  v_pct numeric;
begin
  select * into v from public.vendas where id = p_venda;
  if not found then return; end if;
  if v.plano_id is not null then select * into pl from public.planos_tabela where id = v.plano_id; end if;
  if v.lead_id is not null then select * into cv from public.conversas where lead_id = v.lead_id; end if;

  -- 1. Desconto no ato da venda (só planos que cobram adesão no ato e têm valor de tabela).
  if pl.id is not null and pl.tem_ato_venda and pl.valor_adesao is not null and v.status <> 'reprovado'
     and v.valor_adesao < pl.valor_adesao then
    v_pct := round((1 - v.valor_adesao / pl.valor_adesao) * 100, 1);
    v_achou := v_achou || 'desconto_ato_venda'::text;
    insert into public.guardiao_vendas (venda_id, consultor_id, regra, gravidade, detalhe, valor_esperado, valor_registrado)
    values (v.id, v.consultor_id, 'desconto_ato_venda', 'alta',
      'Adesão de ' || private.brl(v.valor_adesao) || ' no plano ' || pl.operadora || ' · ' || pl.nome || ', que tem tabela de '
        || private.brl(pl.valor_adesao) || ' (desconto de ' || replace(v_pct::text, '.', ',') || '%). O desconto diminui a parte do indicador e da Geralindica.',
      pl.valor_adesao, v.valor_adesao)
    on conflict (venda_id, regra) do update set detalhe = excluded.detalhe, valor_esperado = excluded.valor_esperado,
      valor_registrado = excluded.valor_registrado, gravidade = excluded.gravidade, updated_at = now(),
      revisado_em = case when guardiao_vendas.valor_registrado is distinct from excluded.valor_registrado then null else guardiao_vendas.revisado_em end;
  end if;

  -- 2. Valor menor que o informado pelo próprio consultor ao pedir o contrato no chat.
  if cv.id is not null and cv.valor is not null and v.status <> 'reprovado' and v.valor_adesao < cv.valor then
    v_achou := v_achou || 'valor_menor_que_contrato'::text;
    insert into public.guardiao_vendas (venda_id, consultor_id, regra, gravidade, detalhe, valor_esperado, valor_registrado)
    values (v.id, v.consultor_id, 'valor_menor_que_contrato', 'alta',
      'No chat, o consultor pediu o contrato com adesão de ' || private.brl(cv.valor) || ', mas registrou a venda com '
        || private.brl(v.valor_adesao) || '.',
      cv.valor, v.valor_adesao)
    on conflict (venda_id, regra) do update set detalhe = excluded.detalhe, valor_esperado = excluded.valor_esperado,
      valor_registrado = excluded.valor_registrado, updated_at = now(),
      revisado_em = case when guardiao_vendas.valor_registrado is distinct from excluded.valor_registrado then null else guardiao_vendas.revisado_em end;
  end if;

  -- 3. Bonificação abaixo da referência (a do plano; sem plano ou sem valor no plano, a sugerida em Admin → Split).
  if v.status = 'aprovado' and v.bonificacao_pct is not null then
    v_bonif_ref := coalesce(pl.bonificacao_pct, (select bonificacao_padrao from public.config_split where id = 1));
    if v_bonif_ref is not null and v.bonificacao_pct < v_bonif_ref then
      v_achou := v_achou || 'bonificacao_abaixo'::text;
      insert into public.guardiao_vendas (venda_id, consultor_id, regra, gravidade, detalhe, valor_esperado, valor_registrado)
      values (v.id, v.consultor_id, 'bonificacao_abaixo', 'media',
        'Bonificação informada de ' || replace(v.bonificacao_pct::numeric(10,2)::text, '.', ',') || '%, abaixo dos '
          || replace(v_bonif_ref::numeric(10,2)::text, '.', ',') || '% '
          || case when pl.bonificacao_pct is not null then 'da tabela do plano ' || pl.operadora || ' · ' || pl.nome else 'sugeridos em Admin → Split' end
          || '. Bonificação menor diminui a parte da Geralindica.',
        v_bonif_ref, v.bonificacao_pct)
      on conflict (venda_id, regra) do update set detalhe = excluded.detalhe, valor_esperado = excluded.valor_esperado,
        valor_registrado = excluded.valor_registrado, updated_at = now(),
        revisado_em = case when guardiao_vendas.valor_registrado is distinct from excluded.valor_registrado then null else guardiao_vendas.revisado_em end;
    end if;
  end if;

  -- 4. Reprovada depois que a equipe enviou o contrato: vale conferir com a administradora.
  if v.status = 'reprovado' and cv.id is not null and cv.contrato_enviado_em is not null then
    v_achou := v_achou || 'reprovada_apos_contrato'::text;
    insert into public.guardiao_vendas (venda_id, consultor_id, regra, gravidade, detalhe)
    values (v.id, v.consultor_id, 'reprovada_apos_contrato', 'media',
      'Venda marcada como reprovada depois que a equipe enviou o contrato (em ' || to_char(cv.contrato_enviado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY')
        || '). Confira a entrevista de saúde com a administradora.')
    on conflict (venda_id, regra) do nothing;
  end if;

  -- O que não vale mais (o consultor corrigiu a venda) sai, a não ser que o admin já tenha revisado.
  delete from public.guardiao_vendas g where g.venda_id = v.id and g.revisado_em is null and not (g.regra = any (v_achou));
end $$;

create or replace function private.tg_venda_guardiao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform private.guardiao_avaliar_venda(new.id);
  return null;
end $$;
create trigger venda_guardiao after insert or update of valor_adesao, status, bonificacao_pct, plano_id on public.vendas
  for each row execute function private.tg_venda_guardiao();

-- ===== Registrar venda: agora com o plano (opcional) =====
drop function if exists public.registrar_venda(uuid, text, text, numeric, date, text, numeric);
create function public.registrar_venda(p_lead uuid, p_cliente text, p_codigo text, p_valor numeric, p_data date, p_status text,
  p_bonificacao numeric default null, p_plano uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_lead public.leads; v_canal public.canais; v_id uuid; v_bonif numeric := p_bonificacao;
  v_aliq numeric := coalesce(private.aliquota_consultor(auth.uid()), 0);
begin
  select * into v_lead from public.leads where id = p_lead and consultor_id = auth.uid() for update;
  if not found then raise exception 'Lead não encontrado'; end if;
  if p_status not in ('aguardando_entrevista','aprovado','reprovado') then raise exception 'Status inválido' using errcode = 'P0001'; end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor da adesão' using errcode = 'P0001'; end if;
  -- +1 dia de folga para o fuso: o servidor roda em UTC, o consultor no horário de Brasília.
  if p_data is null or p_data > current_date + 1 then raise exception 'Informe a data da venda (não pode ser no futuro)' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_cliente, ''))) < 1 then raise exception 'Informe o primeiro nome do cliente' using errcode = 'P0001'; end if;
  if p_status = 'aprovado' and v_bonif is null then select bonificacao_padrao into v_bonif from public.config_split where id = 1; end if;
  if v_bonif is not null and (v_bonif < 0 or v_bonif > 1000) then raise exception 'A bonificação vai de 0 a 1000%%' using errcode = 'P0001'; end if;
  if p_plano is not null and not exists (select 1 from public.planos_tabela where id = p_plano and ativo) then
    raise exception 'Plano não encontrado' using errcode = 'P0001';
  end if;
  if nullif(trim(coalesce(p_codigo, '')), '') is not null then
    select * into v_canal from public.canais where codigo = upper(trim(p_codigo));
    if not found then raise exception 'Código do indicador não encontrado' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.indicadores i where i.id = v_canal.indicador_id and i.consultor_id = auth.uid()) then
      raise exception 'Este código é de um indicador de outro consultor' using errcode = 'P0001';
    end if;
  end if;

  insert into public.vendas (consultor_id, lead_id, indicador_id, canal_id, cliente, valor_adesao, data_venda, status, aliquota, bonificacao_pct, plano_id)
  values (auth.uid(), p_lead, v_canal.indicador_id, v_canal.id, left(split_part(trim(p_cliente), ' ', 1), 60), p_valor, p_data, p_status, v_aliq, v_bonif, p_plano)
  on conflict (lead_id) do update set indicador_id = excluded.indicador_id, canal_id = excluded.canal_id, cliente = excluded.cliente,
    valor_adesao = excluded.valor_adesao, data_venda = excluded.data_venda, status = excluded.status,
    aliquota = excluded.aliquota, bonificacao_pct = excluded.bonificacao_pct,
    plano_id = coalesce(excluded.plano_id, vendas.plano_id), updated_at = now()
  returning id into v_id;

  update public.leads set
    canal_id = coalesce(v_canal.id, canal_id), indicador_id = coalesce(v_canal.indicador_id, indicador_id), valor_adesao = p_valor,
    etapa = case p_status when 'aprovado' then 'aprovado' when 'reprovado' then 'reprovado' else 'entrevista' end
  where id = p_lead;
  insert into public.lead_eventos (lead_id, tipo, texto) values (p_lead, 'consultor',
    'Venda registrada: ' || case p_status when 'aprovado' then 'aprovada no Verdinho' when 'reprovado' then 'reprovada e devolvida ao cliente' else 'aguardando entrevista' end);
  perform private.recalc_consultor(auth.uid());
  return v_id;
end $$;

-- ===== Admin =====
create or replace function public.admin_planos_tabela()
returns table (id uuid, operadora text, nome text, tem_ato_venda boolean, valor_adesao numeric, bonificacao_pct numeric, ativo boolean, vendas bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  return query select p.id, p.operadora, p.nome, p.tem_ato_venda, p.valor_adesao, p.bonificacao_pct, p.ativo,
    (select count(*) from public.vendas v where v.plano_id = p.id)
  from public.planos_tabela p order by p.ativo desc, p.operadora, p.nome;
end $$;

create or replace function public.admin_salvar_plano(p_id uuid, p_operadora text, p_nome text, p_tem_ato_venda boolean,
  p_valor_adesao numeric, p_bonificacao_pct numeric, p_ativo boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; r record;
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  if char_length(trim(coalesce(p_operadora, ''))) < 2 then raise exception 'Informe a operadora' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_nome, ''))) < 2 then raise exception 'Informe o nome do plano' using errcode = 'P0001'; end if;
  if p_valor_adesao is not null and p_valor_adesao <= 0 then raise exception 'O valor da adesão precisa ser maior que zero' using errcode = 'P0001'; end if;
  if p_bonificacao_pct is not null and (p_bonificacao_pct < 0 or p_bonificacao_pct > 1000) then
    raise exception 'A bonificação vai de 0 a 1000%%' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.planos_tabela (operadora, nome, tem_ato_venda, valor_adesao, bonificacao_pct, ativo)
    values (trim(p_operadora), trim(p_nome), coalesce(p_tem_ato_venda, true), p_valor_adesao, p_bonificacao_pct, coalesce(p_ativo, true))
    returning id into v_id;
  else
    update public.planos_tabela set operadora = trim(p_operadora), nome = trim(p_nome), tem_ato_venda = coalesce(p_tem_ato_venda, true),
      valor_adesao = p_valor_adesao, bonificacao_pct = p_bonificacao_pct, ativo = coalesce(p_ativo, true), updated_at = now()
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Plano não encontrado' using errcode = 'P0001'; end if;
  end if;
  -- A tabela mudou: o robô reavalia as vendas desse plano.
  for r in select v.id from public.vendas v where v.plano_id = v_id loop
    perform private.guardiao_avaliar_venda(r.id);
  end loop;
  return v_id;
exception when unique_violation then
  raise exception 'Já existe um plano com essa operadora e esse nome' using errcode = 'P0001';
end $$;

create or replace function public.admin_guardiao_vendas()
returns table (id uuid, venda_id uuid, lead_id uuid, regra text, gravidade text, detalhe text, consultor text, cliente text,
  data_venda date, status text, valor_esperado numeric, valor_registrado numeric, revisado_em timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  return query select g.id, g.venda_id, v.lead_id, g.regra, g.gravidade, g.detalhe, k.nome_exibicao, v.cliente, v.data_venda, v.status,
    g.valor_esperado, g.valor_registrado, g.revisado_em, g.created_at
  from public.guardiao_vendas g join public.vendas v on v.id = g.venda_id join public.consultores k on k.id = g.consultor_id
  order by (g.revisado_em is null) desc, case g.gravidade when 'alta' then 0 when 'media' then 1 else 2 end, g.created_at desc
  limit 500;
end $$;

-- Lista do chat agora diz se bloqueou e se já foi revisado.
drop function if exists public.admin_alertas_guardiao();
create function public.admin_alertas_guardiao()
returns table (id uuid, conversa_id uuid, autor text, autor_papel text, consultor text, motivos text[], texto_original text,
  bloqueou boolean, revisado_em timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  return query select g.id, g.conversa_id, coalesce(p.nome, '—'), g.autor_papel, k.nome_exibicao, g.motivos, g.texto_original,
    g.bloqueou, g.revisado_em, g.created_at
  from public.guardiao_alertas g join public.conversas c on c.id = g.conversa_id join public.consultores k on k.id = c.consultor_id
  left join public.profiles p on p.id = g.autor_id
  order by g.created_at desc limit 500;
end $$;

-- Marca (ou desmarca) um alerta como revisado. p_tipo: 'chat' ou 'venda'.
create or replace function public.admin_revisar_alerta_guardiao(p_tipo text, p_id uuid, p_revisado boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  if p_tipo = 'chat' then
    update public.guardiao_alertas set revisado_em = case when p_revisado then now() end, revisado_por = case when p_revisado then auth.uid() end
    where id = p_id;
  elsif p_tipo = 'venda' then
    update public.guardiao_vendas set revisado_em = case when p_revisado then now() end, revisado_por = case when p_revisado then auth.uid() end
    where id = p_id;
  else
    raise exception 'Tipo inválido' using errcode = 'P0001';
  end if;
  if not found then raise exception 'Alerta não encontrado' using errcode = 'P0001'; end if;
end $$;

-- Vendas que já existiam passam pelo robô uma vez.
do $$ declare r record; begin
  for r in select id from public.vendas loop perform private.guardiao_avaliar_venda(r.id); end loop;
end $$;

-- ===== Permissões =====
revoke all on function private.guardiao_motivos(text), private.guardiao_avisos(text, text), private.brl(numeric),
  private.guardiao_avaliar_venda(uuid), private.tg_venda_guardiao() from public, anon, authenticated;
revoke all on function public.enviar_mensagem(uuid, text), public.registrar_venda(uuid, text, text, numeric, date, text, numeric, uuid),
  public.admin_planos_tabela(), public.admin_salvar_plano(uuid, text, text, boolean, numeric, numeric, boolean),
  public.admin_guardiao_vendas(), public.admin_alertas_guardiao(), public.admin_revisar_alerta_guardiao(text, uuid, boolean) from public, anon;
grant execute on function public.enviar_mensagem(uuid, text), public.registrar_venda(uuid, text, text, numeric, date, text, numeric, uuid),
  public.admin_planos_tabela(), public.admin_salvar_plano(uuid, text, text, boolean, numeric, numeric, boolean),
  public.admin_guardiao_vendas(), public.admin_alertas_guardiao(), public.admin_revisar_alerta_guardiao(text, uuid, boolean) to authenticated;
