import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase-server'
import { sendWhatsAppMessage, buildMessage } from '@/lib/whatsapp'
import { rateLimit, LIMITS } from '@/lib/rate-limit'
import {
  getBookableOrg,
  getFreeSlots,
  monthlyLimitReached,
  getClientIP,
  clean,
  isValidDate,
  normalizePhoneBR,
  formatPhoneBR,
  UUID_RE,
} from '@/lib/booking'

export const dynamic = 'force-dynamic'

const MAX_POR_DIA_POR_CLIENTE = 4

// POST /api/public/book
// Corpo: { slug, professional_id, service_id, date, time, name, phone, notes? }
// O horário é sempre revalidado aqui no servidor, nunca confiamos no que o navegador mostrou.
export async function POST(req: NextRequest) {
  try {
    const { allowed } = rateLimit(`public-book:${getClientIP(req)}`, LIMITS.appointments)
    if (!allowed) {
      return NextResponse.json({ error: 'Muitas tentativas. Tente novamente em alguns minutos.' }, { status: 429 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Requisição inválida' }, { status: 400 })
    }

    const slug = clean(body.slug, 100)
    const professionalId = clean(body.professional_id, 36)
    const serviceId = clean(body.service_id, 36)
    const date = clean(body.date, 10)
    const time = clean(body.time, 5)
    const name = clean(body.name, 80)
    const phoneDigits = normalizePhoneBR(String(body.phone ?? ''))
    const clientNotes = clean(body.notes, 300)

    if (!UUID_RE.test(professionalId) || !UUID_RE.test(serviceId) || !isValidDate(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return NextResponse.json({ error: 'Dados do agendamento inválidos' }, { status: 400 })
    }
    if (name.length < 2) {
      return NextResponse.json({ error: 'Informe seu nome.' }, { status: 400 })
    }
    if (!phoneDigits) {
      return NextResponse.json({ error: 'Informe um WhatsApp válido, com DDD.' }, { status: 400 })
    }

    const result = await getBookableOrg(slug)
    if ('error' in result) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    const { org } = result

    if (await monthlyLimitReached(org)) {
      return NextResponse.json(
        { error: 'A agenda desta empresa não está recebendo novos agendamentos online. Entre em contato diretamente.' },
        { status: 403 }
      )
    }

    const admin = createAdminSupabaseClient()
    const [profRes, svcRes] = await Promise.all([
      admin.from('professionals').select('id, name').eq('id', professionalId).eq('org_id', org.id).eq('active', true).maybeSingle(),
      admin.from('services').select('id, name, duration_min, price').eq('id', serviceId).eq('org_id', org.id).eq('active', true).maybeSingle(),
    ])
    if (!profRes.data || !svcRes.data) {
      return NextResponse.json({ error: 'Profissional ou serviço inválido' }, { status: 400 })
    }
    const prof = profRes.data
    const svc = svcRes.data
    const duration = svc.duration_min || 60

    // Revalida o horário no servidor (expediente, pausa, antecedência, conflitos)
    const free = await getFreeSlots(org, prof.id, duration, date)
    if (!free.includes(time)) {
      return NextResponse.json({ error: 'Esse horário não está mais disponível. Escolha outro.' }, { status: 409 })
    }

    // Cliente: reaproveita pelo telefone ou cria. Nunca altera dados de cliente existente.
    const phoneMasked = formatPhoneBR(phoneDigits)
    const last4 = phoneDigits.slice(-4)
    const { data: candidates } = await admin
      .from('customers')
      .select('id, name, phone')
      .eq('org_id', org.id)
      .like('phone', `%${last4}`)

    let customer = (candidates || []).find(c => normalizePhoneBR(c.phone || '') === phoneDigits)

    if (!customer) {
      const { data: created, error: createErr } = await admin
        .from('customers')
        .insert({ org_id: org.id, name, phone: phoneMasked })
        .select('id, name, phone')
        .single()

      if (createErr || !created) {
        // Outra requisição pode ter criado o mesmo telefone ao mesmo tempo
        const { data: again } = await admin
          .from('customers')
          .select('id, name, phone')
          .eq('org_id', org.id)
          .eq('phone', phoneMasked)
          .maybeSingle()
        if (!again) {
          return NextResponse.json({ error: 'Não foi possível concluir o agendamento.' }, { status: 500 })
        }
        customer = again
      } else {
        customer = created
      }
    }

    // Limite diário por cliente, para barrar abuso
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
    const { count: recentes } = await admin
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', customer.id)
      .gte('created_at', since)
    if ((recentes || 0) >= MAX_POR_DIA_POR_CLIENTE) {
      return NextResponse.json(
        { error: 'Limite de agendamentos por dia atingido para este número. Fale diretamente com a empresa.' },
        { status: 429 }
      )
    }

    const startsAt = new Date(`${date}T${time}:00-03:00`)
    const endsAt = new Date(startsAt.getTime() + duration * 60000)

    // O mesmo cliente não pode ter dois horários sobrepostos
    const { data: conflitoCliente } = await admin
      .from('appointments')
      .select('id')
      .eq('customer_id', customer.id)
      .neq('status', 'cancelled')
      .lt('starts_at', endsAt.toISOString())
      .gt('ends_at', startsAt.toISOString())
    if (conflitoCliente && conflitoCliente.length > 0) {
      return NextResponse.json({ error: 'Você já possui um agendamento neste horário.' }, { status: 409 })
    }

    const { data: appt, error: insertErr } = await admin
      .from('appointments')
      .insert({
        org_id: org.id,
        customer_id: customer.id,
        professional_id: prof.id,
        service_id: svc.id,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: 'confirmed',
        notes: `Agendado online${clientNotes ? ': ' + clientNotes : ''}`,
      })
      .select('id')
      .single()

    if (insertErr || !appt) {
      // 23P01 = a trava do banco barrou um horário sobreposto (corrida entre dois clientes)
      if (insertErr?.code === '23P01') {
        return NextResponse.json({ error: 'Esse horário acabou de ser ocupado. Escolha outro.' }, { status: 409 })
      }
      console.error('[API Public Book] insert', insertErr)
      return NextResponse.json({ error: 'Erro ao criar agendamento' }, { status: 500 })
    }

    // Confirmação por WhatsApp, mesmo fluxo do painel
    let whatsappSent = false
    try {
      const { data: orgWa } = await admin
        .from('organizations')
        .select('name, wapi_instance_id, wapi_token')
        .eq('id', org.id)
        .single()

      const message = buildMessage('confirmation', {
        customerName: customer.name || name,
        serviceName: svc.name,
        professionalName: prof.name,
        startsAt: startsAt.toISOString(),
        orgName: orgWa?.name || org.name,
      })
      whatsappSent = await sendWhatsAppMessage(
        customer.phone || phoneMasked,
        message,
        orgWa?.wapi_instance_id || undefined,
        orgWa?.wapi_token || undefined
      )
      await admin.from('messages_log').insert({
        org_id: org.id,
        appointment_id: appt.id,
        type: 'confirmation',
        phone: customer.phone || phoneMasked,
        message,
        status: whatsappSent ? 'sent' : 'failed',
        sent_at: whatsappSent ? new Date().toISOString() : null,
      })
      if (whatsappSent) {
        await admin.from('appointments').update({ wa_confirmation_sent: true }).eq('id', appt.id)
      }
    } catch (waErr) {
      console.error('[WhatsApp public]', waErr)
    }

    return NextResponse.json({
      success: true,
      booking: {
        date,
        time,
        service: svc.name,
        professional: prof.name,
        price: svc.price,
        duration_min: duration,
        org_name: org.name,
      },
      whatsapp_sent: whatsappSent,
    })
  } catch (err) {
    console.error('[API Public Book]', err)
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 })
  }
}
