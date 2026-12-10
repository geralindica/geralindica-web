// Roda todas as migrações num Postgres local (PGlite, sem tocar no Supabase) e testa as regras do modelo
// de 27/10/2026: consultor cadastra lead e registra venda, filiação com limite de vagas, temperatura,
// LGPD do indicador e PJ com CNPJ válido. A plataforma não movimenta dinheiro. Uso: npm run test:banco
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const migDir = join(import.meta.dirname, '..', 'migrations')
const ateArg = process.argv[2]
const db = new PGlite()

await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
create schema storage; grant usage on schema storage to authenticated;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create schema cron;
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
`)

const ate = ateArg ?? 'zzzz'
for (const f of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  if (f > ate) continue
  let sql = readFileSync(join(migDir, f), 'utf8').replace(/create extension if not exists pg_cron;/g, '')
  try { await db.exec(sql) } catch (e) { console.log(`FALHOU migração ${f}: ${e.message}`); process.exit(1) }
  console.log(`ok migração ${f}`)
}

const u = {}
const um0 = async (sql, params = []) => (await db.query(sql, params)).rows[0]
async function criar(nome, meta) {
  const r = await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [`${nome}@t.st`, meta])
  u[nome] = r.rows[0].id
}
await criar('admin', {})
await db.query(`update public.profiles set papel = 'admin' where id = $1`, [u.admin])
await criar('c1', { papel: 'consultor', nome: 'Cons 1' })
await criar('c2', { papel: 'consultor', nome: 'Cons 2' })
await criar('c3', { papel: 'consultor', nome: 'Cons 3 (não aprovado)' })
// Consultor novo nasce sem aprovação: sem ela não entra na vitrine nem recebe indicadores.
const aprovado0 = (await um0(`select aprovado from public.consultores where id = $1`, [u.c1])).aprovado
await db.query(`update public.consultores set aprovado = true where id in ($1, $2)`, [u.c1, u.c2])
await criar('i1', { nome: 'Ind 1', consultor_id: u.c1 })
await criar('i2', { nome: 'Ind 2', consultor_id: u.c2 })
await criar('ipj', { nome: 'Ind PJ', consultor_id: u.c1, tipo_pessoa: 'PJ', documento: '123' })
const canal = async (ind) => (await db.query(`select id, codigo from public.canais where indicador_id = $1`, [ind])).rows[0]
const k1 = await canal(u.i1), k2 = await canal(u.i2)

let falhas = 0
const lit = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`)
async function como(quem, sql, params = []) {
  const texto = sql.replace(/\$(\d+)/g, (_, i) => lit(params[Number(i) - 1]))
  const prefixo = `select set_config('request.jwt.claim.sub', '${quem ? u[quem] : ''}', false); select set_config('request.jwt.claim.role', '${quem ? 'authenticated' : ''}', false);${quem ? ' set role authenticated;' : ''}`
  try { const r = await db.exec(`${prefixo} ${texto};`); return { ok: true, rows: r.at(-1).rows } }
  catch (e) { return { ok: false, erro: e.message } }
  finally { await db.exec('reset role') }
}
function espera(nome, r, deveDarCerto, trecho) {
  const passou = r.ok === deveDarCerto && (!trecho || (r.erro ?? '').includes(trecho))
  if (!passou) falhas++
  console.log(`${passou ? 'PASSOU' : 'FALHOU'} · ${nome}${r.ok ? '' : ` → "${r.erro}"`}`)
}
const sim = (cond) => ({ ok: !!cond })
const um = async (sql, params = []) => (await db.query(sql, params)).rows[0]
const hoje = (await um(`select current_date::text as d`)).d

// --- Nada de dinheiro, robô ou reengajamento no banco ---
const existe = async (nome) => (await um(`select to_regclass($1) as r`, [nome])).r
espera('tabela de saques não existe mais', sim(!(await existe('public.saques'))), true)
espera('tabela de transações (custódia) não existe mais', sim(!(await existe('public.transacoes'))), true)
const funcs = (await db.query(`select proname from pg_proc where proname in ('solicitar_saque','liberar_comissao','registrar_lead_whatsapp','reengajar_vencidos','extrato_indicador')`)).rows
espera(`funções de saque/comissão/robô removidas (${funcs.map((f) => f.proname).join(', ') || 'nenhuma'})`, sim(funcs.length === 0), true)
const colunas = (await db.query(`select column_name from information_schema.columns where (table_name = 'leads' and column_name in ('triagem','abandonou_em','reengajado_em','desconto_pct')) or (table_name = 'profiles' and column_name = 'chave_pix')`)).rows
espera('colunas de robô, recuperação, desconto e chave Pix removidas', sim(colunas.length === 0), true)

