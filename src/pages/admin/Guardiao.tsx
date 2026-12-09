import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BadgePercent, Check, Loader2, MessageSquareWarning, Pencil, ShieldAlert, Undo2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { brl, cn } from '@/lib/utils'
import { dataBR, dataHoraBR } from '@/lib/negocio'
import type { AlertaVenda, PlanoTabela, RegraGuardiaoVenda } from '@/lib/types'
import { Card, Segmentado, TituloPagina } from '@/components/painel/comum'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { StatusBadge } from '@/components/ui/badges'
import { Carregando, ErroBox, Vazio, useToast } from '@/components/ui/feedback'

type AlertaChat = {
  id: string
  conversa_id: string
  autor: string
  autor_papel: string
  consultor: string
  motivos: string[]
  texto_original: string
  bloqueou: boolean
  revisado_em: string | null
  created_at: string
}

type Aba = 'chat' | 'vendas' | 'planos'

/**
 * Robô guardião (Admin → Guardião). Três abas:
 *  Chat: mensagens bloqueadas (telefone, e-mail, Pix, links) e avisos sem bloqueio (consultor falando em desconto).
 *  Vendas: o que o robô achou ao comparar cada venda com a tabela de planos e com o pedido de contrato do chat.
 *  Tabela de planos: valor de tabela da adesão (ato da venda) e bonificação de cada plano. É a referência do robô.
 */
export function Guardiao() {
  const [aba, setAba] = useState<Aba>('chat')
  const vendas = useAlertasVenda()
  const pendentesVendas = (vendas.data ?? []).filter((a) => !a.revisado_em).length
  return (
    <>
      <TituloPagina titulo="Guardião" sub="Robô que vigia o chat e confere as vendas registradas" />
      <Segmentado
        opcoes={[
          { v: 'chat', label: 'Chat' },
          { v: 'vendas', label: pendentesVendas ? `Vendas (${pendentesVendas})` : 'Vendas' },
          { v: 'planos', label: 'Tabela de planos' },
        ]}
        valor={aba}
        onChange={setAba}
        className="max-w-[520px]"
      />
      {aba === 'chat' ? <AbaChat /> : aba === 'vendas' ? <AbaVendas q={vendas} irParaPlanos={() => setAba('planos')} /> : <AbaPlanos />}
    </>
  )
}

// ---------------- Revisar ----------------
function useRevisar(tipo: 'chat' | 'venda') {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async ({ id, revisado }: { id: string; revisado: boolean }) => {
      const { error } = await supabase.rpc('admin_revisar_alerta_guardiao', { p_tipo: tipo, p_id: id, p_revisado: revisado })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['adm', tipo === 'chat' ? 'guardiao' : 'guardiao-vendas'] }),
    onError: (e) => toast(mensagemErro(e), 'erro'),
  })
}

function BotaoRevisar({ revisado, onClick, carregando }: { revisado: boolean; onClick: () => void; carregando: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={carregando}
      className={cn(
        'flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-bold',
        revisado ? 'bg-ink-50 text-ink-600 hover:text-ink-950' : 'bg-verde-50 text-verde-900 hover:bg-verde-100',
      )}
    >
      {revisado ? <Undo2 size={14} /> : <Check size={14} />}
      {revisado ? 'Reabrir' : 'Marcar como revisado'}
    </button>
  )
}

