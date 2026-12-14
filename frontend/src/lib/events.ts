import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

export interface LiveEvent {
  type: string
  at: string
  [k: string]: unknown
}

/** Subscribe to Server-Sent Events and keep react-query caches fresh. Returns the recent feed. */
export function useLiveEvents(max = 40, { toasts = true }: { toasts?: boolean } = {}) {
  const qc = useQueryClient()
  const [feed, setFeed] = useState<LiveEvent[]>([])
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const es = new EventSource('/api/events')
    es.addEventListener('hello', () => setConnected(true))
    es.onerror = () => setConnected(false)
    es.onmessage = (msg) => {
      const ev = JSON.parse(msg.data) as LiveEvent
      setFeed((f) => [ev, ...f].slice(0, max))
      if (ev.type !== 'clock' && ev.type !== 'model_started') qc.invalidateQueries({ queryKey: ['kpis'] })
      switch (ev.type) {
        case 'compliance':
          qc.invalidateQueries({ queryKey: ['compliance'] })
          break
        case 'call':
          qc.invalidateQueries({ queryKey: ['call'] })
          if (ev.event === 'ended') qc.invalidateQueries({ queryKey: ['alerts'] })
          break
        case 'report':
        case 'assessment':
          qc.invalidateQueries({ queryKey: ['reports'] })
          qc.invalidateQueries({ queryKey: ['report', ev.id] })
          qc.invalidateQueries({ queryKey: ['health'] })
          break
        case 'campaign':
          qc.invalidateQueries({ queryKey: ['campaigns'] })
          qc.invalidateQueries({ queryKey: ['campaign'] })
          qc.invalidateQueries({ queryKey: ['reports'] })
          if (ev.new && toasts) toast.warning(`New campaign: ${ev.name}`, { description: `Risk: ${ev.risk}` })
          break
        case 'action':
          qc.invalidateQueries({ queryKey: ['campaign'] })
          qc.invalidateQueries({ queryKey: ['audit'] })
          break
        case 'helpdesk_alert':
          qc.invalidateQueries({ queryKey: ['alerts'] })
          qc.invalidateQueries({ queryKey: ['call'] })
          if (toasts) toast.error(`Help desk: call matches “${ev.campaign_name}”`, { description: String(ev.guidance) })
          break
        case 'helpdesk_broadcast':
          qc.invalidateQueries({ queryKey: ['broadcasts'] })
          break
        case 'reset':
          qc.invalidateQueries()
          setFeed([])
          break
        case 'replay':
        case 'settings':
        case 'model_started':
          qc.invalidateQueries({ queryKey: ['health'] })
          break
      }
    }
    return () => es.close()
  }, [qc, max, toasts])

  return { feed, connected }
}
