import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { dataHoraBR } from '@/lib/negocio'
import { Card, TituloPagina } from '@/components/painel/comum'
import { Carregando, ErroBox, Vazio } from '@/components/ui/feedback'

type Alerta = { id: string; conversa_id: string; autor: string; autor_papel: string; consultor: string; motivos: string[]; texto_original: string; created_at: string }

/** Mensagens que o Guardião bloqueou (texto original só aqui). Base para o robô guardião completo. */
export function Guardiao() {
  const q = useQuery({
    queryKey: ['adm', 'guardiao'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_alertas_guardiao')
      if (error) throw error
      return (data ?? []) as Alerta[]
    },
  })
  const porConsultor = new Map<string, number>()
  for (const a of q.data ?? []) if (a.autor_papel === 'consultor') porConsultor.set(a.consultor, (porConsultor.get(a.consultor) ?? 0) + 1)
  const ranking = [...porConsultor.entries()].sort((a, b) => b[1] - a[1])

  return (
    <>
      <TituloPagina titulo="Guardião" sub="Tentativas de passar telefone, e-mail, Pix ou links no chat" />
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <Vazio titulo="Nenhum bloqueio até agora" texto="Quando cliente ou consultor tentar trocar contato pelo chat, a mensagem é bloqueada e aparece aqui." />
      ) : (
        <>
          {ranking.length > 0 && (
            <Card className="flex flex-wrap gap-2 p-4">
              <span className="w-full text-[12px] font-bold uppercase tracking-[.06em] text-ink-400">Consultores com bloqueios</span>
              {ranking.map(([nome, n]) => (
                <span key={nome} className="rounded-full bg-vermelho-bg px-3 py-1 text-[13px] font-bold text-vermelho-fg">
                  {nome} · {n}
                </span>
              ))}
            </Card>
          )}
          <div className="flex flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white">
            {q.data.map((a) => (
              <Link key={a.id} to={`/admin/conversas/${a.conversa_id}`} className="flex items-start gap-3 border-b border-ink-100 px-4 py-3.5 last:border-b-0 hover:bg-ink-50">
                <ShieldAlert size={20} className="mt-0.5 shrink-0 text-vermelho-fg" />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <b>{a.autor}</b>
                    <span className="text-ink-400">({a.autor_papel})</span>
                    <span className="text-ink-400">· consultor {a.consultor}</span>
                    <span className="ml-auto text-[12px] font-semibold text-ink-400">{dataHoraBR(a.created_at)}</span>
                  </div>
                  <span className="break-words text-[14px] text-ink-800">“{a.texto_original}”</span>
                  <span className="text-[12px] font-bold text-vermelho-fg">{a.motivos.join(' · ')}</span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  )
}
