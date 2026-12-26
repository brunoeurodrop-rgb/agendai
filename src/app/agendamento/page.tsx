'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase-client'
import { Check, ChevronRight, Plus, AlertTriangle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useWhatsAppStatus } from '@/lib/useWhatsAppStatus'
import toast from 'react-hot-toast'
import type { Service, Professional, Customer } from '@/types'

const TZ = 'America/Sao_Paulo'
const SLOTS = ['08:00','08:30','09:00','09:30','10:00','10:30','11:00','11:30','12:00','13:00','13:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00','17:30','18:00']

function getTodayBrasilia() {
  return new Date().toLocaleDateString('pt-BR', { timeZone: TZ }).split('/').reverse().join('-')
}
function getNowBrasilia() {
  return new Date().toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
}
function isSlotInPast(date: string, time: string): boolean {
  const today = getTodayBrasilia()
  if (date > today) return false
  if (date < today) return true
  return time <= getNowBrasilia()
}

function EmptyState({ icon, title, description, buttonLabel, href }: {
  icon: string; title: string; description: string; buttonLabel: string; href: string
}) {
  const router = useRouter()
  return (
    <div className="text-center py-10 px-4">
      <div className="text-4xl mb-3">{icon}</div>
      <div className="font-medium text-gray-700 mb-1">{title}</div>
      <p className="text-sm text-gray-400 mb-4">{description}</p>
      <button onClick={() => router.push(href)} className="btn-primary flex items-center gap-2 mx-auto">
        <Plus size={15} /> {buttonLabel}
      </button>
    </div>
  )
}

interface BookedSlot { starts_at: string; ends_at: string }

