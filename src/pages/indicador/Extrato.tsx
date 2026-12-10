import { useState } from 'react'
import { useConfig } from '@/data/queries'
import type { StatusVenda, VendaIndicador } from '@/lib/types'
import { Chip } from '@/components/ui/form'
import { AvisoPagamento, Card, DetalheVenda, LinhaVenda, SeloLGPD, TituloPagina } from '@/components/painel/comum'
import { Carregando, ErroBox, Modal, Vazio } from '@/components/ui/feedback'
import { usePorConsultor, useVendas } from './dados'
import { brl } from '@/lib/utils'
import { dataBR } from '@/lib/negocio'

const FILTROS: { k: string; label: string; st: StatusVenda | null }[] = [
  { k: 'todos', label: 'Todas', st: null },
  { k: 'aprovado', label: 'Verdinho', st: 'aprovado' },
  { k: 'aguardando', label: 'Aguardando entrevista', st: 'aguardando_entrevista' },
  { k: 'reprovado', label: 'Reprovadas', st: 'reprovado' },
]

export function Extrato() {
  const vendas = useVendas()
  const config = useConfig()
  const [filtro, setFiltro] = useState('todos')
  const [aberta, setAberta] = useState<VendaIndicador | null>(null)
  const f = FILTROS.find((x) => x.k === filtro)!
  const itens = (vendas.data ?? []).filter((v) => !f.st || v.status === f.st)

  return (
    <>
      <div>
        <TituloPagina titulo="Minhas vendas" />
        <div className="text-[14px] text-ink-600">Vendas que o seu consultor registrou com os seus códigos. Toque para ver o detalhe.</div>
      </div>
      <PlanilhaPorConsultor />
      <AvisoPagamento />
      <div className="-mx-[18px] flex gap-1.5 overflow-x-auto px-[18px] pb-0.5 sm:mx-0 sm:px-0">
        {FILTROS.map((x) => (
          <Chip key={x.k} active={filtro === x.k} onClick={() => setFiltro(x.k)} className="inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-[13px]">
            {x.label}
          </Chip>
        ))}
      </div>
      {vendas.isLoading ? (
        <Carregando />
      ) : vendas.error ? (
        <ErroBox erro={vendas.error} onRetry={() => vendas.refetch()} />
      ) : itens.length ? (
        <Card className="overflow-hidden">
          {itens.map((v) => (
            <LinhaVenda key={v.venda_id} v={v} onClick={() => setAberta(v)} />
          ))}
        </Card>
      ) : (
        <Vazio titulo="Nada por aqui" texto={filtro === 'todos' ? 'As vendas aparecem aqui quando o consultor registrar um cliente que veio pelo seu QR Code.' : 'Nenhuma venda com esse status.'} />
      )}
      <SeloLGPD />
      <Modal aberto={!!aberta} onFechar={() => setAberta(null)} titulo="Detalhe da venda">
        {aberta && <DetalheVenda v={aberta} config={config.data} />}
      </Modal>
    </>
  )
}

/** Um consultor por linha: clientes indicados, fechados (Verdinho), a receber e já recebido. */
function PlanilhaPorConsultor() {
  const q = usePorConsultor()
  if (q.isLoading || q.error || !q.data?.length) return null
  const tot = q.data.reduce((a, r) => ({ ind: a.ind + r.indicados, fec: a.fec + r.fechados, rec: a.rec + r.a_receber, pago: a.pago + r.recebido }), { ind: 0, fec: 0, rec: 0, pago: 0 })
  const grade = 'grid grid-cols-[minmax(0,1.6fr)_80px_80px_110px_110px] gap-3'
  return (
    <Card className="overflow-x-auto">
      <div className="min-w-[560px]">
        <div className="border-b border-ink-200 px-5 pb-2 pt-4 text-[15px] font-extrabold">Clientes por consultor</div>
        <div className={`${grade} border-b border-ink-200 bg-ink-50 px-5 py-2.5 text-[12px] font-bold text-ink-600`}>
          <span>Consultor</span>
          <span className="text-right">Indicados</span>
          <span className="text-right">Fechados</span>
          <span className="text-right">A receber</span>
          <span className="text-right">Recebido</span>
        </div>
        {q.data.map((r) => (
          <div key={r.consultor_id} className={`${grade} items-center border-b border-ink-100 px-5 py-3 text-[14px]`}>
            <div className="min-w-0">
              <div className="truncate font-bold">{r.consultor}</div>
              <div className="truncate text-[12px] text-ink-600">
                {r.meu_consultor ? 'Seu consultor' : 'Outro consultor'}
                {r.ultima_indicacao && ` · última indicação em ${dataBR(r.ultima_indicacao)}`}
              </div>
            </div>
            <span className="text-right font-bold">{r.indicados}</span>
            <span className="text-right font-bold">{r.fechados}</span>
            <span className="text-right font-extrabold text-verde-700">{brl(r.a_receber)}</span>
            <span className="text-right text-ink-600">{brl(r.recebido)}</span>
          </div>
        ))}
        {q.data.length > 1 && (
          <div className={`${grade} items-center bg-ink-50 px-5 py-3 text-[14px] font-extrabold`}>
            <span>Total</span>
            <span className="text-right">{tot.ind}</span>
            <span className="text-right">{tot.fec}</span>
            <span className="text-right text-verde-700">{brl(tot.rec)}</span>
            <span className="text-right">{brl(tot.pago)}</span>
          </div>
        )}
      </div>
    </Card>
  )
}
