import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download, ExternalLink, FileText, Loader2, MessageCircle, Send, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { mensagemErro } from '@/lib/supabase'
import { dataHoraBR, primeiroNome, tempoDesde } from '@/lib/negocio'
import { brl, cn } from '@/lib/utils'
import type { Conversa, Mensagem } from '@/lib/types'
import { Avatar } from '@/components/painel/comum'
import { Carregando, ErroBox, Vazio, useToast } from '@/components/ui/feedback'
import { STATUS_CONVERSA, linkContrato, useEnviarMensagem, useMensagens } from '@/data/chat'

export function StatusConversaBadge({ status }: { status: Conversa['status'] }) {
  const s = STATUS_CONVERSA[status]
  return <span className={cn('whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-extrabold', s.bg, s.fg)}>{s.label}</span>
}

function nomeAutor(m: Mensagem, c: Conversa) {
  if (m.autor_papel === 'cliente') return primeiroNome(c.cliente)
  if (m.autor_papel === 'consultor') return `${primeiroNome(c.consultor)} · consultor(a)`
  return `${c.administrador ? primeiroNome(c.administrador) : 'Equipe'} · Geralindica`
}

/** Título da conversa do ponto de vista de quem está olhando. */
export function tituloConversa(c: Conversa) {
  if (c.meu_papel === 'cliente') return c.consultor
  if (c.meu_papel === 'consultor') return c.cliente
  return `${c.cliente} ↔ ${c.consultor}`
}