export default function AgendamentoPage() {
  const [step, setStep] = useState(1)
  const [services, setServices] = useState<Service[]>([])
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [bookedSlots, setBookedSlots] = useState<BookedSlot[]>([])
  const [sel, setSel] = useState({
    service: null as Service | null,
    professional: null as Professional | null,
    customer: null as Customer | null,
    date: getTodayBrasilia(),
    time: '',
    notes: '',
  })
  const [customerSearch, setCustomerSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [dataLoading, setDataLoading] = useState(true)
  const supabase = createClient()
  const { status: waStatus } = useWhatsAppStatus()

  useEffect(() => {
    Promise.all([
      supabase.from('services').select('*').eq('active', true).order('name'),
      supabase.from('professionals').select('*').eq('active', true).order('name'),
      supabase.from('customers').select('*').order('name'),
    ]).then(([svc, prof, cust]) => {
      setServices(svc.data || [])
      setProfessionals(prof.data || [])
      setCustomers(cust.data || [])
      setDataLoading(false)
    })
  }, [])

  // Buscar agendamentos do profissional com starts_at e ends_at
  useEffect(() => {
    if (!sel.professional || !sel.date) return
    const start = new Date(sel.date + 'T00:00:00-03:00').toISOString()
    const end = new Date(sel.date + 'T23:59:59-03:00').toISOString()
    supabase
      .from('appointments')
      .select('starts_at, ends_at')
      .eq('professional_id', sel.professional.id)
      .not('status', 'in', '(cancelled)')
      .gte('starts_at', start)
      .lte('starts_at', end)
      .then(({ data }) => setBookedSlots(data || []))
  }, [sel.professional, sel.date])

  // Verificar se um slot conflita com agendamentos existentes considerando a duração do serviço
  function isSlotBlocked(time: string): boolean {
    if (isSlotInPast(sel.date, time)) return true
    if (!sel.service) return false

    const duration = sel.service.duration_min || 60
    const slotStart = new Date(`${sel.date}T${time}:00-03:00`)
    const slotEnd = new Date(slotStart.getTime() + duration * 60000)

    return bookedSlots.some(b => {
      const bStart = new Date(b.starts_at)
      const bEnd = new Date(b.ends_at)
      return slotStart < bEnd && slotEnd > bStart
    })
  }

  const filteredCustomers = customers.filter(c =>
    c.name.toLowerCase().includes(customerSearch.toLowerCase()) ||
    c.phone.includes(customerSearch)
  )

  async function confirm() {
    if (!sel.service || !sel.professional || !sel.customer || !sel.date || !sel.time) {
      toast.error('Preencha todos os campos'); return
    }
    if (isSlotInPast(sel.date, sel.time)) {
      toast.error('Não é possível agendar para uma data ou horário no passado.'); return
    }
    setLoading(true)
    const starts_at = `${sel.date}T${sel.time}:00-03:00`
    const res = await fetch('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: sel.customer.id,
        professional_id: sel.professional.id,
        service_id: sel.service.id,
        starts_at,
        notes: sel.notes,
      }),
    })
    const data = await res.json()
    setLoading(false)
    if (!res.ok) { toast.error(data.error || 'Erro ao agendar'); return }

    if (data.whatsapp_sent === false) {
      toast.success('Agendamento confirmado!')
      toast.error('Não foi possível enviar a confirmação por WhatsApp. Verifique a conexão em Configurações.', { duration: 6000 })
    } else {
      toast.success('Agendamento confirmado! WhatsApp enviado automaticamente.')
    }

    setStep(1)
    setSel({ service: null, professional: null, customer: null, date: getTodayBrasilia(), time: '', notes: '' })
    setCustomerSearch('')
  }

  const steps = ['Serviço', 'Profissional', 'Data e hora', 'Cliente', 'Confirmar']

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold text-gray-900">Novo agendamento</h1>
        <p className="text-sm text-gray-500 mt-0.5">Preencha os dados em ordem</p>
      </div>

      <div className="flex items-center gap-2 mb-8 overflow-x-auto pb-2">
        {steps.map((s, i) => {
          const n = i + 1; const done = step > n; const active = step === n
          return (
            <div key={s} className="flex items-center gap-2 shrink-0">
              <div className={`flex items-center gap-2 text-sm font-medium ${active ? 'text-brand' : done ? 'text-gray-400' : 'text-gray-300'}`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${done ? 'bg-brand text-white' : active ? 'bg-brand-light text-brand border border-brand' : 'bg-gray-100 text-gray-400'}`}>
                  {done ? <Check size={12} /> : n}
                </div>
                {s}
              </div>
              {i < steps.length - 1 && <ChevronRight size={14} className="text-gray-200 shrink-0" />}
            </div>
          )
        })}
      </div>

      {dataLoading && (
        <div className="max-w-xl">
          <div className="card animate-pulse">
            <div className="h-4 bg-gray-100 rounded w-1/3 mb-4"></div>
            <div className="space-y-2">
              <div className="h-12 bg-gray-100 rounded-xl"></div>
              <div className="h-12 bg-gray-100 rounded-xl"></div>
              <div className="h-12 bg-gray-100 rounded-xl"></div>
            </div>
          </div>
        </div>
      )}

      {!dataLoading && <div className="max-w-xl">
        {step === 1 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Qual serviço?</h2>
            {services.length === 0 ? (
              <EmptyState icon="✂️" title="Nenhum serviço cadastrado ainda" description="Cadastre pelo menos um serviço para começar a agendar." buttonLabel="Cadastrar primeiro serviço" href="/servicos" />
            ) : (
              <div className="grid grid-cols-1 gap-2">
                {services.map(s => (
                  <button key={s.id} onClick={() => { setSel(f => ({ ...f, service: s })); setStep(2) }}
                    className="flex items-center justify-between p-3 border border-gray-100 rounded-xl hover:border-brand hover:bg-brand-light/30 transition-all text-left">
                    <div className="flex items-center gap-3">
                      <div className="w-3 h-3 rounded-full shrink-0" style={{ background: s.color || '#00C896' }} />
                      <div>
                        <div className="font-medium text-sm text-gray-900">{s.name}</div>
                        <div className="text-xs text-gray-400">{s.duration_min} min</div>
                      </div>
                    </div>
                    <span className="text-sm font-medium text-gray-700">R${Number(s.price).toFixed(2)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Qual profissional?</h2>
            {professionals.length === 0 ? (
              <EmptyState icon="👩‍💼" title="Nenhum profissional cadastrado ainda" description="Cadastre pelo menos um profissional para continuar." buttonLabel="Cadastrar primeiro profissional" href="/profissionais" />
            ) : (
              <div className="grid grid-cols-1 gap-2">
                {professionals.map(p => (
                  <button key={p.id} onClick={() => { setSel(f => ({ ...f, professional: p })); setStep(3) }}
                    className="flex items-center gap-3 p-3 border border-gray-100 rounded-xl hover:border-brand hover:bg-brand-light/30 transition-all text-left">
                    <div className="w-9 h-9 rounded-full bg-brand-light text-brand-dark font-semibold text-sm flex items-center justify-center shrink-0">
                      {p.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="font-medium text-sm text-gray-900">{p.name}</div>
                      <div className="text-xs text-gray-400">{p.specialty || 'Profissional'}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => setStep(1)} className="btn-secondary w-full mt-4">Voltar</button>
          </div>
        )}

        {step === 3 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Quando?</h2>
            <div className="mb-4">
              <label className="label">Data</label>
              <input type="date" className="input" value={sel.date} min={getTodayBrasilia()}
                onChange={e => setSel(f => ({ ...f, date: e.target.value, time: '' }))} />
            </div>
            <div>
              <label className="label">Horário disponível</label>
              <div className="grid grid-cols-5 gap-2">
                {SLOTS.map(t => {
                  const blocked = isSlotBlocked(t)
                  const isPast = isSlotInPast(sel.date, t)
                  const isBooked = !isPast && blocked
                  return (
                    <button key={t} disabled={blocked} onClick={() => setSel(f => ({ ...f, time: t }))}
                      title={isBooked ? 'Horário ocupado para este profissional' : isPast ? 'Horário no passado' : ''}
                      className={`py-2 rounded-lg text-xs font-medium border transition-all relative ${
                        sel.time === t
                          ? 'border-brand bg-brand text-white'
                          : isBooked
                            ? 'border-red-100 bg-red-50 text-red-300 cursor-not-allowed'
                            : isPast
                              ? 'border-gray-100 bg-gray-50 text-gray-300 cursor-not-allowed'
                              : 'border-gray-200 hover:border-brand hover:text-brand'
                      }`}>
                      {t}
                      {isBooked && <span className="absolute -top-1 -right-1 w-2 h-2 bg-red-400 rounded-full" />}
                    </button>
                  )
                })}
              </div>
              <div className="flex items-center gap-4 mt-3 text-xs text-gray-400">
                <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded bg-red-50 border border-red-100"></div> Ocupado</div>
                <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded bg-gray-50 border border-gray-100"></div> Passado</div>
                <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded border border-gray-200"></div> Disponível</div>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setStep(2)} className="btn-secondary flex-1">Voltar</button>
              <button onClick={() => sel.time && setStep(4)} disabled={!sel.time} className="btn-primary flex-1">Continuar</button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Para qual cliente?</h2>
            {customers.length === 0 ? (
              <EmptyState icon="👥" title="Nenhum cliente cadastrado ainda" description="Cadastre pelo menos um cliente para continuar." buttonLabel="Cadastrar primeiro cliente" href="/clientes" />
            ) : (
              <>
                <input className="input mb-3" placeholder="Buscar por nome ou telefone..."
                  value={customerSearch} onChange={e => setCustomerSearch(e.target.value)} />
                <div className="max-h-60 overflow-y-auto space-y-1.5">
                  {filteredCustomers.map(c => (
                    <button key={c.id} onClick={() => { setSel(f => ({ ...f, customer: c })); setStep(5) }}
                      className="flex items-center gap-3 w-full p-2.5 border border-gray-100 rounded-xl hover:border-brand hover:bg-brand-light/30 transition-all text-left">
                      <div className="w-8 h-8 rounded-full bg-brand-light text-brand-dark font-semibold text-xs flex items-center justify-center shrink-0">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm text-gray-900">{c.name}</div>
                        <div className="text-xs text-gray-400">{c.phone}</div>
                      </div>
                      {(c as any).notes && (
                        <AlertTriangle size={14} className="text-amber-400 shrink-0" />
                      )}
                    </button>
                  ))}
                  {filteredCustomers.length === 0 && <p className="text-sm text-gray-400 py-4 text-center">Nenhum cliente encontrado.</p>}
                </div>
              </>
            )}
            <button onClick={() => setStep(3)} className="btn-secondary w-full mt-4">Voltar</button>
          </div>
        )}

        {step === 5 && sel.service && sel.professional && sel.customer && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Confirmar agendamento</h2>

            {/* Alerta de observações do cliente */}
            {(sel.customer as any).notes && (
              <div className="flex items-start gap-2.5 mb-4 p-3 bg-amber-50 border border-amber-200 rounded-xl">
                <AlertTriangle size={15} className="text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-amber-800 mb-0.5">Observação sobre o cliente</div>
                  <div className="text-xs text-amber-700">{(sel.customer as any).notes}</div>
                </div>
              </div>
            )}

            <div className="space-y-3 mb-5">
              {[
                ['Serviço', sel.service.name, `R$${Number(sel.service.price).toFixed(2)} · ${sel.service.duration_min}min`],
                ['Profissional', sel.professional.name, sel.professional.specialty || ''],
                ['Data', new Date(sel.date + 'T12:00:00').toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }), ''],
                ['Horário', sel.time, ''],
                ['Cliente', sel.customer.name, sel.customer.phone],
              ].map(([label, value, sub]) => (
                <div key={label} className="flex justify-between items-start py-2.5 border-b border-gray-50">
                  <span className="text-xs text-gray-400 uppercase tracking-wide">{label}</span>
                  <div className="text-right">
                    <div className="text-sm font-medium text-gray-900">{value}</div>
                    {sub && <div className="text-xs text-gray-400">{sub}</div>}
                  </div>
                </div>
              ))}
            </div>
            <div className="mb-4">
              <label className="label">Observações (opcional)</label>
              <input className="input" placeholder="Ex: cliente preferiu tintura orgânica"
                value={sel.notes} onChange={e => setSel(f => ({ ...f, notes: e.target.value }))} />
            </div>
            {waStatus === 'connected' ? (
              <div className="p-3 bg-brand-light rounded-xl text-xs text-brand-dark mb-4">
                Mensagem de confirmação será enviada automaticamente pelo WhatsApp.
              </div>
            ) : waStatus === 'failed' ? (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 mb-4">
                O último envio pelo WhatsApp falhou: a confirmação automática pode não ser enviada.{' '}
                <Link href="/configuracoes?tab=whatsapp" className="underline font-medium">Verificar WhatsApp</Link>
              </div>
            ) : waStatus !== 'loading' ? (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 mb-4">
                WhatsApp não conectado: a confirmação automática não será enviada.{' '}
                <Link href="/configuracoes?tab=whatsapp" className="underline font-medium">Configurar WhatsApp</Link>
              </div>
            ) : null}
            <div className="flex gap-3">
              <button onClick={() => setStep(4)} className="btn-secondary flex-1">Voltar</button>
              <button onClick={confirm} disabled={loading} className="btn-primary flex-1">
                {loading ? 'Agendando...' : 'Confirmar agendamento'}
              </button>
            </div>
          </div>
        )}
      </div>}
    </div>
  )
}