// --- Consultor cadastra lead ---
const novo = await como('c1', `select public.criar_lead('Cliente Teste da Silva', '(19) 99999-0000', $1) as id`, [k1.codigo])
espera('consultor cadastra lead com código do próprio indicador', novo, true)
const L = novo.rows?.[0]?.id
espera('consultor não cadastra lead com código de indicador de outro consultor', await como('c1', `select public.criar_lead('Outro', null, $1)`, [k2.codigo]), false, 'outro consultor')
espera('consultor cadastra lead sem código', await como('c1', `select public.criar_lead('Sem Codigo', null, null)`), true)
espera('indicador não cadastra lead', await como('i1', `select public.criar_lead('X', null, null)`), false, 'Apenas consultores')
espera('consultor move o lead livremente no CRM', await como('c1', `update public.leads set etapa = 'negociacao' where id = $1`, [L]), true)
const semCod = (await um(`select id from public.leads where nome = 'Sem Codigo'`)).id
espera('consultor não atribui lead a indicador de outro consultor', await como('c1', `select public.confirmar_atribuicao($1, $2)`, [semCod, k2.codigo]), false, 'outro consultor')
espera('consultor atribui lead a indicador próprio', await como('c1', `select public.confirmar_atribuicao($1, $2)`, [semCod, k1.codigo]), true)
espera('admin atribui a qualquer indicador', await como('admin', `select public.confirmar_atribuicao($1, $2)`, [semCod, k2.codigo]), true)

// --- Registrar venda ---
const t0 = (await um(`select temperatura from public.consultores where id = $1`, [u.c1])).temperatura
const reg = (status, valor = 1000, codigo = k1.codigo, quem = 'c1', lead = L, data = hoje, bonif = null) =>
  como(quem, `select public.registrar_venda($1, 'Cliente', $2, $3, $4::date, $5, $6) as id`, [lead, codigo, valor, data, status, bonif])
espera('venda sem valor é bloqueada', await reg('aguardando_entrevista', 0), false, 'valor')
espera('venda com data no futuro é bloqueada', await reg('aguardando_entrevista', 1000, k1.codigo, 'c1', L, '2999-01-01'), false, 'futuro')
espera('venda com status inválido é bloqueada', await reg('verdinho'), false, 'Status inválido')
espera('venda com código de outro consultor é bloqueada', await reg('aguardando_entrevista', 1000, k2.codigo), false, 'outro consultor')
espera('outro consultor não registra venda no lead', await reg('aguardando_entrevista', 1000, k2.codigo, 'c2'), false, 'não encontrado')
espera('indicador não registra venda', await reg('aprovado', 1000, k1.codigo, 'i1'), false, 'não encontrado')
espera('indicador não grava direto na tabela de vendas', await como('i1', `insert into public.vendas (consultor_id, cliente, valor_adesao, data_venda, status) values ($1, 'X', 1, current_date, 'aprovado')`, [u.c1]), false)
const r1 = await reg('aguardando_entrevista', 1000)
espera('consultor registra venda aguardando entrevista', r1, true)
const etapa = async () => (await um(`select etapa from public.leads where id = $1`, [L])).etapa
espera(`lead vai para Entrevista de saúde (${await etapa()})`, sim((await etapa()) === 'entrevista'), true)
espera('venda aguardando não conta como venda aprovada', sim((await um(`select vendas from public.consultores where id = $1`, [u.c1])).vendas === 0), true)
const r2 = await reg('aprovado', 1200)
espera('consultor atualiza a venda para aprovada no Verdinho', r2, true)
espera('continua uma venda só por lead', sim(r1.rows?.[0]?.id === r2.rows?.[0]?.id && (await um(`select count(*)::int n from public.vendas where lead_id = $1`, [L])).n === 1), true)
espera('lead vai para Aprovado', sim((await etapa()) === 'aprovado'), true)
const c1 = await um(`select vendas, vendas_30d, temperatura from public.consultores where id = $1`, [u.c1])
espera(`venda aprovada conta nas métricas (vendas ${c1.vendas}, 30d ${c1.vendas_30d})`, sim(c1.vendas === 1 && c1.vendas_30d === 1), true)
espera(`temperatura sobe com venda aprovada (${t0} → ${c1.temperatura})`, sim(c1.temperatura > t0), true)

