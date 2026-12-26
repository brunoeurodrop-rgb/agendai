'use client'
import { useCallback, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase-client'

export type WaStatus = 'loading' | 'not_configured' | 'connected' | 'disconnected' | 'failed'

const CACHE_KEY = 'wa_status_v1'
const CACHE_MS = 5 * 60 * 1000

function readCache(): WaStatus | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const { s, t } = JSON.parse(raw)
    return Date.now() - t < CACHE_MS ? (s as WaStatus) : null
  } catch { return null }
}
function writeCache(s: WaStatus) {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ s, t: Date.now() })) } catch {}
}
export function clearWaStatusCache() {
  try { sessionStorage.removeItem(CACHE_KEY) } catch {}
}

// Status real do WhatsApp da empresa (consulta o servidor, que valida a conexão na W-API)
export function useWhatsAppStatus() {
  const [status, setStatus] = useState<WaStatus>('loading')

  const refresh = useCallback(async (force = false) => {
    if (!force) {
      const cached = readCache()
      if (cached) { setStatus(cached); return }
    }
    try {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/whatsapp/status', {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      })
      const data = await res.json()
      const s = (data?.status || 'disconnected') as WaStatus
      writeCache(s)
      setStatus(s)
    } catch {
      setStatus('disconnected')
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])
  return { status, refresh }
}
