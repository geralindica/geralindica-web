-- Chat interno cliente–consultor, papel de administrador (emite o contrato do plano) e Guardião v1.
--
-- A partir de 07/12/2026 a conversa entre cliente e consultor acontece dentro da Geralindica (site hoje, app depois),
-- para que ninguém troque WhatsApp, telefone ou chave Pix por fora. O QR Code deixa de abrir o WhatsApp do consultor:
-- abre o chat. Quando o consultor fecha a proposta, ele chama a equipe; o administrador entra na conversa e envia o
-- contrato (PDF e/ou link de pagamento da operadora/administradora) direto para o cliente. O dinheiro continua não
-- passando pela plataforma.
--
-- Papéis novos:
--   cliente        criado pelo login anônimo do QR (ou cadastro com papel=cliente). Só vê as próprias conversas.
--   administrador  equipe Geralindica que emite o contrato. Só entra por convite do admin (convites_equipe).
-- O admin (sócios) pode fazer tudo o que o administrador faz e é o único que vê os alertas do Guardião.
--
-- Tudo que o app de celular precisa está nas funções abaixo (iniciar_conversa, enviar_mensagem, minhas_conversas...)
-- e na tabela mensagens (Realtime). O robô Guardião completo pode trocar private.guardiao_motivos() sem mexer nas telas.

-- ===== Papéis =====
alter table public.profiles drop constraint if exists profiles_papel_check;
alter table public.profiles add constraint profiles_papel_check
  check (papel in ('indicador','consultor','admin','administrador','cliente'));

create or replace function private.is_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and papel in ('admin','administrador'));
$$;
revoke all on function private.is_equipe() from public;
grant execute on function private.is_equipe() to authenticated;

-- Convite da equipe: o admin cadastra o e-mail; quem criar conta com ele entra como administrador.
create table public.convites_equipe (
  email text primary key check (email = lower(trim(email)) and email like '%@%'),
  nome text not null,
  papel text not null default 'administrador' check (papel = 'administrador'),
  convidado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  aceito_em timestamptz
);
alter table public.convites_equipe enable row level security;
create policy "convites: admin le" on public.convites_equipe for select using ((select private.is_admin()));

-- ===== Cadastro: cliente (login anônimo do QR) e administrador (convite) =====
create or replace function private.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}');
  v_anon boolean := coalesce((to_jsonb(new) ->> 'is_anonymous')::boolean, false);
  v_papel text := case when m->>'papel' = 'consultor' then 'consultor' else 'indicador' end;
  v_nome text := coalesce(nullif(trim(m->>'nome'), ''), split_part(new.email, '@', 1));
  v_convite public.convites_equipe;
  v_cons uuid; v_max int; v_ocup int; v_aprovado boolean;
begin
  -- Cliente: nasce do login anônimo do QR Code. Não ganha carteira, canal nem nada além das próprias conversas.
  if v_anon or m->>'papel' = 'cliente' then
    insert into public.profiles (id, papel, nome, email)
    values (new.id, 'cliente', coalesce(nullif(trim(m->>'nome'), ''), 'Cliente'), new.email);
    return new;
  end if;

  -- Administrador: só com convite do admin para este e-mail.
  select * into v_convite from public.convites_equipe where email = lower(trim(coalesce(new.email, ''))) and aceito_em is null;
  if found then
    insert into public.profiles (id, papel, nome, telefone, email)
    values (new.id, 'administrador', coalesce(nullif(trim(m->>'nome'), ''), v_convite.nome), m->>'telefone', new.email);
    update public.convites_equipe set aceito_em = now() where email = v_convite.email;
    return new;
  end if;
  if m->>'papel' = 'equipe' then
    raise exception 'Este e-mail não tem convite da equipe Geralindica. Peça o convite ao admin.' using errcode = 'P0001';
  end if;

  -- contrato_assinado_em fica vazio: quem marca é o admin, depois de conferir o PDF assinado.
  insert into public.profiles (id, papel, nome, tipo_pessoa, documento, telefone, email)
  values (new.id, v_papel, v_nome, case when m->>'tipo_pessoa' = 'PJ' then 'PJ' else 'PF' end, m->>'documento', m->>'telefone', new.email);

  if v_papel = 'consultor' then
    begin v_max := least(30, greatest(1, coalesce((m->>'max_indicadores')::int, 30))); exception when others then v_max := 30; end;
    insert into public.consultores (id, nome_exibicao, cidade, susep, administradora, max_indicadores, bio)
    values (new.id, v_nome, m->>'cidade', m->>'susep', m->>'administradora', v_max, nullif(m->>'bio', ''));
  else
    begin v_cons := nullif(m->>'consultor_id', '')::uuid; exception when others then v_cons := null; end;
    if v_cons is not null then
      select max_indicadores, ocupacao, aprovado into v_max, v_ocup, v_aprovado from public.consultores where id = v_cons;
      if v_max is null or v_ocup >= v_max or not v_aprovado then v_cons := null; end if;
    end if;
    insert into public.indicadores (id, consultor_id, perfil) values (new.id, v_cons, nullif(m->>'perfil', ''));
    insert into public.canais (indicador_id, nome) values (new.id, 'Carro · capa de encosto');
  end if;
  return new;