// --- Indicador vê as vendas dele (LGPD) e a estimativa ---
const vi = await como('i1', `select * from public.vendas_indicador()`)
const v = vi.rows?.[0]
espera('indicador vê a venda registrada com o código dele', sim(vi.ok && vi.rows.length === 1 && v.status === 'aprovado'), true)
espera(`estimativa = (valor − imposto PF) × 50% (${v?.estimativa})`, sim(Number(v?.estimativa) === Math.round(1200 * (1 - 27.5 / 100) * 0.5 * 100) / 100), true)
espera('venda não traz telefone nem CPF do cliente', sim(v && !('telefone' in v) && !('cpf' in v) && v.cliente === 'Cliente'), true)
espera('outro indicador não vê essa venda', sim((await como('i2', `select * from public.vendas_indicador()`)).rows.length === 0), true)
espera('indicador não lê a tabela de leads', sim((await como('i1', `select * from public.leads`)).rows.length === 0), true)
espera('indicador não lê a tabela de vendas direto', sim((await como('i1', `select * from public.vendas`)).rows.length === 0), true)
espera('consultor vê quanto repassar a cada indicador', sim(Number((await como('c1', `select a_repassar from public.meus_indicadores() where id = $1`, [u.i1])).rows[0]?.a_repassar) === 435), true)
espera('venda aprovada sem bonificação usa a padrão (100%)', sim(Number((await um(`select bonificacao_pct from public.vendas where lead_id = $1`, [L])).bonificacao_pct) === 100), true)
await db.query(`update public.config_split set aliquota_pf = 10 where id = 1`)
const guardada = (await como('i1', `select estimativa from public.vendas_indicador()`)).rows[0].estimativa
espera(`mudar o imposto não muda venda já registrada (${guardada})`, sim(Number(guardada) === 435), true)
await db.query(`update public.config_split set aliquota_pf = 27.5 where id = 1`)
espera('bonificação acima de 1000% é bloqueada', await reg('aprovado', 1200, k1.codigo, 'c1', L, hoje, 2000), false, 'bonificação')

// --- Split do exemplo do Eduardo (31/10/2026) ---
// PF, R$ 400, bonificação 100%: líquido 290 → indicador 145; bolo 145 + 290 = 435 → consultor 217,50 e Geralindica 217,50.
await reg('aprovado', 400, k1.codigo, 'c1', L, hoje, 100)
const ex = (await como('admin', `select * from public.admin_vendas() where cliente = 'Cliente' and consultor = 'Cons 1'`)).rows?.[0]
espera(`exemplo PF R$ 400: indicador 145 e Geralindica 217,50 (${ex?.estimativa_indicador} / ${ex?.estimativa_geralindica})`,
  sim(Number(ex?.estimativa_indicador) === 145 && Number(ex?.estimativa_geralindica) === 217.5 && Number(ex?.aliquota) === 27.5), true)
const sp = await um(`select * from private.split_venda(400, 27.5, 100)`)
espera(`consultor fica com 217,50 (${sp.consultor})`, sim(Number(sp.consultor) === 217.5 && Number(sp.bonificacao) === 290), true)
const pj = await um(`select * from private.split_venda(400, 6, 100)`)
espera(`PJ 6%: indicador 188, consultor e Geralindica 282 cada (${pj.indicador} / ${pj.consultor} / ${pj.geralindica})`,
  sim(Number(pj.indicador) === 188 && Number(pj.consultor) === 282 && Number(pj.geralindica) === 282), true)
espera('consultor vira PJ com CNPJ válido', await como('c2', `update public.profiles set tipo_pessoa = 'PJ', documento = '11.222.333/0001-81' where id = auth.uid()`), true)
espera('consultor escolhe a faixa 2 do PJ', await como('c2', `update public.consultores set faixa_pj = 2 where id = auth.uid()`), true)
espera('consultor PJ faixa 2 paga 15,5%', sim(Number((await um(`select private.aliquota_consultor($1) a`, [u.c2])).a) === 15.5), true)
espera('faixa do PJ só 1 ou 2', await como('c2', `update public.consultores set faixa_pj = 3 where id = auth.uid()`), false)

// --- QR Code abre o WhatsApp do consultor ---
const zap = async () => (await como(null, `select * from public.registrar_escaneamento($1)`, [k1.codigo])).rows?.[0]?.whatsapp
const geral = (await um(`select whatsapp_numero from public.config_split where id = 1`)).whatsapp_numero
espera(`consultor sem telefone: QR usa o número geral (${await zap()})`, sim((await zap()) === geral), true)
await como('c1', `update public.profiles set telefone = '(19) 98888-7777' where id = auth.uid()`)
espera(`QR abre o WhatsApp do consultor (${await zap()})`, sim((await zap()) === '5519988887777'), true)
espera('indicador fala com o próprio consultor', sim((await como('i1', `select public.whatsapp_meu_consultor() z`)).rows?.[0]?.z === '5519988887777'), true)
espera('QR com código inexistente não abre nada', sim((await como(null, `select * from public.registrar_escaneamento('NAOEXISTE')`)).rows.length === 0), true)

await reg('reprovado', 1200)
espera('venda reprovada não gera valor a receber', sim(Number((await como('i1', `select estimativa from public.vendas_indicador()`)).rows[0].estimativa) === 0), true)
espera('venda reprovada sai das métricas', sim((await um(`select vendas from public.consultores where id = $1`, [u.c1])).vendas === 0), true)

// --- Admin só acompanha ---
espera('admin vê as vendas registradas', await como('admin', `select * from public.admin_vendas()`), true)
espera('consultor não usa a lista do admin', await como('c1', `select * from public.admin_vendas()`), false, 'Apenas admin')
espera('admin configura o split', await como('admin', `update public.config_split set aliquota_pf = 10, pct_consultor_restante = null where id = 1`), true)
espera('indicador não mexe no split', sim((await como('i1', `update public.config_split set pct_indicador = 90 where id = 1 returning id`)).rows?.length !== 1), true)

