import { useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, FileUp, Loader2, LogIn, Phone, User, XCircle } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { supabase, mensagemErro } from '@/lib/supabase'
import { formatarTelefone } from '@/lib/negocio'
import { Card, Segmentado, TituloPagina } from '@/components/painel/comum'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Carregando, ErroBox, Modal, Vazio, useToast } from '@/components/ui/feedback'
import { JanelaChat, ListaConversas, SemConversas } from '@/components/chat/Chat'
import { useAcaoConversa, useConversa, useConversas } from '@/data/chat'
import type { Conversa, StatusConversa } from '@/lib/types'

/** Fila de contratos: conversas em que o consultor fechou e pediu o contrato. Usada pelo administrador e pelo admin. */
export function FilaContratos({ base }: { base: string }) {
  const q = useConversas()
  const fila = (q.data ?? []).filter((c) => c.status === 'aguardando_contrato').sort((a, b) => (a.contrato_pedido_em ?? '').localeCompare(b.contrato_pedido_em ?? ''))
  return (
    <>
      <TituloPagina titulo="Contratos para emitir" sub="O consultor fechou a proposta e chamou a equipe" />
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : (
        <ListaConversas conversas={fila} base={base} vazio={<SemConversas texto="Nenhum contrato pendente. Quando um consultor fechar uma proposta, ela aparece aqui." />} />
      )}
    </>
  )
}

const FILTROS: { v: 'todas' | StatusConversa; label: string }[] = [
  { v: 'todas', label: 'Todas' },
  { v: 'aberta', label: 'Em conversa' },
  { v: 'aguardando_contrato', label: 'Aguardando' },
  { v: 'contrato_enviado', label: 'Contrato enviado' },
  { v: 'encerrada', label: 'Encerradas' },
]

export function TodasConversas({ base }: { base: string }) {
  const q = useConversas()
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]['v']>('todas')
  const [busca, setBusca] = useState('')
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (q.data ?? []).filter((c) => (filtro === 'todas' || c.status === filtro) && (!t || c.cliente.toLowerCase().includes(t) || c.consultor.toLowerCase().includes(t)))
  }, [q.data, filtro, busca])
  return (
    <>
      <TituloPagina titulo="Conversas" sub="Todas as conversas entre clientes e consultores" />
      <div className="flex flex-wrap items-center gap-3">
        <Segmentado opcoes={FILTROS} valor={filtro} onChange={setFiltro} />
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar cliente ou consultor"
          className="h-10 min-w-[220px] flex-1 rounded-[12px] border border-ink-200 bg-white px-3 text-[14px] outline-none focus:border-verde-500"
        />
      </div>
      {q.isLoading ? <Carregando /> : q.error ? <ErroBox erro={q.error} /> : <ListaConversas conversas={lista} base={base} vazio={<SemConversas texto="Nenhuma conversa neste filtro." />} />}
    </>
  )
}

function DadosCliente({ c }: { c: Conversa }) {
  const q = useQuery({
    queryKey: ['cliente-conversa', c.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('cliente_da_conversa', { p_conversa: c.id })
      if (error) throw error
      return (data as { nome: string; telefone: string | null; email: string | null }[])[0]
    },
  })
  return (
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-[14px]">
      <span className="text-[12px] font-bold uppercase tracking-[.06em] text-ink-400">Dados do cliente (só a equipe vê)</span>
      {q.data && (
        <>
          <span className="flex items-center gap-1.5 font-bold">
            <User size={16} className="text-ink-400" /> {q.data.nome}
          </span>
          {q.data.telefone && (
            <span className="flex items-center gap-1.5 font-bold">
              <Phone size={16} className="text-ink-400" /> {formatarTelefone(q.data.telefone.replace(/^55(?=\d{10,11}$)/, ''))}
            </span>
          )}
        </>
      )}
      {c.plano && (
        <span className="font-semibold text-ink-600">
          Plano: <b className="text-ink-950">{c.plano}</b>
        </span>
      )}
    </Card>
  )
}