// ---------------- Chat ----------------
function AbaChat() {
  const q = useQuery({
    queryKey: ['adm', 'guardiao'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_alertas_guardiao')
      if (error) throw error
      return (data ?? []) as AlertaChat[]
    },
  })
  const revisar = useRevisar('chat')
  if (q.isLoading) return <Carregando />
  if (q.error) return <ErroBox erro={q.error} onRetry={() => q.refetch()} />
  if (!q.data?.length)
    return <Vazio titulo="Nada no chat até agora" texto="Quando cliente ou consultor tentar trocar contato pelo chat, a mensagem é bloqueada e aparece aqui. Consultor falando em desconto também aparece, sem bloquear." />

  const porConsultor = new Map<string, number>()
  for (const a of q.data) if (a.autor_papel === 'consultor' && !a.revisado_em) porConsultor.set(a.consultor, (porConsultor.get(a.consultor) ?? 0) + 1)
  const ranking = [...porConsultor.entries()].sort((a, b) => b[1] - a[1])

  return (
    <>
      {ranking.length > 0 && (
        <Card className="flex flex-wrap gap-2 p-4">
          <span className="w-full text-[12px] font-bold uppercase tracking-[.06em] text-ink-400">Consultores com alertas para revisar</span>
          {ranking.map(([nome, n]) => (
            <span key={nome} className="rounded-full bg-vermelho-bg px-3 py-1 text-[13px] font-bold text-vermelho-fg">
              {nome} · {n}
            </span>
          ))}
        </Card>
      )}
      <div className="flex flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white">
        {q.data.map((a) => (
          <div key={a.id} className={cn('flex items-start gap-3 border-b border-ink-100 px-4 py-3.5 last:border-b-0', a.revisado_em && 'opacity-60')}>
            {a.bloqueou ? <ShieldAlert size={20} className="mt-0.5 shrink-0 text-vermelho-fg" /> : <MessageSquareWarning size={20} className="mt-0.5 shrink-0 text-ambar-fg" />}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <b>{a.autor}</b>
                <span className="text-ink-400">({a.autor_papel})</span>
                <span className="text-ink-400">· consultor {a.consultor}</span>
                <span className="ml-auto text-[12px] font-semibold text-ink-400">{dataHoraBR(a.created_at)}</span>
              </div>
              <span className="break-words text-[14px] text-ink-800">“{a.texto_original}”</span>
              <span className={cn('text-[12px] font-bold', a.bloqueou ? 'text-vermelho-fg' : 'text-ambar-fg')}>
                {a.bloqueou ? 'Bloqueada: ' : 'Aviso (a mensagem passou): '}
                {a.motivos.join(' · ')}
              </span>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Link to={`/admin/conversas/${a.conversa_id}`} className="text-[12px] font-bold text-verde-700 hover:text-verde-900">
                  Abrir conversa
                </Link>
                <span className="ml-auto" />
                <BotaoRevisar revisado={!!a.revisado_em} carregando={revisar.isPending} onClick={() => revisar.mutate({ id: a.id, revisado: !a.revisado_em })} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

// ---------------- Vendas ----------------
const REGRAS: Record<RegraGuardiaoVenda, string> = {
  desconto_ato_venda: 'Desconto no ato da venda',
  valor_menor_que_contrato: 'Valor abaixo do pedido de contrato',
  bonificacao_abaixo: 'Bonificação abaixo da tabela',
  reprovada_apos_contrato: 'Reprovada depois do contrato',
}

function useAlertasVenda() {
  return useQuery({
    queryKey: ['adm', 'guardiao-vendas'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_guardiao_vendas')
      if (error) throw error
      return (data ?? []) as AlertaVenda[]
    },
  })
}

function AbaVendas({ q, irParaPlanos }: { q: ReturnType<typeof useAlertasVenda>; irParaPlanos: () => void }) {
  const revisar = useRevisar('venda')
  if (q.isLoading) return <Carregando />
  if (q.error) return <ErroBox erro={q.error} onRetry={() => q.refetch()} />
  if (!q.data?.length)
    return (
      <Vazio
        titulo="Nenhuma venda com alerta"
        texto="O robô confere cada venda registrada: desconto na adesão, valor menor que o do pedido de contrato, bonificação abaixo da tabela e venda reprovada depois do contrato. Para pegar descontos, preencha a tabela de planos."
      >
        <Button variant="outline" size="sm" onClick={irParaPlanos}>
          Abrir a tabela de planos
        </Button>
      </Vazio>
    )
  return (
    <div className="flex flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white">
      {q.data.map((a) => (
        <div key={a.id} className={cn('flex items-start gap-3 border-b border-ink-100 px-4 py-3.5 last:border-b-0', a.revisado_em && 'opacity-60')}>
          <BadgePercent size={20} className={cn('mt-0.5 shrink-0', a.gravidade === 'alta' ? 'text-vermelho-fg' : 'text-ambar-fg')} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <b className={a.gravidade === 'alta' ? 'text-vermelho-fg' : 'text-ambar-fg'}>{REGRAS[a.regra]}</b>
              <span className="text-ink-400">· consultor {a.consultor}</span>
              <span className="ml-auto text-[12px] font-semibold text-ink-400">{dataHoraBR(a.created_at)}</span>
            </div>
            <span className="text-[14px] leading-[1.45] text-ink-800">{a.detalhe}</span>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[12px] text-ink-600">
              <span>
                Venda de {a.cliente} em {dataBR(a.data_venda + 'T12:00')}
              </span>
              <StatusBadge status={a.status} />
              <span className="ml-auto" />
              <BotaoRevisar revisado={!!a.revisado_em} carregando={revisar.isPending} onClick={() => revisar.mutate({ id: a.id, revisado: !a.revisado_em })} />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

// ---------------- Tabela de planos ----------------
const VAZIO = { id: null as string | null, operadora: '', nome: '', ato: true, valor: '', bonif: '', ativo: true }
const paraTexto = (n: number | null) => (n == null ? '' : String(Number(n)).replace('.', ','))
const paraNumero = (t: string) => (t.trim() === '' ? null : Number(t.replace(/\./g, '').replace(',', '.')))

function AbaPlanos() {
  const qc = useQueryClient()
  const toast = useToast()
  const [f, setF] = useState(VAZIO)
  const [aberto, setAberto] = useState(false)
  const q = useQuery({
    queryKey: ['adm', 'planos'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_planos_tabela')
      if (error) throw error
      return (data ?? []) as PlanoTabela[]
    },
  })
  const salvar = useMutation({
    mutationFn: async () => {
      const valor = paraNumero(f.valor)
      const bonif = paraNumero(f.bonif)
      if (valor != null && (Number.isNaN(valor) || valor <= 0)) throw new Error('Valor da adesão inválido.')
      if (bonif != null && (Number.isNaN(bonif) || bonif < 0 || bonif > 1000)) throw new Error('A bonificação vai de 0 a 1000%.')
      const { error } = await supabase.rpc('admin_salvar_plano', {
        p_id: f.id,
        p_operadora: f.operadora.trim(),
        p_nome: f.nome.trim(),
        p_tem_ato_venda: f.ato,
        p_valor_adesao: valor,
        p_bonificacao_pct: bonif,
        p_ativo: f.ativo,
      })
      if (error) throw error
    },
    onSuccess: () => {
      toast(f.id ? 'Plano atualizado. O robô reavaliou as vendas dele.' : 'Plano cadastrado.')
      setF(VAZIO)
      setAberto(false)
      qc.invalidateQueries({ queryKey: ['adm', 'planos'] })
      qc.invalidateQueries({ queryKey: ['adm', 'guardiao-vendas'] })
      qc.invalidateQueries({ queryKey: ['planos'] })
    },
    onError: (e) => toast(mensagemErro(e), 'erro'),
  })

  const editar = (p: PlanoTabela) => {
    setF({ id: p.id, operadora: p.operadora, nome: p.nome, ato: p.tem_ato_venda, valor: paraTexto(p.valor_adesao), bonif: paraTexto(p.bonificacao_pct), ativo: p.ativo })
    setAberto(true)
  }

  if (q.isLoading) return <Carregando />
  if (q.error) return <ErroBox erro={q.error} onRetry={() => q.refetch()} />

  return (
    <>
      <p className="m-0 max-w-[720px] text-[14px] leading-[1.5] text-ink-600">
        O consultor escolhe o plano ao registrar a venda e não vê estes valores. Adesão abaixo da tabela (em plano com ato da venda) vira alerta de desconto; bonificação abaixo da do plano
        também. Sem bonificação aqui, o robô usa a sugerida em Split.
      </p>
      {aberto ? (
        <Card className="flex max-w-[720px] flex-col gap-3 p-5">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              salvar.mutate()
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Operadora" value={f.operadora} onChange={(e) => setF({ ...f, operadora: e.target.value })} placeholder="Ex.: Amil" required />
              <Field label="Plano" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="Ex.: Amil 400 Enfermaria" required />
              <Field label="Adesão de tabela (R$)" value={f.valor} inputMode="decimal" onChange={(e) => setF({ ...f, valor: e.target.value.replace(/[^\d,.]/g, '') })} placeholder="Vazio = sem valor de referência" />
              <Field label="Bonificação da operadora (%)" value={f.bonif} inputMode="decimal" onChange={(e) => setF({ ...f, bonif: e.target.value.replace(/[^\d,.]/g, '') })} placeholder="Vazio = a sugerida em Split" />
            </div>
            <label className="flex items-center gap-2 text-[14px] font-semibold">
              <input type="checkbox" checked={f.ato} onChange={(e) => setF({ ...f, ato: e.target.checked })} className="size-4 accent-verde-600" />
              Cobra adesão no ato da venda (desconto aqui vira alerta)
            </label>
            {f.id && (
              <label className="flex items-center gap-2 text-[14px] font-semibold">
                <input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} className="size-4 accent-verde-600" />
                Ativo (aparece para o consultor)
              </label>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => (setF(VAZIO), setAberto(false))}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={salvar.isPending}>
                {salvar.isPending && <Loader2 size={16} className="animate-spin" />}
                {f.id ? 'Salvar plano' : 'Cadastrar plano'}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Button variant="primary" size="sm" className="self-start" onClick={() => (setF(VAZIO), setAberto(true))}>
          Cadastrar plano
        </Button>
      )}
      {!q.data?.length ? (
        <Vazio titulo="Nenhum plano na tabela" texto="Cadastre os planos que os consultores vendem, com o valor da adesão e a bonificação da operadora." />
      ) : (
        <div className="overflow-x-auto rounded-[18px] border border-ink-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="text-[12px] font-bold uppercase tracking-[.05em] text-ink-400">
              <tr className="border-b border-ink-100">
                <th className="px-4 py-3">Plano</th>
                <th className="px-4 py-3">Ato da venda</th>
                <th className="px-4 py-3">Adesão de tabela</th>
                <th className="px-4 py-3">Bonificação</th>
                <th className="px-4 py-3">Vendas</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((p) => (
                <tr key={p.id} className={cn('border-b border-ink-100 last:border-b-0', !p.ativo && 'opacity-50')}>
                  <td className="px-4 py-3">
                    <div className="font-bold">{p.nome}</div>
                    <div className="text-[12px] text-ink-600">
                      {p.operadora}
                      {!p.ativo && ' · inativo'}
                    </div>
                  </td>
                  <td className="px-4 py-3">{p.tem_ato_venda ? 'Sim' : 'Não'}</td>
                  <td className="px-4 py-3">{p.valor_adesao == null ? '—' : brl(Number(p.valor_adesao))}</td>
                  <td className="px-4 py-3">{p.bonificacao_pct == null ? 'Sugerida' : `${paraTexto(p.bonificacao_pct)}%`}</td>
                  <td className="px-4 py-3">{Number(p.vendas)}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" onClick={() => editar(p)} className="inline-flex cursor-pointer items-center gap-1 text-[13px] font-bold text-ink-600 hover:text-ink-950">
                      <Pencil size={14} /> Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