// --- Filiação e limite de vagas ---
espera('consultor não muda o próprio limite de vagas', await como('c2', `select public.definir_limite_vagas($1, 30)`, [u.c2]), false, 'Apenas admin')
espera('admin reduz o limite (nunca abaixo da ocupação)', await como('admin', `select public.definir_limite_vagas($1, 0)`, [u.c2]), true)
espera('limite ficou na ocupação (1)', sim((await um(`select max_indicadores from public.consultores where id = $1`, [u.c2])).max_indicadores === 1), true)
espera('indicador não se filia a consultor lotado', await como('i1', `update public.indicadores set consultor_id = $1 where id = auth.uid()`, [u.c2]), false, 'vagas')
await como('admin', `select public.definir_limite_vagas($1, 30)`, [u.c2])
espera('indicador se filia a consultor com vaga', await como('i1', `update public.indicadores set consultor_id = $1 where id = auth.uid()`, [u.c2]), true)
espera('ocupação acompanha a troca', sim((await um(`select ocupacao from public.consultores where id = $1`, [u.c2])).ocupacao === 2), true)
espera('indicador não mexe na temperatura do consultor', sim((await como('i1', `update public.consultores set temperatura = 100 where id = $1 returning id`, [u.c2])).ok === false), true)

// --- Temperatura pela avaliação ---
const antes = (await um(`select temperatura from public.consultores where id = $1`, [u.c2])).temperatura
espera('indicador avalia o seu consultor', await como('i1', `insert into public.avaliacoes (consultor_id, indicador_id, estrelas, texto, autor) values ($1, auth.uid(), 5, 'Ótimo', 'x')`, [u.c2]), true)
const depois = (await um(`select temperatura from public.consultores where id = $1`, [u.c2])).temperatura
espera(`avaliação 5★ esquenta a temperatura (${antes} → ${depois})`, sim(depois > antes), true)
espera('indicador não avalia consultor de outra carteira', await como('i1', `insert into public.avaliacoes (consultor_id, indicador_id, estrelas, texto, autor) values ($1, auth.uid(), 1, 'x', 'x')`, [u.c1]), false)
const faixa = (await db.query(`select min(temperatura) mn, max(temperatura) mx from public.consultores`)).rows[0]
espera(`temperatura sempre entre 0 e 100 (${faixa.mn}–${faixa.mx})`, sim(faixa.mn >= 0 && faixa.mx <= 100), true)

// --- PJ ---
const tpj = (await um(`select tipo_pessoa from public.profiles where id = $1`, [u.ipj])).tipo_pessoa
espera(`cadastro PJ com CNPJ inválido entra como PF (${tpj})`, sim(tpj === 'PF'), true)
espera('indicador não vira PJ sem CNPJ', await como('i2', `update public.profiles set tipo_pessoa = 'PJ' where id = auth.uid()`), false, 'CNPJ válido')
espera('CNPJ com dígito errado é recusado', await como('i2', `update public.profiles set tipo_pessoa = 'PJ', documento = '11.222.333/0001-82' where id = auth.uid()`), false, 'CNPJ válido')
espera('indicador vira PJ com CNPJ válido', await como('i2', `update public.profiles set tipo_pessoa = 'PJ', documento = '11.222.333/0001-81' where id = auth.uid()`), true)
espera('indicador volta para PF livremente', await como('i2', `update public.profiles set tipo_pessoa = 'PF' where id = auth.uid()`), true)
espera('indicador não se promove a admin', await como('i2', `update public.profiles set papel = 'admin' where id = auth.uid()`), false)

