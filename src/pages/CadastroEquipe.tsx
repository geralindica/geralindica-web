import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { supabase, mensagemErro } from '@/lib/supabase'
import { Field } from '@/components/ui/form'
import { Button } from '@/components/ui/button'

/** Cadastro de quem foi convidado para a equipe (administrador). Sem convite para o e-mail, o banco recusa. */
export function CadastroEquipe() {
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [carregando, setCarregando] = useState(false)
  const [pronto, setPronto] = useState<'entrou' | 'confirmar' | null>(null)

  const criar = async () => {
    setErro('')
    if (nome.trim().length < 2) return setErro('Digite seu nome.')
    if (senha.length < 8) return setErro('A senha precisa ter pelo menos 8 caracteres.')
    setCarregando(true)
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password: senha,
      options: { emailRedirectTo: `${window.location.origin}/entrar`, data: { papel: 'equipe', nome: nome.trim() } },
    })
    setCarregando(false)
    if (error) {
      const msg = mensagemErro(error)
      return setErro(/Database error/i.test(msg) ? 'Este e-mail não tem convite da equipe Geralindica. Confira o e-mail ou peça o convite ao admin.' : msg)
    }
    setPronto(data.session ? 'entrou' : 'confirmar')
  }

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 justify-center px-4 pb-24 pt-12 sm:px-7">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          criar()
        }}
        className="flex w-full max-w-[440px] flex-col gap-5 self-start rounded-[28px] border border-ink-200 bg-white p-6 sm:p-9"
      >
        <h1 className="m-0 text-[28px] font-extrabold tracking-[-0.035em]">Equipe Geralindica</h1>
        {pronto ? (
          <p className="m-0 text-[15px] leading-[1.5] text-ink-600">
            {pronto === 'confirmar' ? 'Conta criada! Confirme o e-mail que enviamos e depois ' : 'Conta criada! '}
            <Link to="/entrar" className="font-bold text-verde-700">
              entre na Geralindica
            </Link>
            .
          </p>
        ) : (
          <>
            <p className="m-0 text-[14px] leading-[1.5] text-ink-600">Cadastro de administradores convidados. Use o mesmo e-mail do convite.</p>
            <Field label="Nome" value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required />
            <Field label="E-mail do convite" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            <Field label="Senha" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" required />
            {erro && (
              <div role="alert" className="rounded-[12px] bg-vermelho-bg px-3.5 py-2.5 text-[14px] font-semibold text-vermelho-fg">
                {erro}
              </div>
            )}
            <Button type="submit" variant="primary" size="form" disabled={carregando}>
              {carregando && <Loader2 size={18} className="animate-spin" />}
              Criar conta de administrador
            </Button>
          </>
        )}
      </form>
    </main>
  )
}
