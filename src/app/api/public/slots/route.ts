import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase-server'
import { rateLimit, LIMITS } from '@/lib/rate-limit'
import { getBookableOrg, getFreeSlots, getClientIP, clean, isValidDate, UUID_RE } from '@/lib/booking'

export const dynamic = 'force-dynamic'

// GET /api/public/slots?slug=...&professional_id=...&service_id=...&date=2026-12-30
// Devolve apenas a lista de horários livres, sem nenhum dado de outros clientes.
export async function GET(req: NextRequest) {
  try {
    const { allowed } = rateLimit(`public-slots:${getClientIP(req)}`, LIMITS.general)
    if (!allowed) {
      return NextResponse.json({ error: 'Muitas requisições. Tente novamente em instantes.' }, { status: 429 })
    }

    const p = new URL(req.url).searchParams
    const slug = clean(p.get('slug'), 100)
    const professionalId = clean(p.get('professional_id'), 36)
    const serviceId = clean(p.get('service_id'), 36)
    const date = clean(p.get('date'), 10)

    if (!UUID_RE.test(professionalId) || !UUID_RE.test(serviceId) || !isValidDate(date)) {
      return NextResponse.json({ error: 'Parâmetros inválidos' }, { status: 400 })
    }

    const result = await getBookableOrg(slug)
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    const { org } = result

    const admin = createAdminSupabaseClient()
    const [prof, svc] = await Promise.all([
      admin.from('professionals').select('id').eq('id', professionalId).eq('org_id', org.id).eq('active', true).maybeSingle(),
      admin.from('services').select('id, duration_min').eq('id', serviceId).eq('org_id', org.id).eq('active', true).maybeSingle(),
    ])
    if (!prof.data || !svc.data) {
      return NextResponse.json({ error: 'Profissional ou serviço inválido' }, { status: 400 })
    }

    const slots = await getFreeSlots(org, prof.data.id, svc.data.duration_min || 60, date)
    return NextResponse.json({ date, slots }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[API Public Slots]', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