// --- Contrato Gov.br (opção A: PDF assinado enviado pelo site, admin confere) ---
await criar('igov', { nome: 'Ind Gov', consultor_id: u.c1, contrato_assinado_em: '2026-11-07T10:00:00Z' })
const cgov = async () => um(`select contrato_assinado_em, contrato_arquivo, contrato_enviado_em from public.profiles where id = $1`, [u.igov])
espera('cadastro não consegue se marcar como assinado', sim((await cgov()).contrato_assinado_em === null), true)
espera('ninguém marca o próprio contrato como assinado', await como('igov', `update public.profiles set contrato_assinado_em = now() where id = auth.uid()`), false)
espera('não envia contrato na pasta de outra pessoa', await como('igov', `select public.enviar_contrato($1)`, [`${u.i1}/c.pdf`]), false, 'Arquivo inválido')
espera('só aceita PDF', await como('igov', `select public.enviar_contrato($1)`, [`${u.igov}/c.png`]), false, 'Arquivo inválido')
espera('envia o PDF assinado na própria pasta', await como('igov', `select public.enviar_contrato($1)`, [`${u.igov}/contrato.pdf`]), true)
espera('enviar não marca como assinado', sim((await cgov()).contrato_enviado_em && !(await cgov()).contrato_assinado_em), true)
espera('indicador não confere contrato', await como('i1', `select public.admin_conferir_contrato($1, true)`, [u.igov]), false, 'Apenas admin')
espera('admin não aprova quem não enviou', await como('admin', `select public.admin_conferir_contrato($1, true)`, [u.i2]), false, 'ainda não enviou')
espera('admin recusa e a pessoa envia de novo', await como('admin', `select public.admin_conferir_contrato($1, false)`, [u.igov]), true)
espera('recusado volta a ficar sem arquivo', sim((await cgov()).contrato_arquivo === null), true)
await como('igov', `select public.enviar_contrato($1)`, [`${u.igov}/contrato-2.pdf`])
espera('admin aprova o contrato', await como('admin', `select public.admin_conferir_contrato($1, true)`, [u.igov]), true)
espera('aprovado fica assinado', sim((await cgov()).contrato_assinado_em), true)
espera('depois de conferido não troca o arquivo', await como('igov', `select public.enviar_contrato($1)`, [`${u.igov}/outro.pdf`]), false, 'já foi conferido')
const ag = await como('admin', `select contrato_enviado_em, contrato_arquivo from public.admin_indicadores() where id = $1`, [u.igov])
espera('lista do admin mostra o arquivo enviado', sim(ag.ok && ag.rows[0]?.contrato_arquivo), true)

// --- Aprovação do consultor pelo admin ---
espera('consultor novo nasce sem aprovação', sim(aprovado0 === false), true)
await criar('ic3', { nome: 'Ind do C3', consultor_id: u.c3 })
espera('cadastro com consultor não aprovado entra sem consultor', sim((await um(`select consultor_id from public.indicadores where id = $1`, [u.ic3])).consultor_id === null), true)
espera('indicador não entra na carteira de consultor não aprovado', await como('ic3', `update public.indicadores set consultor_id = $1 where id = auth.uid()`, [u.c3]), false, 'ainda não foi aprovado')
const vit = await como('i1', `select count(*)::int n from public.consultores where id = $1`, [u.c3])
espera('consultor não aprovado não aparece na vitrine', sim(vit.ok && vit.rows[0].n === 0), true)
espera('consultor não se aprova sozinho', await como('c3', `update public.consultores set aprovado = true where id = auth.uid()`), false)
espera('consultor não usa a função do admin', await como('c3', `select public.admin_aprovar_consultor(auth.uid(), true)`), false, 'Apenas admin')
espera('admin aprova o consultor', await como('admin', `select public.admin_aprovar_consultor($1, true)`, [u.c3]), true)
const vit2 = await como('i1', `select count(*)::int n from public.consultores where id = $1`, [u.c3])
espera('aprovado aparece na vitrine', sim(vit2.ok && vit2.rows[0].n === 1), true)
espera('indicador entra na carteira depois da aprovação', await como('ic3', `update public.indicadores set consultor_id = $1 where id = auth.uid()`, [u.c3]), true)

// --- Chat interno, administrador e Guardião (07/12/2026) ---
await criar('cli', { papel: 'cliente', nome: 'Ana Cliente' })
await criar('cli2', { papel: 'cliente' })
espera('login do QR vira cliente', sim((await um(`select papel from public.profiles where id = $1`, [u.cli])).papel === 'cliente'), true)
espera('visitante não lê mensagens', sim(!(await um(`select has_table_privilege('anon', 'public.mensagens', 'select') p`)).p), true)
espera('cliente não ganha carteira nem canal', sim(!(await um(`select 1 x from public.indicadores where id = $1`, [u.cli])) && !(await um(`select 1 x from public.canais where indicador_id = $1`, [u.cli]))), true)
const qr = await como(null, `select * from public.abrir_qr($1)`, [k1.codigo])
espera('QR mostra o consultor (sem telefone)', sim(qr.ok && qr.rows[0]?.valido && qr.rows[0]?.consultor && !('whatsapp' in qr.rows[0])), true)
espera('QR antigo com WhatsApp não é mais público', sim(!(await um(`select has_function_privilege('anon', 'public.registrar_escaneamento(text)', 'execute') p`)).p), true)
espera('visitante pode abrir o QR novo', sim((await um(`select has_function_privilege('anon', 'public.abrir_qr(text)', 'execute') p`)).p), true)
espera('cliente precisa de celular com DDD', await como('cli', `select public.iniciar_conversa('Ana', '9999', $1)`, [k1.codigo]), false, 'celular')
espera('indicador não abre conversa como cliente', await como('i1', `select public.iniciar_conversa('Ind', '19999998888', $1)`, [k1.codigo]), false, 'conta de parceiro')
const ini = await como('cli', `select public.iniciar_conversa('Ana Souza', '(19) 99999-8888', $1) as id`, [k1.codigo])
espera('cliente inicia conversa pelo QR', ini, true)
const conv = ini.rows?.[0]?.id
const cv = await um(`select c.*, l.indicador_id, l.canal_id, l.telefone from public.conversas c join public.leads l on l.id = c.lead_id where c.id = $1`, [conv])
espera('conversa vai para o consultor do indicador e o lead fica com o indicador', sim(cv && cv.consultor_id === u.c2 && cv.indicador_id === u.i1), true)
espera('telefone do cliente não vai para o lead (consultor não vê)', sim(cv && cv.telefone === null), true)
const ini2 = await como('cli', `select public.iniciar_conversa('Ana Souza', '19999998888', $1) as id`, [k1.codigo])
espera('escanear de novo volta para a mesma conversa', sim(ini2.ok && ini2.rows[0].id === conv), true)
const telc = await como('c2', `select telefone from public.profiles where id = $1`, [u.cli])
espera('consultor não lê o cadastro do cliente', sim(telc.ok && telc.rows.length === 0), true)

