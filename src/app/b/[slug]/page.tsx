'use client'
import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import { Check, ChevronLeft, Clock, CalendarCheck, AlertCircle } from 'lucide-react'

const TZ = 'America/Sao_Paulo'

interface Svc { id: string; name: string; description: string | null; duration_min: number; price: number; color: string | null }
interface Prof { id: string; name: string; specialty: string | null; bio: string | null; avatar_url: string | null }
interface Info {
  org: { name: string; slug: string; logo_url: string | null; phone: string | null }
  services: Svc[]
  professionals: Prof[]
  settings: { min_notice_hours: number; max_days_ahead: number }
}
interface Booking { date: string; time: string; service: string; professional: string; price: number; duration_min: number; org_name: string }

// ---------- utilidades ----------

function todayBR(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ })
}
function addDaysBR(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00-03:00`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toLocaleDateString('en-CA', { timeZone: TZ })
}
function weekdayShort(date: string): string {
  return new Date(`${date}T12:00:00-03:00`).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: TZ }).replace('.', '')
}
function dayNumber(date: string): string {
  return date.slice(8, 10)
}
function dateLong(date: string): string {
  return new Date(`${date}T12:00:00-03:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ })
}
function brl(v: number): string {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
function maskPhone(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}
function whatsappLink(phone: string | null): string | null {
  if (!phone) return null
  let d = phone.replace(/\D/g, '')
  if (d.length === 10 || d.length === 11) d = '55' + d
  if (d.length < 12) return null
  return `https://wa.me/${d}`
}

// ---------- página ----------

export default function AgendamentoPublicoPage() {
  const params = useParams()
  const slug = Array.isArray(params?.slug) ? params.slug[0] : (params?.slug as string) || ''

  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [message, setMessage] = useState('')
  const [info, setInfo] = useState<Info | null>(null)

  const [step, setStep] = useState(1) // 1 serviço, 2 profissional, 3 horário, 4 dados, 5 sucesso
  const [service, setService] = useState<Svc | null>(null)
  const [professional, setProfessional] = useState<Prof | null>(null)
  const [date, setDate] = useState(todayBR())
  const [slots, setSlots] = useState<string[] | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [time, setTime] = useState('')

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [booking, setBooking] = useState<Booking | null>(null)
  const [waSent, setWaSent] = useState(true)

  // Carrega empresa, serviços e profissionais
  useEffect(() => {
    if (!slug) return
    fetch(`/api/public/info?slug=${encodeURIComponent(slug)}`)
      .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!ok) { setMessage(j.error || 'Agendamento online indisponível no momento.'); setStatus('unavailable'); return }
        setInfo(j as Info)
        setStatus('ready')
        document.title = `Agendar em ${j.org.name}`
      })
      .catch(() => { setMessage('Não foi possível carregar a página. Tente novamente.'); setStatus('unavailable') })
  }, [slug])

  // Carrega horários livres sempre que profissional, serviço ou dia mudam
  useEffect(() => {
    if (step !== 3 || !service || !professional || !date) return
    const ctrl = new AbortController()
    setSlots(null)
    setTime('')
    const qs = new URLSearchParams({ slug, professional_id: professional.id, service_id: service.id, date })
    fetch(`/api/public/slots?${qs.toString()}`, { signal: ctrl.signal })
      .then(async r => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => setSlots(ok && Array.isArray(j.slots) ? j.slots : []))
      .catch((e: any) => { if (e?.name !== 'AbortError') setSlots([]) })
    return () => ctrl.abort()
  }, [step, service, professional, date, slug, reloadKey])

  const days = useMemo(() => {
    if (!info) return []
    const total = Math.min(info.settings.max_days_ahead, 30)
    const t = todayBR()
    return Array.from({ length: total + 1 }, (_, i) => addDaysBR(t, i))
  }, [info])

  const singleProfessional = (info?.professionals.length || 0) === 1

  function pickService(s: Svc) {
    setService(s)
    setError('')
    if (info && info.professionals.length === 1) {
      setProfessional(info.professionals[0])
      setStep(3)
    } else {
      setStep(2)
    }
  }

  function pickProfessional(p: Prof) {
    setProfessional(p)
    setStep(3)
  }

  function backFromSchedule() {
    setError('')
    setStep(singleProfessional ? 1 : 2)
  }

  async function submit() {
    setError('')
    if (!service || !professional || !time) return
    if (name.trim().length < 2) { setError('Informe seu nome.'); return }
    if (phone.replace(/\D/g, '').length < 10) { setError('Informe seu WhatsApp com DDD.'); return }

    setSubmitting(true)
    try {
      const res = await fetch('/api/public/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug,
          professional_id: professional.id,
          service_id: service.id,
          date,
          time,
          name,
          phone,
          notes,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(j.error || 'Não foi possível agendar. Tente novamente.')
        if (res.status === 409) { setStep(3); setReloadKey(k => k + 1) }
        return
      }
      setBooking(j.booking as Booking)
      setWaSent(j.whatsapp_sent !== false)
      setStep(5)
    } catch {
      setError('Sem conexão. Verifique sua internet e tente novamente.')
    } finally {
      setSubmitting(false)
    }
  }

  function reset() {
    setService(null); setProfessional(null); setDate(todayBR()); setTime(''); setSlots(null)
    setName(''); setPhone(''); setNotes(''); setError(''); setBooking(null); setStep(1)
  }

  // ---------- telas de estado ----------

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center text-sm text-gray-400">Carregando...</div>
    )
  }

  if (status === 'unavailable' || !info) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <div className="w-14 h-14 rounded-2xl bg-gray-100 flex items-center justify-center mx-auto mb-4">
            <CalendarCheck size={26} className="text-gray-400" />
          </div>
          <h1 className="font-semibold text-gray-900 mb-2">Agendamento indisponível</h1>
          <p className="text-sm text-gray-500">{message || 'Esta página não está disponível no momento.'}</p>
        </div>
      </div>
    )
  }

  const contato = whatsappLink(info.org.phone)
  const semCadastro = info.services.length === 0 || info.professionals.length === 0
  const totalSteps = singleProfessional ? 3 : 4
  const stepNumber = step === 1 ? 1 : step === 2 ? 2 : step === 3 ? (singleProfessional ? 2 : 3) : (singleProfessional ? 3 : 4)

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-xl mx-auto px-4 py-6">
        {/* Cabeçalho da empresa */}
        <div className="flex items-center gap-3 mb-6">
          {info.org.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={info.org.logo_url} alt={info.org.name} className="w-12 h-12 rounded-xl object-cover bg-white border border-gray-100" />
          ) : (
            <div className="w-12 h-12 rounded-xl bg-brand-light text-brand-dark font-bold flex items-center justify-center">
              {info.org.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="font-bold text-gray-900 leading-tight">{info.org.name}</h1>
            <p className="text-xs text-gray-500">Agende seu horário online</p>
          </div>
        </div>

        {step < 5 && !semCadastro && (
          <div className="text-xs text-gray-400 mb-3">Passo {stepNumber} de {totalSteps}</div>
        )}

        {error && (
          <div className="flex items-start gap-2 mb-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {semCadastro && (
          <div className="card text-center text-sm text-gray-500">
            Esta empresa ainda não configurou serviços ou profissionais para agendamento online.
          </div>
        )}

        {/* 1. Serviço */}
        {!semCadastro && step === 1 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Qual serviço você quer?</h2>
            <div className="grid grid-cols-1 gap-2">
              {info.services.map(s => (
                <button key={s.id} type="button" onClick={() => pickService(s)}
                  className="flex items-center justify-between gap-3 p-3 border border-gray-200 rounded-xl hover:border-brand hover:bg-brand-light/30 transition-all text-left">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-3 h-3 rounded-full shrink-0" style={{ background: s.color || '#00C896' }} />
                    <div className="min-w-0">
                      <div className="font-medium text-sm text-gray-900">{s.name}</div>
                      <div className="text-xs text-gray-400 flex items-center gap-1"><Clock size={11} />{s.duration_min} min</div>
                      {s.description && <div className="text-xs text-gray-400 mt-0.5 line-clamp-2">{s.description}</div>}
                    </div>
                  </div>
                  <span className="text-sm font-medium text-gray-700 shrink-0">{brl(s.price)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 2. Profissional */}
        {!semCadastro && step === 2 && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Com quem?</h2>
            <div className="grid grid-cols-1 gap-2">
              {info.professionals.map(p => (
                <button key={p.id} type="button" onClick={() => pickProfessional(p)}
                  className="flex items-center gap-3 p-3 border border-gray-200 rounded-xl hover:border-brand hover:bg-brand-light/30 transition-all text-left">
                  {p.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.avatar_url} alt={p.name} className="w-10 h-10 rounded-full object-cover shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-brand-light text-brand-dark font-semibold text-sm flex items-center justify-center shrink-0">
                      {p.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-gray-900">{p.name}</div>
                    <div className="text-xs text-gray-400">{p.specialty || 'Profissional'}</div>
                  </div>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setStep(1)} className="btn-secondary w-full mt-4">Voltar</button>
          </div>
        )}

        {/* 3. Dia e horário */}
        {!semCadastro && step === 3 && service && professional && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-1">Quando?</h2>
            <p className="text-xs text-gray-400 mb-4">{service.name} com {professional.name}</p>

            <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
              {days.map(d => (
                <button key={d} type="button" onClick={() => setDate(d)}
                  className={`shrink-0 w-14 py-2 rounded-xl border text-center transition-all ${
                    date === d ? 'border-brand bg-brand text-white' : 'border-gray-200 hover:border-brand'
                  }`}>
                  <div className="text-[10px] uppercase tracking-wide opacity-80">{weekdayShort(d)}</div>
                  <div className="text-base font-semibold leading-tight">{dayNumber(d)}</div>
                </button>
              ))}
            </div>

            <div className="mt-4">
              <div className="text-xs text-gray-500 mb-2 capitalize">{dateLong(date)}</div>
              {slots === null ? (
                <div className="text-sm text-gray-400 py-6 text-center">Buscando horários...</div>
              ) : slots.length === 0 ? (
                <div className="text-sm text-gray-400 py-6 text-center">Sem horários livres neste dia. Escolha outro dia.</div>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {slots.map(t => (
                    <button key={t} type="button" onClick={() => setTime(t)}
                      className={`py-2 rounded-lg text-sm font-medium border transition-all ${
                        time === t ? 'border-brand bg-brand text-white' : 'border-gray-200 hover:border-brand hover:text-brand'
                      }`}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-3 mt-6">
              <button type="button" onClick={backFromSchedule} className="btn-secondary flex-1">Voltar</button>
              <button type="button" onClick={() => { setError(''); setStep(4) }} disabled={!time} className="btn-primary flex-1">Continuar</button>
            </div>
          </div>
        )}

        {/* 4. Dados do cliente */}
        {!semCadastro && step === 4 && service && professional && (
          <div className="card">
            <h2 className="font-medium text-gray-900 mb-4">Seus dados</h2>

            <div className="p-3 bg-gray-50 rounded-xl text-sm mb-5 space-y-1">
              <div className="font-medium text-gray-900">{service.name} · {brl(service.price)}</div>
              <div className="text-gray-500">{professional.name}</div>
              <div className="text-gray-500 capitalize">{dateLong(date)} às {time}</div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="label">Seu nome *</label>
                <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Ex: Maria Silva" autoComplete="name" />
              </div>
              <div>
                <label className="label">Seu WhatsApp *</label>
                <input className="input" inputMode="tel" value={phone} onChange={e => setPhone(maskPhone(e.target.value))}
                  placeholder="(21) 99999-9999" autoComplete="tel" />
                <p className="text-xs text-gray-400 mt-1">Enviamos a confirmação do horário por aqui.</p>
              </div>
              <div>
                <label className="label">Observações (opcional)</label>
                <input className="input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Algo que o profissional deva saber" maxLength={300} />
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button type="button" onClick={() => { setError(''); setStep(3) }} className="btn-secondary flex-1">Voltar</button>
              <button type="button" onClick={submit} disabled={submitting} className="btn-primary flex-1">
                {submitting ? 'Agendando...' : 'Confirmar agendamento'}
              </button>
            </div>
          </div>
        )}

        {/* 5. Sucesso */}
        {step === 5 && booking && (
          <div className="card text-center">
            <div className="w-14 h-14 rounded-full bg-brand-light text-brand flex items-center justify-center mx-auto mb-4">
              <Check size={28} />
            </div>
            <h2 className="font-semibold text-gray-900 text-lg mb-1">Agendamento confirmado!</h2>
            <p className="text-sm text-gray-500 mb-5">
              {waSent ? 'Enviamos os detalhes para o seu WhatsApp.' : 'Guarde os dados abaixo.'}
            </p>

            <div className="text-left p-4 bg-gray-50 rounded-xl text-sm space-y-2 mb-5">
              <div className="flex justify-between gap-4"><span className="text-gray-400">Serviço</span><span className="font-medium text-gray-900 text-right">{booking.service}</span></div>
              <div className="flex justify-between gap-4"><span className="text-gray-400">Profissional</span><span className="font-medium text-gray-900 text-right">{booking.professional}</span></div>
              <div className="flex justify-between gap-4"><span className="text-gray-400">Data</span><span className="font-medium text-gray-900 text-right capitalize">{dateLong(booking.date)}</span></div>
              <div className="flex justify-between gap-4"><span className="text-gray-400">Horário</span><span className="font-medium text-gray-900">{booking.time}</span></div>
              <div className="flex justify-between gap-4"><span className="text-gray-400">Valor</span><span className="font-medium text-gray-900">{brl(booking.price)}</span></div>
            </div>

            <button type="button" onClick={reset} className="btn-secondary w-full">Fazer outro agendamento</button>
          </div>
        )}

        {/* Rodapé */}
        <div className="mt-8 text-center text-xs text-gray-400 space-y-1">
          {contato && step !== 5 && (
            <div>Dúvidas? <a href={contato} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">Fale com {info.org.name}</a></div>
          )}
          <div>
            Agendamento por{' '}
            <a href="https://estaagendado.com.br" target="_blank" rel="noopener noreferrer" className="hover:underline">Está Agendado</a>
          </div>
        </div>
      </div>
    </div>
  )
}
