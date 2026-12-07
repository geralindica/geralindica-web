import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Loader2, UserPlus } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { dataBR } from '@/lib/negocio'
import { Card, TituloPagina } from '@/components/painel/comum'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Carregando, ErroBox, useToast } from '@/components/ui/feedback'

type Membro = { id: string | null; email: string; nome: string; situacao: string; desde: string; conversas: number }

/** Administradores (quem emite os contratos). Entram só por convite: o admin cadastra o e-mail e manda o link. */
export function Equipe() {
  const qc = useQueryClient()
  const toast = useToast()
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const link = `${window.location.origin}/equipe`

  const q = useQuery({
    queryKey: ['adm', 'equipe'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_equipe')
      if (error) throw error
      return (data ?? []) as Membro[]
    },
  })
  const recarregar = () => qc.invalidateQueries({ queryKey: ['adm', 'equipe'] })
  const convidar = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('admin_convidar_administrador', { p_email: email, p_nome: nome })
      if (error) throw error
    },
    onSuccess: () => {
      toast('Convite criado. Mande o link de cadastro para a pessoa.')
      setNome('')
      setEmail('')
      recarregar()
    },
    onError: (e) => toast(mensagemErro(e), 'erro'),
  })
  const cancelar = useMutation({
    mutationFn: async (m: Membro) => {
      const { error } = m.id
        ? await supabase.rpc('admin_desativar_administrador', { p_usuario: m.id })
        : await supabase.rpc('admin_cancelar_convite', { p_email: m.email })
      if (error) throw error
    },
    onSuccess: recarregar,
    onError: (e) => toast(mensagemErro(e), 'erro'),
  })

  return (
    <>
      <TituloPagina titulo="Equipe" sub="Administradores que geram e enviam os contratos" />
      <Card className="flex flex-col gap-4 p-5">
        <div className="text-[16px] font-extrabold">Convidar administrador</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome da pessoa" />
          <Field label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="pessoa@email.com" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="dark" onClick={() => convidar.mutate()} disabled={convidar.isPending}>
            {convidar.isPending ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
            Criar convite
          </Button>
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copiado.'))}
            className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-bold text-verde-700"
          >
            <Copy size={15} /> Copiar link de cadastro ({link})
          </button>
        </div>
        <p className="m-0 text-[13px] text-ink-600">
          A pessoa cria a conta nesse link com o mesmo e-mail do convite e depois entra normalmente pela tela Entrar.
        </p>
      </Card>
      {q.isLoading ? (
        <Carregando />
      ) : q.error ? (
        <ErroBox erro={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="flex flex-col overflow-hidden rounded-[18px] border border-ink-200 bg-white">
          {(q.data ?? []).length === 0 && <div className="px-4 py-6 text-center text-[14px] text-ink-600">Nenhum administrador ainda.</div>}
          {(q.data ?? []).map((m) => (
            <div key={m.email} className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3 last:border-b-0">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-bold">{m.nome}</span>
                <span className="text-[13px] text-ink-600">{m.email}</span>
              </div>
              <span className={m.situacao === 'ativo' ? 'text-[13px] font-bold text-verde-700' : 'text-[13px] font-bold text-ambar-fg'}>
                {m.situacao} · {dataBR(m.desde)}
              </span>
              {m.id && <span className="text-[13px] text-ink-600">{Number(m.conversas)} conversa(s)</span>}
              <button
                type="button"
                onClick={() => cancelar.mutate(m)}
                className="cursor-pointer text-[13px] font-bold text-ink-400 hover:text-vermelho-fg"
              >
                {m.id ? 'Desativar' : 'Cancelar convite'}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