for (const [quem, txt] of [['cli', 'Quero um plano para 3 pessoas, idades 35 40 12 e 8'], ['c2', 'Claro! O valor fica R$ 1.250,00 por mês, vigência 07/12/2026.'], ['cli', 'Moro no CEP 13010-000, em Campinas']]) {
  const r = await como(quem, `select bloqueada from public.enviar_mensagem($1, $2)`, [conv, txt])
  espera(`mensagem normal passa pelo Guardião: "${txt}"`, sim(r.ok && r.rows[0].bloqueada === false), true)
}
espera('outro cliente não manda na conversa', await como('cli2', `select public.enviar_mensagem($1, 'oi')`, [conv]), false, 'não encontrada')
espera('outro consultor não manda na conversa', await como('c1', `select public.enviar_mensagem($1, 'oi')`, [conv]), false, 'não encontrada')
const lidas = await como('cli2', `select count(*)::int n from public.mensagens where conversa_id = $1`, [conv])
espera('outro cliente não lê as mensagens', sim(lidas.ok && lidas.rows[0].n === 0), true)
espera('ninguém grava mensagem direto na tabela', await como('cli', `insert into public.mensagens (conversa_id, autor_papel, texto) values ($1, 'cliente', 'x')`, [conv]), false)

for (const [nome, txt] of [['telefone', 'me chama no (19) 99876-5432'], ['WhatsApp', 'me passa teu whats'], ['e-mail', 'manda pra ana@gmail.com'], ['Pix', 'faz um pix direto pra mim'], ['CPF', 'meu cpf 123.456.789-09'], ['link', 'olha wa.me/5519999'] ]) {
  const r = await como('c2', `select bloqueada, texto from public.enviar_mensagem($1, $2)`, [conv, txt])
  espera(`Guardião bloqueia ${nome}`, sim(r.ok && r.rows[0].bloqueada && !r.rows[0].texto.includes(txt)), true)
}
const al = await como('admin', `select count(*)::int n from public.admin_alertas_guardiao()`)
espera('admin vê os alertas do Guardião com o texto original', sim(al.ok && al.rows[0].n === 6), true)
espera('consultor não vê os alertas', await como('c2', `select * from public.admin_alertas_guardiao()`), false, 'Apenas admin')

// Equipe: convite e login do administrador
espera('indicador não convida administrador', await como('i1', `select public.admin_convidar_administrador('adm@t.st', 'Adm')`), false, 'Apenas admin')
espera('não convida e-mail que já é de indicador', await como('admin', `select public.admin_convidar_administrador($1, 'Xx')`, ['i1@t.st']), false, 'já tem conta')
espera('admin convida administrador', await como('admin', `select public.admin_convidar_administrador('ADM@t.st ', 'Bia Adm')`), true)
let falhouSemConvite = false
try { await criar('intruso', { papel: 'equipe', nome: 'Intruso' }) } catch { falhouSemConvite = true }
espera('cadastro de equipe sem convite é recusado', sim(falhouSemConvite), true)
await criar('adm', { papel: 'equipe' })
espera('convidado entra como administrador', sim((await um(`select papel, nome from public.profiles where id = $1`, [u.adm])).papel === 'administrador'), true)
const eq = await como('admin', `select situacao from public.admin_equipe()`)
espera('equipe lista o administrador ativo', sim(eq.ok && eq.rows.some((r) => r.situacao === 'ativo')), true)