end $function$;

-- A equipe enxerga o cadastro do cliente (nome e telefone) para emitir o contrato. O consultor NÃO enxerga.
create policy "equipe ve clientes" on public.profiles for select
  using (papel = 'cliente' and (select private.is_equipe()));

-- ===== Conversas e mensagens =====
create table public.conversas (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null unique references public.leads(id) on delete cascade,
  cliente_id uuid not null references public.profiles(id) on delete cascade,
  consultor_id uuid not null references public.consultores(id),
  administrador_id uuid references public.profiles(id) on delete set null,
  status text not null default 'aberta' check (status in ('aberta','aguardando_contrato','contrato_enviado','encerrada')),
  plano text,
  valor numeric(12,2),
  contrato_pedido_em timestamptz,
  contrato_enviado_em timestamptz,
  ultima_mensagem_em timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index on public.conversas (cliente_id, ultima_mensagem_em desc);
create index on public.conversas (consultor_id, ultima_mensagem_em desc);
create index on public.conversas (status, ultima_mensagem_em desc);
comment on table public.conversas is 'Chat cliente–consultor (um por lead). O administrador entra quando o consultor pede o contrato.';

create table public.mensagens (
  id uuid primary key default gen_random_uuid(),
  conversa_id uuid not null references public.conversas(id) on delete cascade,
  autor_id uuid references public.profiles(id) on delete set null,
  autor_papel text not null check (autor_papel in ('cliente','consultor','administrador','sistema')),
  tipo text not null default 'texto' check (tipo in ('texto','contrato','sistema')),
  texto text not null check (char_length(texto) between 1 and 4000),
  arquivo text,
  link text,
  bloqueada boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.mensagens (conversa_id, created_at);
comment on column public.mensagens.bloqueada is 'O Guardião trocou o texto: o original fica só em guardiao_alertas (admin).';

create table public.guardiao_alertas (
  id uuid primary key default gen_random_uuid(),
  mensagem_id uuid references public.mensagens(id) on delete cascade,
  conversa_id uuid not null references public.conversas(id) on delete cascade,
  autor_id uuid references public.profiles(id) on delete set null,
  autor_papel text not null,
  motivos text[] not null,
  texto_original text not null,
  revisado_em timestamptz,
  created_at timestamptz not null default now()
);
create index on public.guardiao_alertas (created_at desc);

alter table public.conversas enable row level security;
alter table public.mensagens enable row level security;
alter table public.guardiao_alertas enable row level security;

create policy "conversas: participantes" on public.conversas for select
  using (cliente_id = (select auth.uid()) or consultor_id = (select auth.uid()) or (select private.is_equipe()));
create policy "mensagens: participantes" on public.mensagens for select
  using (exists (select 1 from public.conversas c where c.id = conversa_id
    and (c.cliente_id = (select auth.uid()) or c.consultor_id = (select auth.uid()) or (select private.is_equipe()))));
create policy "guardiao: admin le" on public.guardiao_alertas for select using ((select private.is_admin()));

-- Só leitura pela API; escrever é sempre pelas funções abaixo.
revoke all on public.conversas, public.mensagens, public.guardiao_alertas, public.convites_equipe from anon;
revoke insert, update, delete on public.conversas, public.mensagens, public.guardiao_alertas, public.convites_equipe from authenticated;

-- Tempo real (o app e o site recebem as mensagens na hora).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.mensagens, public.conversas;
  end if;
end $$;

-- ===== Guardião v1 (regras simples; o robô completo substitui esta função) =====
create or replace function private.guardiao_motivos(p_texto text) returns text[]
language plpgsql immutable set search_path = public as $$
declare t text := lower(coalesce(p_texto, '')); m text[] := '{}';
begin
  -- telefone (com ou sem DDD), CPF, CNPJ: grupos de dígitos no formato de contato/documento
  if t ~ '(\(?\d{2}\)?\s?)?9?\d{4}[\s.-]?\d{4}' or regexp_replace(t, '[\s.()/-]', '', 'g') ~ '\d{11,}' then
    m := m || 'número de telefone ou documento'::text;
  end if;
  if t ~ '[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}' then m := m || 'e-mail'::text; end if;
  if t ~ '(wa\.me|whats|\mzap|\mwpp\M|telegram|t\.me/|instagram|\minsta\M|\mdirect\M|me liga|me chama no)' then
    m := m || 'contato fora da plataforma'::text;
  end if;
  if t ~ '\mpix\M' or t ~ '\mchave\s+(aleat|pix)' or t ~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' then
    m := m || 'chave Pix ou pagamento por fora'::text;
  end if;
  if t ~ '(https?://|www\.|\.com\.br|\.com\M)' then m := m || 'link externo'::text; end if;
  return m;
end $$;

create or replace function private.mensagem_sistema(p_conversa uuid, p_texto text) returns void
language sql security definer set search_path = public as $$
  insert into public.mensagens (conversa_id, autor_papel, tipo, texto) values (p_conversa, 'sistema', 'sistema', p_texto);
  update public.conversas set ultima_mensagem_em = now() where id = p_conversa;
$$;
revoke all on function private.mensagem_sistema(uuid, text) from public;

-- ===== QR Code: conta o escaneamento e mostra com quem o cliente vai falar (sem telefone de ninguém) =====
create or replace function private.consultor_do_codigo(p_codigo text, out canal_id uuid, out indicador_id uuid, out consultor_id uuid, out codigo text)
language plpgsql stable security definer set search_path = public as $$
begin
  select k.id, k.indicador_id, k.codigo into canal_id, indicador_id, codigo from public.canais k where k.codigo = upper(trim(coalesce(p_codigo, '')));
  if canal_id is null then return; end if;
  select i.consultor_id into consultor_id from public.indicadores i join public.consultores c on c.id = i.consultor_id
  where i.id = indicador_id and c.aprovado;
  -- Indicador sem consultor (ou consultor não aprovado): vai para o consultor aprovado com maior temperatura.
  -- A indicação continua sendo do indicador.
  if consultor_id is null then
    select c.id into consultor_id from public.consultores c where c.aprovado and c.publicado order by c.temperatura desc, c.vendas desc limit 1;
  end if;
end $$;
revoke all on function private.consultor_do_codigo(text) from public;

create or replace function public.abrir_qr(p_codigo text)
returns table (valido boolean, consultor text, consultor_foto text)
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  update public.canais set escaneamentos = escaneamentos + 1 where codigo = upper(trim(coalesce(p_codigo, '')));
  select * into r from private.consultor_do_codigo(p_codigo);
  if r.canal_id is null then return query select false, null::text, null::text; return; end if;
  if r.consultor_id is null then return query select true, null::text, null::text; return; end if;
  return query select true, c.nome_exibicao, c.foto_url from public.consultores c where c.id = r.consultor_id;
end $$;

-- O QR antigo devolvia o WhatsApp do consultor para qualquer visitante: agora o contato é só pelo chat.
revoke execute on function public.registrar_escaneamento(text) from public, anon, authenticated;

-- ===== Cliente começa a conversa =====
create or replace function public.iniciar_conversa(p_nome text, p_telefone text, p_codigo text default null, p_consultor uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_tel text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_canal uuid; v_ind uuid; v_codigo text; v_cons uuid; v_lead uuid; v_conv uuid; v_nome_cons text;
begin
  if v_uid is null then raise exception 'Sessão expirada. Abra o link de novo.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = v_uid and papel = 'cliente') then
    raise exception 'Você está numa conta de parceiro. Saia da conta para pedir uma cotação como cliente.' using errcode = 'P0001';
  end if;
  if char_length(trim(coalesce(p_nome, ''))) < 2 then raise exception 'Informe seu nome' using errcode = 'P0001'; end if;
  if char_length(v_tel) not between 10 and 13 then raise exception 'Informe seu celular com DDD' using errcode = 'P0001'; end if;

  if nullif(trim(coalesce(p_codigo, '')), '') is not null then
    select x.canal_id, x.indicador_id, x.consultor_id, x.codigo into v_canal, v_ind, v_cons, v_codigo
    from private.consultor_do_codigo(p_codigo) x;
    if v_canal is null then raise exception 'Código não encontrado' using errcode = 'P0001'; end if;
  elsif p_consultor is not null then
    select id into v_cons from public.consultores where id = p_consultor and aprovado and publicado;
  end if;
  if v_cons is null then raise exception 'Nenhum consultor disponível agora. Tente de novo em instantes.' using errcode = 'P0001'; end if;

  -- O telefone fica só no cadastro do cliente (equipe vê; consultor não).
  update public.profiles set nome = trim(p_nome), telefone = v_tel where id = v_uid;

  -- Já tem conversa aberta com esse consultor: volta para ela.
  select id into v_conv from public.conversas where cliente_id = v_uid and consultor_id = v_cons and status <> 'encerrada'
  order by created_at desc limit 1;
  if v_conv is not null then return v_conv; end if;

  insert into public.leads (consultor_id, indicador_id, canal_id, nome, etapa)
  values (v_cons, v_ind, v_canal, trim(p_nome), 'novo') returning id into v_lead;
  insert into public.lead_eventos (lead_id, tipo, texto) values (v_lead, 'cliente',
    case when v_codigo is null then 'Cliente iniciou a conversa pelo chat' else 'Cliente iniciou a conversa pelo chat · código ' || v_codigo end);

  insert into public.conversas (lead_id, cliente_id, consultor_id) values (v_lead, v_uid, v_cons) returning id into v_conv;
  select nome_exibicao into v_nome_cons from public.consultores where id = v_cons;
  perform private.mensagem_sistema(v_conv, 'Olá, ' || split_part(trim(p_nome), ' ', 1) || '! Você está falando com ' || v_nome_cons
    || ', consultor(a) parceiro(a) da Geralindica. Para sua segurança, toda a conversa e o contrato acontecem aqui: '
    || 'não compartilhe telefone, e-mail ou chave Pix.');
  return v_conv;
end $$;

-- ===== Enviar mensagem (cliente, consultor ou equipe) =====
create or replace function public.enviar_mensagem(p_conversa uuid, p_texto text)
returns public.mensagens language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); c public.conversas; v_papel text; v_texto text := trim(coalesce(p_texto, ''));
  v_motivos text[]; v_msg public.mensagens; v_nome text;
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
  if v_papel <> 'administrador' then v_motivos := private.guardiao_motivos(v_texto); end if;
  if coalesce(array_length(v_motivos, 1), 0) > 0 then
    insert into public.mensagens (conversa_id, autor_id, autor_papel, texto, bloqueada)
    values (c.id, v_uid, v_papel, 'Mensagem bloqueada pelo Guardião Geralindica: não é permitido compartilhar '
      || array_to_string(v_motivos, ', ') || '. Continue a conversa por aqui.', true)
    returning * into v_msg;
    insert into public.guardiao_alertas (mensagem_id, conversa_id, autor_id, autor_papel, motivos, texto_original)
    values (v_msg.id, c.id, v_uid, v_papel, v_motivos, v_texto);
  else
    insert into public.mensagens (conversa_id, autor_id, autor_papel, texto) values (c.id, v_uid, v_papel, v_texto)
    returning * into v_msg;
  end if;
  update public.conversas set ultima_mensagem_em = now() where id = c.id;
  return v_msg;
end $$;

-- ===== Consultor fecha a proposta e chama o administrador =====
create or replace function public.solicitar_contrato(p_conversa uuid, p_plano text, p_valor numeric)
returns void language plpgsql security definer set search_path = public as $$
declare c public.conversas; v_nome text;
begin
  select * into c from public.conversas where id = p_conversa and consultor_id = auth.uid();
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  if c.status <> 'aberta' then raise exception 'O contrato desta conversa já foi pedido' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_plano, ''))) < 2 then raise exception 'Informe o plano fechado' using errcode = 'P0001'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Informe o valor da adesão' using errcode = 'P0001'; end if;

  update public.conversas set status = 'aguardando_contrato', plano = trim(p_plano), valor = round(p_valor, 2), contrato_pedido_em = now()
  where id = c.id;
  update public.leads set plano = trim(p_plano), valor_adesao = round(p_valor, 2),
    etapa = case when etapa in ('novo','triagem','cotacao','negociacao') then 'contrato' else etapa end
  where id = c.lead_id;
  select nome_exibicao into v_nome from public.consultores where id = c.consultor_id;
  perform private.mensagem_sistema(c.id, v_nome || ' fechou a proposta (' || trim(p_plano) || ') e chamou a equipe Geralindica. '
    || 'Um administrador vai entrar na conversa para enviar o seu contrato.');
