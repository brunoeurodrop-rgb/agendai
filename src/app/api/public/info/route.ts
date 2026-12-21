import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase-server'
import { rateLimit, LIMITS } from '@/lib/rate-limit'
import { getBookableOrg, getClientIP, clean } from '@/lib/booking'

export const dynamic = 'force-dynamic'

// GET /api/public/info?slug=salao-pimentas
// Devolve só o que a página pública precisa: nome da empresa, serviços e profissionais ativos.
export async function GET(req: NextRequest) {
  try {
    const { allowed } = rateLimit(`public-info:${getClientIP(req)}`, LIMITS.general)
    if (!allowed) {
      return NextResponse.json({ error: 'Muitas requisições. Tente novamente em instantes.' }, { status: 429 })
    }

    const slug = clean(new URL(req.url).searchParams.get('slug'), 100)
    const result = await getBookableOrg(slug)
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    const { org } = result

    const admin = createAdminSupabaseClient()
    const [svc, prof] = await Promise.all([
      admin
        .from('services')
        .select('id, name, description, duration_min, price, color')
        .eq('org_id', org.id)
        .eq('active', true)
        .order('name'),
      admin
        .from('professionals')
        .select('id, name, specialty, bio, avatar_url')
        .eq('org_id', org.id)
        .eq('active', true)
        .order('name'),
    ])

    return NextResponse.json(
      {
        org: { name: org.name, slug: org.slug, logo_url: org.logo_url, phone: org.phone },
        services: svc.data || [],
        professionals: prof.data || [],
        settings: {
          min_notice_hours: org.booking_min_notice_hours,
          max_days_ahead: org.booking_max_days_ahead,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    console.error('[API Public Info]', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
