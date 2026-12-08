import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Field } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { Segmentado } from '@/components/painel/comum'

type Aba = 'entrar' | 'criar'

/**
 * Acesso da equipe Geralindica (administradores que emitem o contrato do plano), em /equipe.
 * Aba "Entrar": só contas de administrador (ou admin) passam; qualquer outra conta é desconectada.
 * Aba "Primeiro acesso": cadastro de quem foi convidado em Admin → Equipe. Sem convite para o e-mail, o banco recusa.
 */
export function CadastroEquipe() {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  const [aba, setAba] = useState<Aba>('entrar')
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(false)
  // Só desconecta quem entrou por ESTA página: um cliente do chat (login anônimo) que abrir /equipe não perde a conversa.
  const entrouAqui = useRef(false)

  // Já logado: administrador vai para o painel dele; admin (sócio) para o dele; o resto não é da equipe.
  useEffect(() => {
    if (!session || !profile) return
    if (profile.papel === 'administrador') nav('/administrador', { replace: true })
    else if (profile.papel === 'admin') nav('/admin', { replace: true })
    else if (entrouAqui.current) {
      entrouAqui.current = false
      setErro('Esta entrada é só da equipe Geralindica. Indicadores e consultores entram pela página Entrar.')
      signOut()
    }
  }, [session, profile, nav, signOut])

  const trocarAba = (a: Aba) => {
    setErro('')
    setAviso('')
    setAba(a)
  }

  const entrar = async () => {
    setCarregando(true)
    entrouAqui.current = true
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
    setCarregando(false)
    if (error) {
      entrouAqui.current = false
      setErro(mensagemErro(error))
    }
  }

  const criar = async () => {
    if (nome.trim().length < 2) return setErro('Digite seu nome.')
    if (senha.length < 8) return setErro('A senha precisa ter pelo menos 8 caracteres.')
    setCarregando(true)
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password: senha,
      options: { emailRedirectTo: `${window.location.origin}/equipe`, data: { papel: 'equipe', nome: nome.trim() } },
    })
    setCarregando(false)
    if (error) {
      const msg = mensagemErro(error)
      return setErro(/Database error/i.test(msg) ? 'Este e-mail não tem convite da equipe Geralindica. Confira o e-mail ou peça o convite ao admin.' : msg)
    }
    // Com confirmação de e-mail ligada não vem sessão: a pessoa confirma e entra pela aba Entrar.
    if (!data.session) {
      setAviso('Conta criada. Confirme o e-mail que enviamos e depois entre aqui.')
      setAba('entrar')
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 justify-center px-4 pb-24 pt-12 sm:px-7">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setErro('')
          setAviso('')
          if (aba === 'entrar') entrar()
          else criar()
        }}
        className="flex w-full max-w-[440px] flex-col gap-5 self-start rounded-[28px] border border-ink-200 bg-white p-6 sm:p-9"
      >
        <div>
          <h1 className="m-0 text-[28px] font-extrabold tracking-[-0.035em]">Equipe Geralindica</h1>
          <p className="m-0 mt-1 text-[14px] leading-[1.5] text-ink-600">Acesso dos administradores que emitem o contrato do plano para o cliente.</p>
        </div>
        <Segmentado
          opcoes={[
            { v: 'entrar', label: 'Entrar' },
            { v: 'criar', label: 'Primeiro acesso' },
          ]}
          valor={aba}
          onChange={trocarAba}
        />
        {aba === 'criar' && (
          <>
            <p className="m-0 text-[13px] leading-[1.5] text-ink-600">Só para quem recebeu convite. Use o mesmo e-mail do convite.</p>
            <Field label="Nome" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required />
          </>
        )}
        <Field
          label={aba === 'criar' ? 'E-mail do convite' : 'E-mail'}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
        />
        <Field
          label="Senha"
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          autoComplete={aba === 'entrar' ? 'current-password' : 'new-password'}
          required
        />
        {aviso && <div className="rounded-[12px] bg-verde-50 px-3.5 py-2.5 text-[14px] font-semibold text-verde-900">{aviso}</div>}
        {erro && (
          <div role="alert" className="rounded-[12px] bg-vermelho-bg px-3.5 py-2.5 text-[14px] font-semibold text-vermelho-fg">
            {erro}
          </div>
        )}
        <Button type="submit" variant="primary" size="form" disabled={carregando}>
          {carregando && <Loader2 size={18} className="animate-spin" />}
          {aba === 'entrar' ? 'Entrar' : 'Criar conta de administrador'}
        </Button>
      </form>
    </main>
  )
}
