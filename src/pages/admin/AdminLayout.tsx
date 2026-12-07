import { FileSignature, LayoutGrid, MessagesSquare, Percent, ReceiptText, ShieldAlert, UserCog, UsersRound } from 'lucide-react'
import { PainelLayout, type NavItem } from '@/components/painel/PainelLayout'
import { useConversas } from '@/data/chat'

export function AdminLayout() {
  const q = useConversas()
  const fila = (q.data ?? []).filter((c) => c.status === 'aguardando_contrato').length
  const nav: NavItem[] = [
    { to: '/admin', label: 'Vendas e temperatura', short: 'Vendas', icon: ReceiptText, end: true },
    { to: '/admin/contratos', label: 'Contratos para emitir', short: 'Contratos', icon: FileSignature, badge: fila || undefined },
    { to: '/admin/conversas', label: 'Conversas', icon: MessagesSquare },
    { to: '/admin/guardiao', label: 'Guardião', icon: ShieldAlert },
    { to: '/admin/split', label: 'Split e configurações', short: 'Split', icon: Percent },
    { to: '/admin/usuarios', label: 'Usuários', icon: UserCog },
    { to: '/admin/equipe', label: 'Equipe', icon: UsersRound },
    { to: '/admin/catalogo', label: 'Catálogo', icon: LayoutGrid },
  ]
  return <PainelLayout nav={nav} subtitulo="Plataforma · Admin" papelLabel="Operações" escuro />
}
