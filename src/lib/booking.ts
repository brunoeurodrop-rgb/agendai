import { createAdminSupabaseClient } from '@/lib/supabase-server'
import type { NextRequest } from 'next/server'

export const ADMIN_EMAIL = 'bkpimenta81@gmail.com'

const TZ = 'America/Sao_Paulo'
const OFFSET = '-03:00'
const STEP_MIN = 30
const DEFAULT_START = 8 * 60
const DEFAULT_END = 18 * 60

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const SLUG_RE = /^[a-zA-Z0-9_-]{1,100}$/

const LIMITES_MES: Record<string, number> = { trial: 20, starter: 50, pro: 500, enterprise: 99999 }

export const INDISPONIVEL = {
  error: 'Agendamento online indisponível no momento.',
  status: 404,
}

// ---------- utilidades gerais ----------

export function getClientIP(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  )
}

// Remove caracteres de controle e < >, normaliza espaços e limita o tamanho
export function clean(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

// ---------- telefone ----------

export function normalizePhoneBR(value: string): string | null {
  let d = (value || '').replace(/\D/g, '')
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2)
  if (d.length !== 10 && d.length !== 11) return null
  if (Number(d.slice(0, 2)) < 11) return null
  if (d.length === 11 && d[2] !== '9') return null
  return d
}

// Mesmo formato que o painel usa: (21) 99999-9999
export function formatPhoneBR(d: string): string {
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
}

// ---------- datas (sempre no fuso de Brasília) ----------

export function todayBR(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ })
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00${OFFSET}`)
  return !isNaN(d.getTime()) && d.toLocaleDateString('en-CA', { timeZone: TZ }) === s
}

export function addDaysBR(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00${OFFSET}`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toLocaleDateString('en-CA', { timeZone: TZ })
}

function weekdayBR(date: string): number {
  return new Date(`${date}T12:00:00${OFFSET}`).getUTCDay() // 0 = domingo
}

function toMin(t: string | null | undefined): number | null {
  if (!t) return null
  const [h, m] = t.split(':')
  const hh = Number(h)
  const mm = Number(m)
  if (isNaN(hh) || isNaN(mm)) return null
  return hh * 60 + mm
}

function minToTime(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// ---------- empresa que aceita agendamento online ----------

export interface BookableOrg {
  id: string
  name: string
  slug: string
  logo_url: string | null
  phone: string | null
  plan: string
  limite_agendamentos: number
  booking_min_notice_hours: number
  booking_max_days_ahead: number
  exempt: boolean // empresa do administrador, sem limites de plano
}

function isPlanActive(plan: string, trialEndsAt: string | null, periodEnd: string | null): boolean {
  if (plan === 'trial' && trialEndsAt) return new Date(trialEndsAt) > new Date()
  if (plan === 'starter' || plan === 'pro' || plan === 'enterprise') {
    if (!periodEnd) return false
    return new Date(periodEnd) > new Date()
  }
  return false
}

export async function getBookableOrg(
  slug: string
): Promise<{ org: BookableOrg } | { error: string; status: number }> {
  if (!SLUG_RE.test(slug)) return INDISPONIVEL

  const admin = createAdminSupabaseClient()
  const { data: org } = await admin
    .from('organizations')
    .select(
      'id, name, slug, logo_url, phone, plan, trial_ends_at, stripe_current_period_end, limite_agendamentos, online_booking_enabled, booking_min_notice_hours, booking_max_days_ahead'
    )
    .eq('slug', slug)
    .maybeSingle()

  if (!org || !org.online_booking_enabled) return INDISPONIVEL

  const { count } = await admin
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', org.id)
    .eq('email', ADMIN_EMAIL)
  const exempt = (count || 0) > 0

  if (!exempt && !isPlanActive(org.plan, org.trial_ends_at, org.stripe_current_period_end)) {
    return INDISPONIVEL
  }

  return {
    org: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      logo_url: org.logo_url ?? null,
      phone: org.phone ?? null,
      plan: org.plan,
      limite_agendamentos: org.limite_agendamentos || 0,
      booking_min_notice_hours: org.booking_min_notice_hours ?? 2,
      booking_max_days_ahead: org.booking_max_days_ahead ?? 30,
      exempt,
    },
  }
}

// Mesma regra de limite mensal da API do painel
export async function monthlyLimitReached(org: BookableOrg): Promise<boolean> {
  if (org.exempt) return false
  const admin = createAdminSupabaseClient()
  const now = new Date()
  const monthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)).toISOString()
  const monthEnd = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59)).toISOString()

  const { count } = await admin
    .from('appointments')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', org.id)
    .neq('status', 'cancelled')
    .gte('starts_at', monthStart)
    .lte('starts_at', monthEnd)

  const total = (LIMITES_MES[org.plan] || 20) + org.limite_agendamentos
  return (count || 0) >= total
}

// ---------- horários livres ----------

export async function getFreeSlots(
  org: BookableOrg,
  professionalId: string,
  durationMin: number,
  date: string
): Promise<string[]> {
  const today = todayBR()
  if (date < today || date > addDaysBR(today, org.booking_max_days_ahead)) return []

  const admin = createAdminSupabaseClient()

  // Horário de trabalho do profissional naquele dia da semana
  const { data: rows } = await admin
    .from('availability')
    .select('weekday, start_time, end_time, break_start, break_end, active')
    .eq('professional_id', professionalId)
    .eq('org_id', org.id)

  let start = DEFAULT_START
  let end = DEFAULT_END
  let breakStart: number | null = null
  let breakEnd: number | null = null

  if (rows && rows.length > 0) {
    // Se o profissional já configurou horários, dia sem registro ativo = não atende
    const row = rows.find(r => r.weekday === weekdayBR(date) && r.active)
    if (!row) return []
    start = toMin(row.start_time) ?? DEFAULT_START
    end = toMin(row.end_time) ?? DEFAULT_END
    breakStart = toMin(row.break_start)
    breakEnd = toMin(row.break_end)
  }

  const dayStart = new Date(`${date}T00:00:00${OFFSET}`)
  const dayEnd = new Date(`${date}T23:59:59${OFFSET}`)

  const { data: booked } = await admin
    .from('appointments')
    .select('starts_at, ends_at')
    .eq('org_id', org.id)
    .eq('professional_id', professionalId)
    .neq('status', 'cancelled')
    .lt('starts_at', dayEnd.toISOString())
    .gt('ends_at', dayStart.toISOString())

  const busy = (booked || []).map(b => ({
    s: new Date(b.starts_at).getTime(),
    e: new Date(b.ends_at).getTime(),
  }))

  const earliest = Date.now() + org.booking_min_notice_hours * 3600 * 1000
  const slots: string[] = []

  for (let m = start; m + durationMin <= end; m += STEP_MIN) {
    const slotStart = new Date(`${date}T${minToTime(m)}:00${OFFSET}`).getTime()
    const slotEnd = slotStart + durationMin * 60000

    if (slotStart < earliest) continue
    if (breakStart !== null && breakEnd !== null && m < breakEnd && m + durationMin > breakStart) continue
    if (busy.some(b => slotStart < b.e && slotEnd > b.s)) continue

    slots.push(minToTime(m))
  }

  return slots
}
