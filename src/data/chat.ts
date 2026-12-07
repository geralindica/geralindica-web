// Chat interno cliente–consultor–administrador. Tudo passa por funções do banco (minhas_conversas, enviar_mensagem...),
// as mesmas que o app de celular vai usar. As mensagens chegam em tempo real pelo Supabase Realtime.
import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { Conversa, Mensagem, StatusConversa } from '@/lib/types'

export const STATUS_CONVERSA: Record<StatusConversa, { label: string; bg: string; fg: string }> = {
  aberta: { label: 'Em conversa', bg: 'bg-verde-50', fg: 'text-verde-900' },
  aguardando_contrato: { label: 'Aguardando contrato', bg: 'bg-ambar-bg', fg: 'text-ambar-fg' },
  contrato_enviado: { label: 'Contrato enviado', bg: 'bg-azul-bg', fg: 'text-azul-fg' },
  encerrada: { label: 'Encerrada', bg: 'bg-ink-100', fg: 'text-ink-600' },
}

export function useConversas() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['conversas'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('minhas_conversas')
      if (error) throw error
      return ((data ?? []) as Conversa[]).map((c) => ({ ...c, valor: c.valor == null ? null : Number(c.valor) }))
    },
    refetchInterval: 30_000,
  })
  // Qualquer mudança nas conversas que eu enxergo (RLS) atualiza a lista.
  useEffect(() => {
    const canal = supabase
      .channel(`conversas-lista-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversas' }, () => qc.invalidateQueries({ queryKey: ['conversas'] }))
      .subscribe()
    return () => {
      supabase.removeChannel(canal)
    }
  }, [qc])
  return q
}

export function useConversa(id: string | undefined) {
  const lista = useConversas()
  return { ...lista, data: lista.data?.find((c) => c.id === id) }
}

export function useMensagens(conversaId: string | undefined) {
  const qc = useQueryClient()
  const chave = ['mensagens', conversaId]
  const q = useQuery({
    queryKey: chave,
    enabled: !!conversaId,
    queryFn: async () => {
      const { data, error } = await supabase.from('mensagens').select('*').eq('conversa_id', conversaId!).order('created_at').limit(1000)
      if (error) throw error
      return (data ?? []) as Mensagem[]
    },
    // Reserva caso o Realtime caia (rede do celular, aba em segundo plano).
    refetchInterval: 15_000,
  })
  useEffect(() => {
    if (!conversaId) return
    const canal = supabase
      .channel(`conversa-${conversaId}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensagens', filter: `conversa_id=eq.${conversaId}` }, (payload) => {
        const nova = payload.new as Mensagem
        qc.setQueryData<Mensagem[]>(['mensagens', conversaId], (old) => (old?.some((m) => m.id === nova.id) ? old : [...(old ?? []), nova]))
        qc.invalidateQueries({ queryKey: ['conversas'] })
      })
      .subscribe()
    return () => {
      supabase.removeChannel(canal)
    }
  }, [conversaId, qc])
  return q
}

export function useEnviarMensagem(conversaId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (texto: string) => {
      const { data, error } = await supabase.rpc('enviar_mensagem', { p_conversa: conversaId, p_texto: texto })
      if (error) throw error
      return data as Mensagem
    },
    onSuccess: (nova) => {
      qc.setQueryData<Mensagem[]>(['mensagens', conversaId], (old) => (old?.some((m) => m.id === nova.id) ? old : [...(old ?? []), nova]))
      // O Guardião pode ter inserido mensagem de sistema junto (ex.: administrador entrou).
      qc.invalidateQueries({ queryKey: ['mensagens', conversaId] })
      qc.invalidateQueries({ queryKey: ['conversas'] })
    },
  })
}

/** Ação de conversa por RPC (pedir contrato, assumir, enviar contrato, encerrar). */
export function useAcaoConversa<T extends Record<string, unknown>>(rpc: string, conversaId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: T) => {
      const { error } = await supabase.rpc(rpc, { p_conversa: conversaId, ...args })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mensagens', conversaId] })
      qc.invalidateQueries({ queryKey: ['conversas'] })
    },
  })
}

/** Link temporário para baixar o PDF do contrato (bucket privado). */
export async function linkContrato(caminho: string) {
  const { data, error } = await supabase.storage.from('contratos-clientes').createSignedUrl(caminho, 60 * 10)
  if (error) throw error
  return data.signedUrl
}
