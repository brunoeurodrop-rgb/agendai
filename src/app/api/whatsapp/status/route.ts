import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase-server'

// Retorna o status real do WhatsApp da empresa do usuário logado.
// status: not_configured | connected | disconnected | failed
export async function GET(req: NextRequest) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const admin = createAdminSupabaseClient()
  const { data: { user } } = await admin.auth.getUser(token)
  if (!user) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 })

  const { data: profile } = await admin.from('profiles').select('org_id').eq('id', user.id).single()
  if (!profile?.org_id) return NextResponse.json({ error: 'Empresa não encontrada' }, { status: 404 })

  const { data: org } = await admin
    .from('organizations')
    .select('wapi_instance_id, wapi_token')
    .eq('id', profile.org_id)
    .single()

  if (!org?.wapi_instance_id || !org?.wapi_token) {
    return NextResponse.json({ status: 'not_configured' })
  }

  // 1) A conexão precisa estar válida na W-API
  let connected = false
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    const res = await fetch(
      `https://api.w-api.app/v1/instance/device?instanceId=${encodeURIComponent(org.wapi_instance_id)}`,
      { headers: { Authorization: `Bearer ${org.wapi_token}` }, signal: ctrl.signal, cache: 'no-store' }
    )
    clearTimeout(timer)
    const data = await res.json().catch(() => ({}))
    connected = res.ok && !!data?.connectedPhone
  } catch {
    connected = false
  }
  if (!connected) return NextResponse.json({ status: 'disconnected' })

  // 2) Conectado, mas o último envio falhou?
  const { data: last } = await admin
    .from('messages_log')
    .select('status')
    .eq('org_id', profile.org_id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (last?.status === 'failed') return NextResponse.json({ status: 'failed' })
  return NextResponse.json({ status: 'connected' })
}