espera('administrador não envia contrato antes do pedido do consultor', await como('adm', `select public.enviar_contrato_cliente($1, null, 'https://pag.exemplo/1')`, [conv]), false, 'ainda não pediu')
espera('cliente não pede contrato', await como('cli', `select public.solicitar_contrato($1, 'Plano X', 500)`, [conv]), false, 'não encontrada')
espera('consultor fecha e pede o contrato', await como('c2', `select public.solicitar_contrato($1, 'Amil 400 Enfermaria', 650)`, [conv]), true)
const ld = await um(`select l.etapa, l.valor_adesao from public.leads l join public.conversas c on c.lead_id = l.id where c.id = $1`, [conv])
espera('lead vai para a etapa contrato com o valor', sim(ld.etapa === 'contrato' && Number(ld.valor_adesao) === 650), true)
const fila = await como('adm', `select status from public.minhas_conversas() where id = $1`, [conv])
espera('administrador vê a conversa na fila', sim(fila.ok && fila.rows[0]?.status === 'aguardando_contrato'), true)
const dc = await como('adm', `select telefone from public.cliente_da_conversa($1)`, [conv])
espera('administrador vê o telefone do cliente para o contrato', sim(dc.ok && dc.rows[0]?.telefone === '19999998888'), true)
espera('consultor não usa os dados do cliente da equipe', await como('c2', `select * from public.cliente_da_conversa($1)`, [conv]), false, 'Apenas a equipe')
espera('administrador entra na conversa', await como('adm', `select public.assumir_conversa($1)`, [conv]), true)
espera('PDF de outra pasta é recusado', await como('adm', `select public.enviar_contrato_cliente($1, 'outra/c.pdf')`, [conv]), false, 'Arquivo inválido')
espera('link sem https é recusado', await como('adm', `select public.enviar_contrato_cliente($1, null, 'http://x')`, [conv]), false, 'https')
espera('administrador envia o contrato ao cliente', await como('adm', `select public.enviar_contrato_cliente($1, $2, 'https://pagamento.operadora.com.br/123')`, [conv, `${conv}/contrato.pdf`]), true)
const msgAdm = await como('adm', `select public.enviar_mensagem($1, 'Pague pelo link https://pagamento.operadora.com.br/123') as m`, [conv])
espera('Guardião não bloqueia a equipe', sim(msgAdm.ok && !msgAdm.rows[0].m.includes('bloqueada')), true)
const vistas = await como('cli', `select tipo, link from public.mensagens where conversa_id = $1 and tipo = 'contrato'`, [conv])
espera('cliente recebe o contrato na conversa', sim(vistas.ok && vistas.rows[0]?.link), true)
const lista = await como('cli', `select meu_papel, administrador, lead_id from public.minhas_conversas()`)
espera('cliente vê quem é o administrador e não vê o id do lead', sim(lista.ok && lista.rows[0].meu_papel === 'cliente' && lista.rows[0].administrador === 'Bia Adm' && lista.rows[0].lead_id === null), true)
espera('consultor encerra a conversa', await como('c2', `select public.encerrar_conversa($1)`, [conv]), true)
espera('conversa encerrada não recebe mensagem', await como('cli', `select public.enviar_mensagem($1, 'oi')`, [conv]), false, 'encerrada')
espera('admin desativa o administrador', await como('admin', `select public.admin_desativar_administrador($1)`, [u.adm]), true)
const sem = await como('adm', `select count(*)::int n from public.conversas`)
espera('desativado perde acesso às conversas', sim(sem.ok && sem.rows[0].n === 0), true)

// --- Robô guardião (08/12/2026) ---
await criar('cli3', { papel: 'cliente', nome: 'Rita' })
const conv3 = (await como('cli3', `select public.iniciar_conversa('Rita Lima', '19988887777', $1) as id`, [k1.codigo])).rows?.[0]?.id
for (const [nome, txt] of [['número por extenso', 'nove nove oito sete seis 5 quatro 3 2 1'], ['e-mail disfarçado', 'manda no fulano arroba gmail'], ['perfil de rede social', 'me segue la @rita.lima'], ['pedido de número', 'me passa seu numero que eu te ligo'], ['dados bancários', 'agencia 1234 conta 56789-0']]) {
  const r = await como('c2', `select bloqueada from public.enviar_mensagem($1, $2)`, [conv3, txt])
  espera(`robô guardião bloqueia ${nome}`, sim(r.ok && r.rows[0].bloqueada), true)
}
for (const txt of ['São 3 parcelas de 400,00 - 350,00 - 300,00', 'Qual o número do contrato?', 'um dois tres, testando']) {
  const r = await como('cli3', `select bloqueada from public.enviar_mensagem($1, $2)`, [conv3, txt])
  espera(`robô guardião deixa passar: "${txt}"`, sim(r.ok && !r.rows[0].bloqueada), true)
}
const desc = await como('c2', `select bloqueada from public.enviar_mensagem($1, 'Consigo te dar um desconto na adesão se fechar hoje')`, [conv3])
const aviso = await como('admin', `select count(*)::int n from public.admin_alertas_guardiao() where not bloqueou`)
espera('consultor falando em desconto passa, mas vira aviso para o admin', sim(desc.ok && !desc.rows[0].bloqueada && aviso.ok && aviso.rows[0].n === 1), true)

espera('consultor não mexe na tabela de planos', await como('c2', `select public.admin_salvar_plano(null, 'Amil', 'Amil 400', true, 500, 100)`), false, 'Apenas admin')
const pl = (await como('admin', `select public.admin_salvar_plano(null, 'Amil', 'Amil 400 Enfermaria', true, 650, 120) as id`)).rows?.[0]?.id
espera('admin cadastra plano na tabela', sim(pl), true)
espera('consultor lê o nome do plano', sim((await como('c2', `select nome from public.planos_tabela`)).rows?.[0]?.nome === 'Amil 400 Enfermaria'), true)
espera('consultor não lê o valor de tabela', await como('c2', `select valor_adesao from public.planos_tabela`), false, 'permission denied')

