-- Área exclusiva dos sócios (Eduardo e Luis) em /socios.
-- Só os e-mails desta lista viram admin, e só criando a conta pela página /socios (ou qualquer cadastro com esse e-mail).
-- A lista fica no schema private: ninguém lê nem altera pela API. Para trocar um e-mail, editar direto no banco.

create table private.socios (
  email text primary key check (email = lower(trim(email)) and email like '%@%'),
  nome text not null,
  created_at timestamptz not null default now()
);
revoke all on private.socios from public, anon, authenticated;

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

  -- Sócios (admin): só os e-mails liberados em private.socios, pela página /socios.
  if exists (select 1 from private.socios s where s.email = lower(trim(coalesce(new.email, '')))) then
    insert into public.profiles (id, papel, nome, email)
    values (new.id, 'admin', coalesce(nullif(trim(m->>'nome'), ''), split_part(new.email, '@', 1)), new.email);
    return new;
  end if;
  if m->>'papel' = 'socio' then
    raise exception 'Este e-mail não está liberado para a área dos sócios.' using errcode = 'P0001';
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