function EnviarContrato({ c }: { c: Conversa }) {
  const toast = useToast()
  const [aberto, setAberto] = useState(false)
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [link, setLink] = useState('')
  const [texto, setTexto] = useState('')
  const [subindo, setSubindo] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const enviar = useAcaoConversa<{ p_arquivo: string | null; p_link: string | null; p_texto: string | null }>('enviar_contrato_cliente', c.id)

  const confirmar = async () => {
    try {
      let caminho: string | null = null
      if (arquivo) {
        if (arquivo.type !== 'application/pdf') throw new Error('Envie o contrato em PDF.')
        if (arquivo.size > 10 * 1024 * 1024) throw new Error('O PDF passa de 10 MB.')
        setSubindo(true)
        caminho = `${c.id}/contrato-${Date.now()}.pdf`
        const up = await supabase.storage.from('contratos-clientes').upload(caminho, arquivo, { contentType: 'application/pdf' })
        if (up.error) throw up.error
      }
      await enviar.mutateAsync({ p_arquivo: caminho, p_link: link.trim() || null, p_texto: texto.trim() || null })
      setAberto(false)
      setArquivo(null)
      setLink('')
      setTexto('')
      toast('Contrato enviado ao cliente.')
    } catch (e) {
      toast(mensagemErro(e), 'erro')
    } finally {
      setSubindo(false)
    }
  }

  return (
    <>
      <Button variant="primary" size="sm" onClick={() => setAberto(true)}>
        <FileUp size={16} /> {c.status === 'contrato_enviado' ? 'Reenviar contrato' : 'Enviar contrato'}
      </Button>
      <Modal aberto={aberto} onFechar={() => setAberto(false)} titulo="Enviar contrato ao cliente">
        <p className="m-0 text-[14px] leading-[1.5] text-ink-600">
          Anexe o contrato gerado e/ou o link de pagamento da operadora. O cliente recebe aqui na conversa, com botão para baixar e pagar.
        </p>
        <input ref={input} type="file" accept="application/pdf" className="sr-only" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-dashed border-ink-300 text-[14px] font-bold text-ink-600 hover:border-verde-500"
        >
          <FileUp size={18} /> {arquivo ? arquivo.name : 'Escolher PDF do contrato'}
        </button>
        <Field label="Link de pagamento (opcional)" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" inputMode="url" />
        <label className="flex flex-col gap-1.5 text-[13px] font-bold">
          Mensagem para o cliente (opcional)
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={3}
            placeholder="Seu contrato está pronto. Confira os dados e faça o pagamento até…"
            className="rounded-[12px] border border-ink-200 px-3.5 py-3 text-[15px] font-medium outline-none focus:border-verde-500"
          />
        </label>
        <Button variant="primary" size="form" onClick={confirmar} disabled={subindo || enviar.isPending || (!arquivo && !link.trim())}>
          {(subindo || enviar.isPending) && <Loader2 size={16} className="animate-spin" />}
          Enviar ao cliente
        </Button>
      </Modal>
    </>
  )
}

/** Conversa vista pela equipe: entrar, ver dados do cliente e enviar o contrato. */
export function ConversaEquipe({ base }: { base: string }) {
  const { id } = useParams()
  const toast = useToast()
  const c = useConversa(id)
  const assumir = useAcaoConversa('assumir_conversa', id ?? '')
  const encerrar = useAcaoConversa('encerrar_conversa', id ?? '')
  if (c.isLoading) return <Carregando />
  if (!c.data)
    return (
      <Vazio titulo="Conversa não encontrada">
        <Link to={base} className="font-bold text-verde-700">
          Voltar
        </Link>
      </Vazio>
    )
  const conv = c.data
  const souEu = !!conv.sou_administrador
  const contrato = conv.status === 'aguardando_contrato' || conv.status === 'contrato_enviado'
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Link to={base} className="inline-flex items-center gap-1.5 text-[14px] font-bold text-ink-600 hover:text-ink-950">
          <ArrowLeft size={16} /> Voltar
        </Link>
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
      <DadosCliente c={conv} />
      <JanelaChat
        conversa={conv}
        topo={
          conv.status === 'encerrada' ? undefined : !souEu && contrato ? (
            <Button variant="dark" size="sm" disabled={assumir.isPending} onClick={() => assumir.mutate({}, { onError: (e) => toast(mensagemErro(e), 'erro') })}>
              <LogIn size={16} /> Entrar na conversa
            </Button>
          ) : contrato ? (
            <EnviarContrato c={conv} />
          ) : undefined
        }
      />
    </>
  )
}
