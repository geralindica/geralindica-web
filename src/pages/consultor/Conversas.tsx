import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, FileSignature, KanbanSquare, Loader2, XCircle } from 'lucide-react'
import { mensagemErro } from '@/lib/supabase'
import { TituloPagina } from '@/components/painel/comum'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Carregando, ErroBox, Modal, Vazio, useToast } from '@/components/ui/feedback'
import { AvisoGuardiao, JanelaChat, ListaConversas, SemConversas } from '@/components/chat/Chat'
import { useAcaoConversa, useConversa, useConversas } from '@/data/chat'
import type { Conversa } from '@/lib/types'

export function ConversasConsultor() {
  const q = useConversas()
  return (
    <>
      <TituloPagina titulo="Conversas" sub="Atendimento dos seus clientes, dentro da Geralindica" />
      <AvisoGuardiao />
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : (
        <ListaConversas
          conversas={q.data ?? []}
          base="/consultor/conversas"
          vazio={<SemConversas texto="Quando um cliente escanear o QR Code de um indicador da sua carteira, a conversa aparece aqui." />}
        />
      )}
    </>
  )
}

function PedirContrato({ c }: { c: Conversa }) {
  const toast = useToast()
  const [aberto, setAberto] = useState(false)
  const [plano, setPlano] = useState('')
  const [valor, setValor] = useState('')
  const pedir = useAcaoConversa<{ p_plano: string; p_valor: number }>('solicitar_contrato', c.id)
  const enviar = () => {
    const v = Number(valor.replace(/\./g, '').replace(',', '.'))
    pedir.mutate(
      { p_plano: plano, p_valor: v },
      {
        onSuccess: () => {
          setAberto(false)
          toast('Pronto! A equipe Geralindica vai entrar na conversa com o contrato.')
        },
        onError: (e) => toast(mensagemErro(e), 'erro'),
      },
    )
  }
  return (
    <>
      <Button variant="primary" size="sm" onClick={() => setAberto(true)}>
        <FileSignature size={16} /> Fechar e pedir contrato
      </Button>
      <Modal aberto={aberto} onFechar={() => setAberto(false)} titulo="Fechar e pedir o contrato">
        <p className="m-0 text-[14px] leading-[1.5] text-ink-600">
          Informe o plano que o cliente aceitou. Um administrador da Geralindica entra na conversa, gera o contrato e envia para o cliente pagar.
        </p>
        <Field label="Plano fechado" value={plano} onChange={(e) => setPlano(e.target.value)} placeholder="Ex.: Amil 400 Enfermaria · 3 vidas" />
        <Field label="Valor da adesão (R$)" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d.,]/g, ''))} inputMode="decimal" placeholder="650,00" />
        <Button variant="primary" size="form" onClick={enviar} disabled={pedir.isPending}>
          {pedir.isPending && <Loader2 size={16} className="animate-spin" />}
          Chamar o administrador
        </Button>
      </Modal>
    </>
  )
}

export function ConversaConsultor() {
  const { id } = useParams()
  const toast = useToast()
  const c = useConversa(id)
  const encerrar = useAcaoConversa('encerrar_conversa', id ?? '')
  if (c.isLoading) return <Carregando />
  if (!c.data)
    return (
      <Vazio titulo="Conversa não encontrada">
        <Link to="/consultor/conversas" className="font-bold text-verde-700">
          Ver conversas
        </Link>
      </Vazio>
    )
  const conv = c.data
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/consultor/conversas" className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink-600 hover:text-ink-950">
          <ArrowLeft size={16} /> Conversas
        </Link>
        {conv.lead_id && (
          <Link to={`/consultor/leads/${conv.lead_id}`} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-verde-700">
            <KanbanSquare size={16} /> Ver lead
          </Link>
        )}
        {conv.status !== 'encerrada' && (
          <button
            type="button"
            onClick={() => encerrar.mutate({}, { onError: (e) => toast(mensagemErro(e), 'erro') })}
            className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-bold text-ink-400 hover:text-vermelho-fg"
          >
            <XCircle size={16} /> Encerrar conversa
          </button>
        )}
      </div>
      <JanelaChat conversa={conv} topo={conv.status === 'aberta' ? <PedirContrato c={conv} /> : undefined} />
    </>
  )
}