/** Lista de conversas (mesmo visual para cliente, consultor e equipe). */
export function ListaConversas({ conversas, base, vazio }: { conversas: Conversa[]; base: string; vazio: ReactNode }) {
  if (!conversas.length) return <>{vazio}</>
  return (
    <div className="flex flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white">
      {conversas.map((c) => (
        <Link key={c.id} to={`${base}/${c.id}`} className="flex items-center gap-3 border-b border-ink-100 px-4 py-3.5 last:border-b-0 hover:bg-ink-50">
          <Avatar nome={c.meu_papel === 'consultor' ? c.cliente : c.consultor} foto={c.meu_papel === 'consultor' ? null : c.consultor_foto} size={42} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="truncate text-[15px] font-extrabold">{tituloConversa(c)}</span>
              <span className="ml-auto shrink-0 text-[12px] font-semibold text-ink-400">{tempoDesde(c.ultima_mensagem_em)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="truncate text-[13px] text-ink-600">{c.ultima_mensagem ?? 'Sem mensagens'}</span>
              <span className="ml-auto shrink-0">
                <StatusConversaBadge status={c.status} />
              </span>
            </div>
          </div>
        </Link>
      ))}
    </div>
  )
}

function CartaoContrato({ m }: { m: Mensagem }) {
  const toast = useToast()
  const [baixando, setBaixando] = useState(false)
  const baixar = async () => {
    if (!m.arquivo) return
    setBaixando(true)
    try {
      window.open(await linkContrato(m.arquivo), '_blank', 'noopener')
    } catch (e) {
      toast(mensagemErro(e), 'erro')
    } finally {
      setBaixando(false)
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-verde-200 bg-verde-50 p-4">
      <div className="flex items-center gap-2 text-[14px] font-extrabold text-verde-900">
        <FileText size={18} />
        Contrato do plano de saúde
      </div>
      <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.5] text-ink-800">{m.texto}</p>
      <div className="flex flex-wrap gap-2">
        {m.arquivo && (
          <button type="button" onClick={baixar} className="flex h-10 cursor-pointer items-center gap-2 rounded-[12px] border border-ink-200 bg-white px-4 text-[14px] font-bold">
            {baixando ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            Baixar contrato (PDF)
          </button>
        )}
        {m.link && (
          <a href={m.link} target="_blank" rel="noreferrer noopener" className="flex h-10 items-center gap-2 rounded-[12px] bg-verde-600 px-4 text-[14px] font-bold text-white hover:bg-verde-700">
            <ExternalLink size={16} />
            Pagar
          </a>
        )}
      </div>
    </div>
  )
}

function Bolha({ m, c, minha }: { m: Mensagem; c: Conversa; minha: boolean }) {
  if (m.tipo === 'sistema')
    return (
      <div className="mx-auto max-w-[520px] rounded-[12px] bg-ink-100 px-3.5 py-2 text-center text-[13px] font-semibold leading-[1.45] text-ink-600">
        {m.texto}
      </div>
    )
  return (
    <div className={cn('flex max-w-[85%] flex-col gap-1 sm:max-w-[70%]', minha ? 'items-end self-end' : 'items-start self-start')}>
      <span className="px-1 text-[11px] font-bold text-ink-400">
        {minha ? 'Você' : nomeAutor(m, c)} · {dataHoraBR(m.created_at)}
      </span>
      {m.tipo === 'contrato' ? (
        <CartaoContrato m={m} />
      ) : m.bloqueada ? (
        <div className="flex items-start gap-2 rounded-[16px] bg-vermelho-bg px-3.5 py-2.5 text-[14px] font-semibold leading-[1.45] text-vermelho-fg">
          <ShieldAlert size={18} className="mt-px shrink-0" />
          {m.texto}
        </div>
      ) : (
        <div
          className={cn(
            'whitespace-pre-wrap break-words rounded-[16px] px-3.5 py-2.5 text-[15px] leading-[1.45]',
            minha ? 'rounded-br-[6px] bg-verde-600 text-white' : m.autor_papel === 'administrador' ? 'rounded-bl-[6px] bg-azul-bg text-ink-950' : 'rounded-bl-[6px] bg-white text-ink-950 shadow-sm',
          )}
        >
          {m.texto}
        </div>
      )}
    </div>
  )
}

/**
 * Janela de conversa. `topo` recebe as ações de cada papel (pedir contrato, entrar, enviar contrato...).
 * `somenteLeitura` mostra a conversa sem caixa de texto (ex.: equipe que ainda não entrou).
 */
export function JanelaChat({ conversa: c, topo, rodape, somenteLeitura }: { conversa: Conversa; topo?: ReactNode; rodape?: ReactNode; somenteLeitura?: boolean }) {
  const { profile } = useAuth()
  const toast = useToast()
  const msgs = useMensagens(c.id)
  const enviar = useEnviarMensagem(c.id)
  const [texto, setTexto] = useState('')
  const fim = useRef<HTMLDivElement>(null)
  const qtd = msgs.data?.length ?? 0

  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' })
  }, [qtd])

  const mandar = () => {
    const t = texto.trim()
    if (!t || enviar.isPending) return
    enviar.mutate(t, {
      onSuccess: (m) => {
        setTexto('')
        if (m.bloqueada) toast('O Guardião bloqueou a mensagem: não compartilhe telefone, e-mail, Pix ou links.', 'erro')
      },
      onError: (e) => toast(mensagemErro(e), 'erro'),
    })
  }

  const encerrada = c.status === 'encerrada'
  return (
    <div className="flex h-[calc(100dvh-150px)] min-h-[460px] flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white lg:h-[calc(100dvh-120px)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
        <Avatar nome={c.meu_papel === 'consultor' ? c.cliente : c.consultor} foto={c.meu_papel === 'consultor' ? null : c.consultor_foto} size={40} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[15px] font-extrabold">{tituloConversa(c)}</span>
          <span className="truncate text-[12px] font-semibold text-ink-400">
            {c.plano ? `${c.plano}${c.valor ? ` · ${brl(c.valor)}` : ''}` : c.meu_papel === 'cliente' ? 'Consultor(a) parceiro(a) Geralindica' : 'Cotação em andamento'}
            {c.administrador ? ` · Administrador: ${c.administrador}` : ''}
          </span>
        </div>
        <StatusConversaBadge status={c.status} />
        {topo}
      </div>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto bg-ink-50 px-3 py-4 sm:px-5">
        {msgs.isLoading && <Carregando />}
        {msgs.error && <ErroBox erro={msgs.error} onRetry={() => msgs.refetch()} />}
        {msgs.data?.map((m) => <Bolha key={m.id} m={m} c={c} minha={!!profile && m.autor_id === profile.id} />)}
        <div ref={fim} />
      </div>

      {rodape}
      {!somenteLeitura && !encerrada && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            mandar()
          }}
          className="flex items-end gap-2 border-t border-ink-100 bg-white p-3"
        >
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                mandar()
              }
            }}
            rows={1}
            maxLength={4000}
            placeholder="Escreva sua mensagem…"
            aria-label="Mensagem"
            className="max-h-32 min-h-[46px] flex-1 resize-none rounded-[14px] border border-ink-200 px-3.5 py-3 text-[15px] outline-none focus:border-verde-500 focus:ring-[3px] focus:ring-verde-500/20"
          />
          <button
            type="submit"
            disabled={!texto.trim() || enviar.isPending}
            aria-label="Enviar"
            className="flex h-[46px] w-[46px] shrink-0 cursor-pointer items-center justify-center rounded-[14px] bg-verde-600 text-white hover:bg-verde-700 disabled:cursor-not-allowed disabled:bg-ink-200"
          >
            {enviar.isPending ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />}
          </button>
        </form>
      )}
      {encerrada && <div className="border-t border-ink-100 bg-white px-4 py-3 text-center text-[13px] font-semibold text-ink-400">Conversa encerrada.</div>}
    </div>
  )
}

/** Faixa que lembra as regras do chat (cliente e consultor). */
export function AvisoGuardiao() {
  return (
    <div className="flex items-start gap-2.5 rounded-[14px] bg-verde-50 px-4 py-3 text-[13px] font-semibold leading-[1.5] text-verde-900">
      <ShieldCheck size={18} className="mt-px shrink-0" />
      <span>
        Conversa protegida pelo Guardião Geralindica. Telefone, e-mail, chave Pix e links são bloqueados: todo o atendimento e o contrato acontecem
        aqui dentro.
      </span>
    </div>
  )
}

export function SemConversas({ texto }: { texto: string }) {
  return (
    <Vazio titulo="Nenhuma conversa ainda" texto={texto}>
      <MessageCircle size={28} className="text-ink-300" />
    </Vazio>
  )
}
