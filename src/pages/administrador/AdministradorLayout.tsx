import { FileSignature, MessagesSquare } from 'lucide-react'
import { PainelLayout, type NavItem } from '@/components/painel/PainelLayout'
import { useConversas } from '@/data/chat'

/** Painel do administrador: a pessoa da equipe Geralindica que gera o contrato do plano e envia ao cliente. */
export function AdministradorLayout() {
  const q = useConversas()
  const fila = (q.data ?? []).filter((c) => c.status === 'aguardando_contrato').length
  const nav: NavItem[] = [
    { to: '/administrador', label: 'Contratos para emitir', short: 'Contratos', icon: FileSignature, end: true, badge: fila || undefined },
    { to: '/administrador/conversas', label: 'Todas as conversas', short: 'Conversas', icon: MessagesSquare },
  ]
  return <PainelLayout nav={nav} subtitulo="Administrador" papelLabel="Equipe Geralindica" escuro />
}
