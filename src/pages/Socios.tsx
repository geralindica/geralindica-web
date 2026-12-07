import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, LockKeyhole } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Logo } from '@/components/Logo'
import { Field } from '@/components/ui/form'
import { Button } from '@/components/ui/button'

/**
 * Área exclusiva dos sócios (Eduardo e Luis). Só os e-mails liberados em private.socios conseguem criar conta aqui,
 * e só contas de admin conseguem entrar. Dá acesso ao painel /admin.
 */
export function Socios() {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  const [modo, setModo] = useState<'entrar' | 'primeiro'>('entrar')
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(false)

  useEffect(() => {
    if (!session || !profile) return
    if (profile.papel === 'admin') nav('/admin', { replace: true })
    else {
      setErro('Esta área é só dos sócios da Geralindica.')
      signOut()
    }
  }, [session, profile, nav, signOut])

  const enviar = async () => {
    setErro('')
    setAviso('')
    setCarregando(true)
    if (modo === 'entrar') {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
      setCarregando(false)
      if (error) setErro(mensagemErro(error))
      return
    }
    if (nome.trim().length < 2) return (setCarregando(false), setErro('Digite seu nome.'))
    if (senha.length < 10) return (setCarregando(false), setErro('Use uma senha com pelo menos 10 caracteres.'))
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password: senha,
      options: { emailRedirectTo: `${window.location.origin}/socios`, data: { papel: 'socio', nome: nome.trim() } },
    })
    setCarregando(false)
    if (error) {
      const msg = mensagemErro(error)
      return setErro(/Database error/i.test(msg) ? 'Este e-mail não está liberado para a área dos sócios.' : msg)
    }
    if (!data.session) {
      setAviso('Conta criada. Confirme o e-mail que enviamos e depois entre aqui.')
      setModo('entrar')
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-ink-950 px-5 py-10">
      <Logo branca className="h-9" />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          enviar()
        }}
        className="flex w-full max-w-[420px] flex-col gap-4 rounded-[24px] bg-white p-6 sm:p-8"
      >
        <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[.08em] text-ink-400">
          <LockKeyhole size={15} /> Área dos sócios
        </div>
        <h1 className="m-0 text-[26px] font-extrabold tracking-[-0.03em]">{modo === 'entrar' ? 'Entrar' : 'Primeiro acesso'}</h1>
        {modo === 'primeiro' && <Field label="Seu nome" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required />}
        <Field label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <Field
          label="Senha"
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          autoComplete={modo === 'entrar' ? 'current-password' : 'new-password'}
          required
        />
        {aviso && <div className="rounded-[12px] bg-verde-50 px-3.5 py-2.5 text-[14px] font-semibold text-verde-900">{aviso}</div>}
        {erro && (
          <div role="alert" className="rounded-[12px] bg-vermelho-bg px-3.5 py-2.5 text-[14px] font-semibold text-vermelho-fg">
            {erro}
          </div>
        )}
        <Button type="submit" variant="dark" size="form" disabled={carregando}>
          {carregando && <Loader2 size={18} className="animate-spin" />}
          {modo === 'entrar' ? 'Entrar' : 'Criar meu acesso'}
        </Button>
        <button
          type="button"
          onClick={() => (setErro(''), setAviso(''), setModo(modo === 'entrar' ? 'primeiro' : 'entrar'))}
          className="cursor-pointer self-center text-[13px] font-bold text-ink-600 hover:text-ink-950"
        >
          {modo === 'entrar' ? 'Primeiro acesso? Criar meu acesso' : 'Já tenho acesso'}
        </button>
      </form>
    </main>
  )
}