await como('c2', `select public.solicitar_contrato($1, 'Amil 400 Enfermaria', 650)`, [conv3])
const lead3 = (await um(`select lead_id from public.conversas where id = $1`, [conv3])).lead_id
espera('consultor registra venda com o plano', await como('c2', `select public.registrar_venda($1, 'Rita', $2, 500, $3, 'aguardando_entrevista', null, $4)`, [lead3, k1.codigo, hoje, pl]), true)
const gv = await como('admin', `select string_agg(regra, ',' order by regra) r from public.admin_guardiao_vendas()`)
espera('desconto no ato e valor abaixo do pedido de contrato viram alerta', sim(gv.ok && gv.rows[0].r === 'desconto_ato_venda,valor_menor_que_contrato'), true)
espera('consultor não vê os alertas de venda', await como('c2', `select * from public.admin_guardiao_vendas()`), false, 'Apenas admin')
await como('c2', `select public.registrar_venda($1, 'Rita', $2, 650, $3, 'aprovado', 80, $4)`, [lead3, k1.codigo, hoje, pl])
const gv2 = await como('admin', `select id, regra from public.admin_guardiao_vendas()`)
espera('valor corrigido limpa os alertas e bonificação abaixo da tabela vira alerta', sim(gv2.ok && gv2.rows.length === 1 && gv2.rows[0].regra === 'bonificacao_abaixo'), true)
espera('admin marca o alerta como revisado', await como('admin', `select public.admin_revisar_alerta_guardiao('venda', $1)`, [gv2.rows?.[0]?.id]), true)
espera('cliente não revisa alerta', await como('cli3', `select public.admin_revisar_alerta_guardiao('venda', $1)`, [gv2.rows?.[0]?.id]), false, 'Apenas admin')
await como('admin', `select public.admin_salvar_plano($1, 'Amil', 'Amil 400 Enfermaria', false, 700, 40)`, [pl])
const gv3 = await como('admin', `select count(*)::int n from public.admin_guardiao_vendas() where revisado_em is null`)
espera('tabela nova reavalia a venda (plano sem ato da venda não acusa desconto)', sim(gv3.ok && gv3.rows[0].n === 0), true)

// --- Saldo por indicador (10/12/2026) ---
const saldo = await como('c2', `select leads::int, aprovados::int, a_repassar, ja_pago from public.meus_indicadores() where id = $1`, [u.i1])
espera('consultor vê indicados, fechados, quanto deve e quanto já pagou ao indicador', sim(saldo.ok && saldo.rows.length === 1 && saldo.rows[0].aprovados >= 1), true)
const vRita = (await um(`select id from public.vendas where lead_id = $1`, [lead3])).id
espera('outro consultor não marca o Pix', await como('c1', `select public.marcar_pix_indicador($1)`, [vRita]), false, 'não encontrada')
espera('consultor marca que fez o Pix do indicador', await como('c2', `select public.marcar_pix_indicador($1)`, [vRita]), true)
const saldo2 = await como('c2', `select a_repassar, ja_pago from public.meus_indicadores() where id = $1`, [u.i1])
espera('Pix marcado sai do que ele deve', sim(saldo2.ok && Number(saldo2.rows[0].ja_pago) > 0 && Number(saldo2.rows[0].a_repassar) < Number(saldo.rows[0].a_repassar)), true)
const plan = await como('i1', `select consultor, indicados::int, fechados::int, recebido from public.indicacoes_por_consultor()`)
espera('indicador vê a planilha por consultor', sim(plan.ok && plan.rows.length >= 1 && plan.rows.some((r) => Number(r.recebido) > 0)), true)
espera('indicador continua sem ler vendas', sim((await como('i1', `select count(*)::int n from public.vendas`)).rows?.[0]?.n === 0), true)

// --- Área dos sócios ---
await db.query(`insert into private.socios (email, nome) values ('socio@t.st', 'Sócio Teste')`)
let socioRecusado = false
try { await criar('intruso2', { papel: 'socio', nome: 'X' }) } catch { socioRecusado = true }
espera('e-mail fora da lista não entra na área dos sócios', sim(socioRecusado), true)
await criar('socio', { papel: 'socio', nome: 'Sócio Teste' })
espera('e-mail liberado vira admin', sim((await um(`select papel from public.profiles where id = $1`, [u.socio])).papel === 'admin'), true)
espera('ninguém lê a lista de sócios pela API', sim(!(await um(`select has_table_privilege('authenticated', 'private.socios', 'select') p`)).p), true)

console.log(falhas ? `\n${falhas} teste(s) falharam` : '\nTodos os testes passaram')
process.exit(falhas ? 1 : 0)