end $$;

-- ===== Administrador entra na conversa e envia o contrato =====
create or replace function public.assumir_conversa(p_conversa uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.conversas; v_nome text;
begin
  if not private.is_equipe() then raise exception 'Apenas a equipe Geralindica' using errcode = 'P0001'; end if;
  select * into c from public.conversas where id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  if c.administrador_id = auth.uid() then return; end if;
  if c.administrador_id is not null and not private.is_admin() then
    raise exception 'Outro administrador já está cuidando desta conversa' using errcode = 'P0001';
  end if;
  select nome into v_nome from public.profiles where id = auth.uid();
  update public.conversas set administrador_id = auth.uid() where id = c.id;
  perform private.mensagem_sistema(c.id, v_nome || ', da equipe Geralindica, entrou na conversa para cuidar do contrato.');
end $$;

create or replace function public.enviar_contrato_cliente(p_conversa uuid, p_arquivo text default null, p_link text default null, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c public.conversas; v_arq text := nullif(trim(coalesce(p_arquivo, '')), ''); v_link text := nullif(trim(coalesce(p_link, '')), '');
begin
  if not private.is_equipe() then raise exception 'Apenas a equipe Geralindica' using errcode = 'P0001'; end if;
  select * into c from public.conversas where id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  if c.status not in ('aguardando_contrato','contrato_enviado') then
    raise exception 'O consultor ainda não pediu o contrato desta conversa' using errcode = 'P0001';
  end if;
  if c.administrador_id is distinct from auth.uid() and not private.is_admin() then
    raise exception 'Entre na conversa antes de enviar o contrato' using errcode = 'P0001';
  end if;
  if v_arq is null and v_link is null then raise exception 'Envie o PDF do contrato ou o link de pagamento' using errcode = 'P0001'; end if;
  if v_arq is not null and (split_part(v_arq, '/', 1) <> c.id::text or lower(v_arq) !~ '\.pdf$') then
    raise exception 'Arquivo inválido: envie o PDF do contrato' using errcode = 'P0001';
  end if;
  if v_link is not null and v_link !~* '^https://' then raise exception 'O link de pagamento precisa começar com https://' using errcode = 'P0001'; end if;

  if c.administrador_id is null then update public.conversas set administrador_id = auth.uid() where id = c.id; end if;
  insert into public.mensagens (conversa_id, autor_id, autor_papel, tipo, texto, arquivo, link)
  values (c.id, auth.uid(), 'administrador', 'contrato',
    coalesce(nullif(trim(coalesce(p_texto, '')), ''), 'Seu contrato está pronto. Confira os dados e faça o pagamento pelo link ou pelo boleto do contrato.'),
    v_arq, v_link);
  update public.conversas set status = 'contrato_enviado', contrato_enviado_em = now(), ultima_mensagem_em = now() where id = c.id;
  insert into public.lead_eventos (lead_id, tipo, texto) values (c.lead_id, 'sistema', 'Contrato enviado ao cliente pela equipe Geralindica');
end $$;

create or replace function public.encerrar_conversa(p_conversa uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.conversas;
begin
  select * into c from public.conversas where id = p_conversa and (consultor_id = auth.uid() or private.is_equipe());
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0001'; end if;
  if c.status = 'encerrada' then return; end if;
  perform private.mensagem_sistema(c.id, 'Conversa encerrada. Obrigado por escolher a Geralindica!');
  update public.conversas set status = 'encerrada' where id = c.id;
end $$;

-- ===== Listas =====
create or replace function public.minhas_conversas(p_id uuid default null)
returns table (id uuid, status text, meu_papel text, cliente text, consultor text, consultor_foto text, administrador text,
  sou_administrador boolean, plano text, valor numeric, lead_id uuid, ultima_mensagem text, ultima_mensagem_em timestamptz,
  contrato_pedido_em timestamptz, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.status,
    case when c.cliente_id = auth.uid() then 'cliente' when c.consultor_id = auth.uid() then 'consultor' else 'administrador' end,
    l.nome, k.nome_exibicao, k.foto_url, a.nome, c.administrador_id = auth.uid(), c.plano, c.valor,
    case when c.cliente_id = auth.uid() then null else c.lead_id end,
    u.texto, c.ultima_mensagem_em, c.contrato_pedido_em, c.created_at
  from public.conversas c
  join public.leads l on l.id = c.lead_id
  join public.consultores k on k.id = c.consultor_id
  left join public.profiles a on a.id = c.administrador_id
  left join lateral (select m.texto from public.mensagens m where m.conversa_id = c.id order by m.created_at desc limit 1) u on true
  where (p_id is null or c.id = p_id)
    and (c.cliente_id = auth.uid() or c.consultor_id = auth.uid() or private.is_equipe())
  order by c.ultima_mensagem_em desc;
$$;

-- Dados do cliente para emitir o contrato: só a equipe.
create or replace function public.cliente_da_conversa(p_conversa uuid)
returns table (nome text, telefone text, email text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_equipe() then raise exception 'Apenas a equipe Geralindica' using errcode = 'P0001'; end if;
  return query select p.nome, p.telefone, p.email from public.conversas c join public.profiles p on p.id = c.cliente_id where c.id = p_conversa;
end $$;

create or replace function public.admin_alertas_guardiao()
returns table (id uuid, conversa_id uuid, autor text, autor_papel text, consultor text, motivos text[], texto_original text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  return query select g.id, g.conversa_id, coalesce(p.nome, '—'), g.autor_papel, k.nome_exibicao, g.motivos, g.texto_original, g.created_at
  from public.guardiao_alertas g join public.conversas c on c.id = g.conversa_id join public.consultores k on k.id = c.consultor_id
  left join public.profiles p on p.id = g.autor_id
  order by g.created_at desc limit 500;
end $$;

-- ===== Equipe (administradores) =====
create or replace function public.admin_convidar_administrador(p_email text, p_nome text)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(coalesce(p_email, ''))); v_papel text;
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido' using errcode = 'P0001'; end if;
  if char_length(trim(coalesce(p_nome, ''))) < 2 then raise exception 'Informe o nome' using errcode = 'P0001'; end if;
  select papel into v_papel from public.profiles where lower(email) = v_email limit 1;
  if v_papel = 'administrador' then raise exception 'Essa pessoa já é administradora' using errcode = 'P0001'; end if;
  if v_papel is not null then raise exception 'Este e-mail já tem conta de % na Geralindica. Use outro e-mail.', v_papel using errcode = 'P0001'; end if;
  insert into public.convites_equipe (email, nome, convidado_por) values (v_email, trim(p_nome), auth.uid())
  on conflict (email) do update set nome = excluded.nome, convidado_por = excluded.convidado_por, aceito_em = null, created_at = now();
end $$;

create or replace function public.admin_cancelar_convite(p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  delete from public.convites_equipe where email = lower(trim(p_email)) and aceito_em is null;
end $$;

-- Desativar: a pessoa perde o acesso de equipe (fica só como cliente, sem conversas).
create or replace function public.admin_desativar_administrador(p_usuario uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  update public.profiles set papel = 'cliente' where id = p_usuario and papel = 'administrador';
  if not found then raise exception 'Administrador não encontrado' using errcode = 'P0001'; end if;
  update public.conversas set administrador_id = null where administrador_id = p_usuario and status <> 'encerrada';
end $$;

create or replace function public.admin_equipe()
returns table (id uuid, email text, nome text, situacao text, desde timestamptz, conversas bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not private.is_admin() then raise exception 'Apenas admin'; end if;
  return query
    select p.id, p.email, p.nome, 'ativo'::text, p.created_at,
      (select count(*) from public.conversas c where c.administrador_id = p.id)
    from public.profiles p where p.papel = 'administrador'
    union all
    select null::uuid, v.email, v.nome, 'convite pendente'::text, v.created_at, 0::bigint
    from public.convites_equipe v where v.aceito_em is null
    order by 3;
end $$;

-- ===== Contratos enviados ao cliente: bucket privado, pasta = id da conversa =====
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contratos-clientes', 'contratos-clientes', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

create policy "contrato cliente: equipe envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'contratos-clientes' and private.is_equipe()
    and exists (select 1 from public.conversas c where c.id::text = (storage.foldername(name))[1]));
create policy "contrato cliente: participantes leem" on storage.objects for select to authenticated
  using (bucket_id = 'contratos-clientes' and exists (select 1 from public.conversas c where c.id::text = (storage.foldername(name))[1]
    and (c.cliente_id = auth.uid() or c.consultor_id = auth.uid() or private.is_equipe())));

-- ===== Permissões das funções =====
revoke all on function public.abrir_qr(text), public.iniciar_conversa(text, text, text, uuid), public.enviar_mensagem(uuid, text),
  public.solicitar_contrato(uuid, text, numeric), public.assumir_conversa(uuid), public.enviar_contrato_cliente(uuid, text, text, text),
  public.encerrar_conversa(uuid), public.minhas_conversas(uuid), public.cliente_da_conversa(uuid), public.admin_alertas_guardiao(),
  public.admin_convidar_administrador(text, text), public.admin_cancelar_convite(text), public.admin_desativar_administrador(uuid),
  public.admin_equipe() from public, anon;
grant execute on function public.iniciar_conversa(text, text, text, uuid), public.enviar_mensagem(uuid, text),
  public.solicitar_contrato(uuid, text, numeric), public.assumir_conversa(uuid), public.enviar_contrato_cliente(uuid, text, text, text),
  public.encerrar_conversa(uuid), public.minhas_conversas(uuid), public.cliente_da_conversa(uuid), public.admin_alertas_guardiao(),
  public.admin_convidar_administrador(text, text), public.admin_cancelar_convite(text), public.admin_desativar_administrador(uuid),
  public.admin_equipe() to authenticated;
grant execute on function public.abrir_qr(text) to anon, authenticated;
revoke all on function private.guardiao_motivos(text), private.consultor_do_codigo(text) from public;
