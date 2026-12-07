import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, MessageCircle } from 'lucide-react'
import { PainelLayout, type NavItem } from '@/components/painel/PainelLayout'
import { TituloPagina } from '@/components/painel/comum'
import { Carregando, ErroBox, Vazio } from '@/components/ui/feedback'
import { AvisoGuardiao, JanelaChat, ListaConversas, SemConversas } from '@/components/chat/Chat'
import { useConversa, useConversas } from '@/data/chat'

const nav: NavItem[] = [{ to: '/chat', label: 'Minhas conversas', short: 'Conversas', icon: MessageCircle, end: true }]

/** Área do cliente (quem chegou pelo QR Code). Sem botão de sair: o login é anônimo, preso a este aparelho. */
export function ClienteLayout() {
  return <PainelLayout nav={nav} subtitulo="Cliente" papelLabel="Cliente Geralindica" largura={900} ocultarSair />
}

export function ClienteConversas() {
  const q = useConversas()
  return (
    <>
      <TituloPagina titulo="Minhas conversas" sub="Sua cotação de plano de saúde" />
      <AvisoGuardiao />
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : (
        <ListaConversas conversas={q.data ?? []} base="/chat" vazio={<SemConversas texto="Escaneie o QR Code de um parceiro Geralindica para falar com um consultor." />} />
      )}
    </>
  )
}

export function ClienteChat() {
  const { id } = useParams()
  const c = useConversa(id)
  if (c.isLoading) return <Carregando />
  if (!c.data)
    return (
      <Vazio titulo="Conversa não encontrada">
        <Link to="/chat" className="font-bold text-verde-700">
          Ver minhas conversas
        </Link>
      </Vazio>
    )
  return (
    <>
      <Link to="/chat" className="inline-flex items-center gap-1.5 self-start text-[14px] font-bold text-ink-600 hover:text-ink-950">
        <ArrowLeft size={16} /> Conversas
      </Link>
      <JanelaChat conversa={c.data} />
    </>
  )
}
