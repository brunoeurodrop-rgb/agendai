'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase-client'
import { Loader2, Save, KeyRound } from 'lucide-react'
import toast from 'react-hot-toast'

export default function MinhaContaPage() {
  const supabase = createClient()
  const [userId, setUserId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [savingPass, setSavingPass] = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    setUserId(user.id)
    setEmail(user.email || '')
    const { data: profile } = await supabase.from('profiles').select('name').eq('id', user.id).single()
    setName(profile?.name || '')
  }

  async function saveName() {
    if (!userId) return
    if (!name.trim()) { toast.error('Informe seu nome'); return }
    setSavingName(true)
    const { error } = await supabase.from('profiles').update({ name: name.trim() }).eq('id', userId)
    setSavingName(false)
    if (error) { toast.error('Não foi possível salvar o nome'); return }
    toast.success('Nome atualizado!')
  }

  async function changePassword() {
    if (password.length < 8) { toast.error('A senha deve ter pelo menos 8 caracteres'); return }
    if (password !== confirm) { toast.error('As senhas não conferem'); return }
    setSavingPass(true)
    const { error } = await supabase.auth.updateUser({ password })
    setSavingPass(false)
    if (error) { toast.error('Não foi possível alterar a senha: ' + error.message); return }
    setPassword(''); setConfirm('')
    toast.success('Senha alterada com sucesso!')
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold text-gray-900">Minha conta</h1>
        <p className="text-sm text-gray-500 mt-0.5">Seus dados de acesso</p>
      </div>
      <div className="max-w-xl space-y-5">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4">
          <h2 className="font-semibold text-gray-900">Dados pessoais</h2>
          <div>
            <label className="label">Nome</label>
            <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Seu nome" />
          </div>
          <div>
            <label className="label">E-mail</label>
            <input className="input bg-gray-50 text-gray-500" value={email} readOnly disabled />
            <p className="text-xs text-gray-400 mt-1">O e-mail de acesso não pode ser alterado por aqui.</p>
          </div>
          <button onClick={saveName} disabled={savingName} className="btn-primary flex items-center gap-2 w-full justify-center">
            {savingName ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            {savingName ? 'Salvando...' : 'Salvar nome'}
          </button>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 space-y-4">
          <h2 className="font-semibold text-gray-900">Alterar senha</h2>
          <div>
            <label className="label">Nova senha</label>
            <input className="input" type="password" autoComplete="new-password" value={password}
              onChange={e => setPassword(e.target.value)} placeholder="Mínimo de 8 caracteres" />
          </div>
          <div>
            <label className="label">Repita a nova senha</label>
            <input className="input" type="password" autoComplete="new-password" value={confirm}
              onChange={e => setConfirm(e.target.value)} placeholder="Digite novamente" />
          </div>
          <button onClick={changePassword} disabled={savingPass} className="btn-primary flex items-center gap-2 w-full justify-center">
            {savingPass ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            {savingPass ? 'Alterando...' : 'Alterar senha'}
          </button>
        </div>
      </div>
    </div>
  )
}
