import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { Logo } from '@/components/Logo'
import { Field } from '@/components/ui/form'
import { Button } from '@/components/ui/button'

const ERRO_GENERICO = 'E-mail ou senha incorretos.'

/**
 * Entrada escondida dos sócios (Eduardo e Luis) para o painel /admin.
 * O endereço vem de VITE_ROTA_SOCIOS (fora do código) e nada no site aponta para cá. A página não diz o que é:
 * quem não é admin recebe o mesmo erro de senha errada. Só os e-mails de private.socios viram admin ao criar a conta.
 * Esconder o endereço não é a proteção: quem protege é o banco (papel admin).
 */
export function Socios() {
  const { session, profile, signOut } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [modo, setModo] = useState<'entrar' | 'primeiro'>('entrar')
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [carregando, setCarregando] = useState(false)
  // Só desconecta quem entrou por ESTA página (quem já estava logado e caiu aqui não perde a sessão).
  const entrouAqui = useRef(false)

  // Buscadores não indexam nem seguem esta página.
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow, noarchive'
    document.head.appendChild(meta)
    const titulo = document.title
    document.title = 'Entrar'
    return () => {
      meta.remove()
      document.title = titulo
    }
  }, [])

  useEffect(() => {
    if (!session || !profile) return
    if (profile.papel === 'admin') nav('/admin', { replace: true })
    else if (entrouAqui.current) {
      entrouAqui.current = false
      setErro(ERRO_GENERICO)
      signOut()
    }
  }, [session, profile, nav, signOut])

  const enviar = async () => {
    setErro('')
    setAviso('')
    if (modo === 'entrar') {
      setCarregando(true)
      entrouAqui.current = true
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
      setCarregando(false)
      if (error) {
        entrouAqui.current = false
        setErro(mensagemErro(error))
      }
      return
    }
    if (nome.trim().length < 2) return setErro('Digite seu nome.')
    if (senha.length < 10) return setErro('Use uma senha com pelo menos 10 caracteres.')
    setCarregando(true)
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password: senha,
      options: { emailRedirectTo: `${window.location.origin}${loc.pathname}`, data: { papel: 'socio', nome: nome.trim() } },
    })
    setCarregando(false)
    if (error) {
      const msg = mensagemErro(error)
      return setErro(/Database error/i.test(msg) ? 'Não foi possível criar o acesso.' : msg)
    }
    if (!data.session) {
      setAviso('Confirme o e-mail que enviamos e depois entre aqui.')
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
          {modo === 'entrar' ? 'Primeiro acesso' : 'Já tenho acesso'}
        </button>
      </form>
    </main>
  )
}
