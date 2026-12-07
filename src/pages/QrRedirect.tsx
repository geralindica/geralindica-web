import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Loader2, MessageCircle, ShieldCheck } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { useAuth } from '@/auth/AuthProvider'
import { formatarTelefone } from '@/lib/negocio'
import { Logo } from '@/components/Logo'
import { Avatar } from '@/components/painel/comum'
import { Field } from '@/components/ui/form'
import { Button } from '@/components/ui/button'

type Qr = { valido: boolean; consultor: string | null; consultor_foto: string | null }

/**
 * Destino do QR Code: conta o escaneamento e abre o chat interno com o consultor do indicador.
 * O cliente entra sem senha (login anônimo do Supabase); nome e celular ficam só com a equipe Geralindica.
 */
export function QrRedirect() {
  const { codigo = '' } = useParams()
  const nav = useNavigate()
  const { session, profile, loading, signOut } = useAuth()
  const [qr, setQr] = useState<Qr | null>(null)
  const [erroQr, setErroQr] = useState(false)
  const [nome, setNome] = useState('')
  const [tel, setTel] = useState('')
  const [aceite, setAceite] = useState(false)
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const contou = useRef(false)

  useEffect(() => {
    if (contou.current) return
    contou.current = true
    supabase.rpc('abrir_qr', { p_codigo: codigo }).then(({ data, error }) => {
      const r = (data as Qr[] | null)?.[0]
      if (error || !r?.valido) return setErroQr(true)
      setQr(r)
    })
  }, [codigo])

  useEffect(() => {
    if (profile?.papel === 'cliente') {
      setNome((n) => n || (profile.nome === 'Cliente' ? '' : profile.nome))
      setTel((t) => t || formatarTelefone(profile.telefone ?? ''))
    }
  }, [profile])

  const comecar = async () => {
    setErro('')
    if (nome.trim().length < 2) return setErro('Digite seu nome.')
    if (tel.replace(/\D/g, '').length < 10) return setErro('Digite seu celular com DDD.')
    if (!aceite) return setErro('Para continuar, aceite os termos e a política de privacidade.')
    setEnviando(true)
    try {
      if (!session) {
        const { error } = await supabase.auth.signInAnonymously({ options: { data: { papel: 'cliente', nome: nome.trim() } } })
        if (error) throw error
      }
      const { data, error } = await supabase.rpc('iniciar_conversa', { p_nome: nome.trim(), p_telefone: tel, p_codigo: codigo })
      if (error) throw error
      nav(`/chat/${data as string}`, { replace: true })
    } catch (e) {
      setErro(mensagemErro(e))
      setEnviando(false)
    }
  }

  const parceiro = !!session && !!profile && profile.papel !== 'cliente'

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-verde-600 px-5 py-10 text-white">
      <Logo branca className="h-9" />
      {erroQr ? (
        <div className="flex max-w-[380px] flex-col items-center gap-4 text-center">
          <h1 className="m-0 text-[24px] font-extrabold">Código não encontrado</h1>
          <p className="m-0 text-[15px] text-verde-100">Este QR Code não está mais ativo. Você ainda pode conhecer a Geralindica pelo site.</p>
          <Link to="/" className="rounded-[14px] bg-white px-6 py-3.5 text-[15px] font-extrabold text-verde-900">
            Ir para o site
          </Link>
        </div>
      ) : !qr || loading ? (
        <Loader2 size={36} className="animate-spin" />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            comecar()
          }}
          className="flex w-full max-w-[420px] flex-col gap-4 rounded-[24px] bg-white p-6 text-ink-950 shadow-dark"
        >
          <div className="flex items-center gap-3">
            {qr.consultor ? <Avatar nome={qr.consultor} foto={qr.consultor_foto} size={52} /> : <MessageCircle size={40} className="text-verde-600" />}
            <div className="flex flex-col">
              <span className="text-[12px] font-bold uppercase tracking-[.06em] text-ink-400">Seu consultor(a)</span>
              <span className="text-[18px] font-extrabold">{qr.consultor ?? 'Consultor Geralindica'}</span>
            </div>
          </div>
          <h1 className="m-0 text-[22px] font-extrabold leading-tight tracking-[-0.02em]">Peça sua cotação de plano de saúde pelo chat</h1>
          {parceiro ? (
            <div className="flex flex-col gap-3 rounded-[14px] bg-ambar-bg p-4 text-[14px] font-semibold text-ambar-fg">
              Você está conectado(a) com uma conta de parceiro. Para pedir uma cotação como cliente, saia da conta.
              <Button variant="dark" size="sm" onClick={() => signOut()}>
                Sair da conta
              </Button>
            </div>
          ) : (
            <>
              <Field label="Seu nome" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" placeholder="Nome e sobrenome" required />
              <Field
                label="Seu celular (com DDD)"
                value={tel}
                onChange={(e) => setTel(formatarTelefone(e.target.value))}
                inputMode="tel"
                autoComplete="tel"
                placeholder="(19) 99999-9999"
                required
              />
              <label className="flex items-start gap-2.5 text-[13px] leading-[1.45] text-ink-600">
                <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-0.5 h-4 w-4 accent-verde-600" />
                <span>
                  Li e aceito os{' '}
                  <Link to="/termos" target="_blank" className="font-bold text-verde-700">
                    termos
                  </Link>{' '}
                  e a{' '}
                  <Link to="/privacidade" target="_blank" className="font-bold text-verde-700">
                    política de privacidade
                  </Link>
                  . Meu celular fica só com a Geralindica.
                </span>
              </label>
              {erro && (
                <div role="alert" className="rounded-[12px] bg-vermelho-bg px-3.5 py-2.5 text-[14px] font-semibold text-vermelho-fg">
                  {erro}
                </div>
              )}
              <Button type="submit" variant="primary" size="xl" disabled={enviando}>
                {enviando ? <Loader2 size={18} className="animate-spin" /> : <MessageCircle size={18} />}
                Começar conversa
              </Button>
              <p className="m-0 flex items-start gap-2 text-[12px] leading-[1.45] text-ink-400">
                <ShieldCheck size={16} className="shrink-0 text-verde-600" />
                Todo o atendimento e o contrato acontecem aqui, com segurança. Guarde este aparelho: é por ele que você volta para a conversa.
              </p>
            </>
          )}
        </form>
      )}
    </main>
  )
}
