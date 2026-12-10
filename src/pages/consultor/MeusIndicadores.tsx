import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Link2, Loader2, Undo2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { usePerfil } from '@/auth/AuthProvider'
import { brl } from '@/lib/utils'
import { dataBR } from '@/lib/negocio'
import { Button } from '@/components/ui/button'
import { AtivoBadge } from '@/components/ui/badges'
import { Card } from '@/components/painel/comum'
import { Carregando, ErroBox, Vazio, useToast } from '@/components/ui/feedback'
import { useMeuConsultor, useMeusIndicadores, useVendasDoIndicador } from './dados'

const NOVENTA_DIAS = 90 * 86400_000
const GRADE = 'grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_75px_75px_110px_100px_90px] gap-3'

export function MeusIndicadores() {
  const p = usePerfil()
  const toast = useToast()
  const me = useMeuConsultor()
  const ind = useMeusIndicadores()
  const [copiado, setCopiado] = useState(false)
  const [aberto, setAberto] = useState<string | null>(null)
  const convite = `${window.location.origin}/cadastro?papel=indicador&consultor=${p.id}`

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(convite)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2000)
    } catch {
      toast('Não foi possível copiar o link.', 'erro')
    }
  }

  const c = me.data
  const tot = (ind.data ?? []).reduce(
    (a, i) => ({ leads: a.leads + i.leads, aprovados: a.aprovados + i.aprovados, deve: a.deve + i.a_repassar, pago: a.pago + i.ja_pago }),
    { leads: 0, aprovados: 0, deve: 0, pago: 0 },
  )
  const vagas = c ? Math.max(0, c.max_indicadores - c.ocupacao) : 0
  const recentes = (i: { leads: number; consultor_desde: string | null }) => i.leads > 0 || (i.consultor_desde ? Date.now() - new Date(i.consultor_desde).getTime() < NOVENTA_DIAS : false)

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="m-0 text-[26px] font-extrabold tracking-[-0.035em] sm:text-[28px]">Meus indicadores</h1>
        {c && (
          <Card className="flex min-w-[min(100%,300px)] items-center gap-3.5 rounded-[14px] px-4 py-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="flex justify-between text-[13px] font-bold">
                <span>
                  {c.ocupacao}/{c.max_indicadores} indicadores
                </span>
                <span className={vagas ? 'text-verde-700' : 'text-ink-400'}>{vagas ? `${vagas} ${vagas === 1 ? 'vaga restante' : 'vagas restantes'}` : 'Carteira lotada'}</span>
              </div>
              <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${c.max_indicadores}, 1fr)` }}>
                {Array.from({ length: c.max_indicadores }, (_, i) => (
                  <span key={i} className="h-2.5 rounded-sm" style={{ background: i < c.ocupacao ? '#0F9D58' : '#EAEFF5' }} />
                ))}
              </div>
            </div>
          </Card>
        )}
      </div>

      <Card className="flex flex-wrap items-center gap-3 p-4">
        <Link2 size={20} className="text-verde-700" />
        <div className="min-w-[200px] flex-1">
          <div className="text-[14px] font-bold">Link de convite para novos indicadores</div>
          <div className="truncate font-mono text-[12px] text-ink-600">{convite.replace(/^https?:\/\//, '')}</div>
        </div>
        <Button variant="dark" size="sm" onClick={copiar} disabled={!vagas}>
          {copiado ? <Check size={17} /> : <Link2 size={17} />}
          {copiado ? 'Copiado' : 'Copiar link'}
        </Button>
      </Card>

      {ind.isLoading ? (
        <Carregando />
      ) : ind.error ? (
        <ErroBox erro={ind.error} onRetry={() => ind.refetch()} />
      ) : !ind.data!.length ? (
        <Vazio titulo="Nenhum indicador ainda" texto="Compartilhe seu link de convite. Registrar as vendas e repassar os Pix em dia esquenta a sua temperatura e atrai indicadores." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Clientes indicados', String(tot.leads)],
              ['Fechados', String(tot.aprovados)],
              ['Você deve (Pix)', brl(tot.deve)],
              ['Já pagou', brl(tot.pago)],
            ].map(([l, v]) => (
              <Card key={l} className="px-4 py-3">
                <div className="text-[12px] font-bold text-ink-600">{l}</div>
                <div className="text-[20px] font-extrabold">{v}</div>
              </Card>
            ))}
          </div>
          <Card className="overflow-x-auto">
            <div className="min-w-[820px]">
              <div className={`${GRADE} border-b border-ink-200 bg-ink-50 px-5 py-3 text-[12px] font-bold text-ink-600`}>
                <span>Indicador</span>
                <span>Canais</span>
                <span className="text-right">Indicados</span>
                <span className="text-right">Fechados</span>
                <span className="text-right" title="Parte do indicador nas vendas aprovadas que você ainda não marcou como paga. O Pix é por fora.">Deve (Pix)</span>
                <span className="text-right">Já pagou</span>
                <span>Status</span>
              </div>
              {ind.data!.map((i) => (
                <div key={i.id} className="border-b border-ink-100 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setAberto(aberto === i.id ? null : i.id)}
                    aria-expanded={aberto === i.id}
                    className={`${GRADE} w-full cursor-pointer items-center px-5 py-3.5 text-left hover:bg-ink-50`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ChevronRight size={16} className={`shrink-0 text-ink-400 transition-transform ${aberto === i.id ? 'rotate-90' : ''}`} />
                      <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-ink-100 text-[12px] font-extrabold">
                        {i.nome
                          .split(' ')
                          .map((w) => w[0])
                          .slice(0, 2)
                          .join('')}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-bold">{i.nome}</div>
                        <div className="truncate text-[12px] text-ink-600">
                          {i.na_carteira ? (i.perfil ?? i.tipo_pessoa) : 'Fora da sua carteira'}
                          {i.consultor_desde && ` · desde ${dataBR(i.consultor_desde)}`}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {i.canais.map((c) => (
                        <span key={c} className="rounded-md border border-ink-200 bg-ink-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                          {c}
                        </span>
                      ))}
                    </div>
                    <span className="text-right text-[14px] font-bold">{i.leads}</span>
                    <span className="text-right text-[14px] font-bold">{i.aprovados}</span>
                    <span className={`text-right text-[14px] font-extrabold ${i.a_repassar > 0 ? 'text-vermelho-fg' : ''}`}>{brl(i.a_repassar)}</span>
                    <span className="text-right text-[14px] text-ink-600">{brl(i.ja_pago)}</span>
                    <AtivoBadge ativo={recentes(i)} />
                  </button>
                  {aberto === i.id && <VendasDoIndicador indicador={i.id} />}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  )
}

/** Vendas aprovadas de um indicador: a parte dele em cada uma e o botão para marcar que o Pix foi feito. */
function VendasDoIndicador({ indicador }: { indicador: string }) {
  const q = useVendasDoIndicador(indicador)
  const qc = useQueryClient()
  const toast = useToast()
  const marcar = useMutation({
    mutationFn: async ({ id, pago }: { id: string; pago: boolean }) => {
      const { error } = await supabase.rpc('marcar_pix_indicador', { p_venda: id, p_pago: pago })
      if (error) throw error
      return pago
    },
    onSuccess: (pago) => {
      qc.invalidateQueries({ queryKey: ['con', 'indicadores'] })
      qc.invalidateQueries({ queryKey: ['con', 'indicador-vendas', indicador] })
      toast(pago ? 'Pix marcado como feito.' : 'Pix desmarcado.')
    },
    onError: (e) => toast(mensagemErro(e), 'erro'),
  })

  return (
    <div className="bg-ink-50 px-5 py-3">
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <div className="py-2 text-[13px] text-ink-600">Nenhuma venda aprovada deste indicador ainda.</div>
      ) : (
        <div className="flex flex-col gap-2">
          {q.data.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center gap-3 rounded-[12px] bg-white px-3.5 py-2.5 text-[13px]">
              <span className="min-w-[120px] flex-1 font-bold">
                {v.cliente} <span className="font-normal text-ink-600">· {dataBR(v.data_venda + 'T12:00')} · adesão {brl(v.valor_adesao)}</span>
              </span>
              <span className="font-extrabold">{brl(v.valor_indicador)}</span>
              {v.pix_indicador_em ? (
                <>
                  <span className="flex items-center gap-1 text-[12px] font-bold text-verde-700">
                    <Check size={14} /> Pix feito em {dataBR(v.pix_indicador_em)}
                  </span>
                  <button
                    type="button"
                    disabled={marcar.isPending}
                    onClick={() => marcar.mutate({ id: v.id, pago: false })}
                    className="flex cursor-pointer items-center gap-1 text-[12px] font-bold text-ink-400 hover:text-ink-950"
                  >
                    <Undo2 size={13} /> Desfazer
                  </button>
                </>
              ) : (
                <Button variant="primary" size="sm" className="h-9 px-3 text-[13px]" disabled={marcar.isPending} onClick={() => marcar.mutate({ id: v.id, pago: true })}>
                  {marcar.isPending ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                  Marquei o Pix
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
