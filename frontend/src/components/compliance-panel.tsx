import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Circle, Clock, Database, Globe2, Inbox, Landmark, Megaphone, ShieldCheck, X } from 'lucide-react'
import { useEffect } from 'react'
import { toast } from 'sonner'

import { api, type Region } from '@/lib/api'
import { useIdentity } from '@/lib/identity'
import { cn } from '@/lib/utils'

/**
 * Compliance by design: one system, settings per region. Switching the region changes the
 * consent notice callers hear, how long transcripts are kept, where data is processed and what
 * must be approved before go-live. The code does not change; the switch is audited.
 */
export function CompliancePanel({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const { me } = useIdentity()
  const q = useQuery({ queryKey: ['compliance'], queryFn: api.compliance })
  const set = useMutation({
    mutationFn: (region: string) => api.setRegion({ actor: me.actor, role: me.role, region }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['compliance'] }),
    onError: (e) => toast.error('Only an analyst can change the region', { description: String(e) }),
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const regions = q.data?.regions ?? []
  const r = regions.find((x) => x.id === q.data?.active)

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-auto bg-background p-8" role="dialog" aria-label="Compliance by design">
      <div className="flex items-start gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">Compliance by design</h2>
          <p className="text-lg text-muted-foreground">One system. Each country’s rules are settings, not a rebuild.</p>
        </div>
        <button onClick={onClose} className="ml-auto flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" aria-label="Close">
          Close (Esc) <X className="size-4" />
        </button>
      </div>

      {/* region switch */}
      <div className="mt-6 flex flex-wrap gap-3" role="tablist" aria-label="Region">
        {regions.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={x.id === q.data?.active}
            onClick={() => set.mutate(x.id)}
            className={cn(
              'flex items-center gap-2 rounded-xl border-2 px-5 py-3 text-lg font-semibold transition-colors',
              x.id === q.data?.active ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted',
            )}
          >
            <Globe2 className="size-5" /> {x.name}
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', x.id === q.data?.active ? 'bg-background/20' : 'bg-muted')}>
              {x.status}
            </span>
          </button>
        ))}
      </div>

      {r && (
        <div key={r.id} className="animate-in fade-in mt-6 grid gap-4 duration-500 lg:grid-cols-3">
          <Card icon={Inbox} title="How messages reach Triage360" wide>
            <p className={cn('text-3xl font-bold', r.intake.mode !== 'Automatic' && 'text-risk-high')}>{r.intake.mode}</p>
            <p className="mt-1 text-lg leading-relaxed">{r.intake.text}</p>
            <p className="mt-1 text-sm text-muted-foreground">Never read: internal conversations.</p>
          </Card>
          <Card icon={Clock} title="Transcripts kept for">
            <p className="text-4xl font-bold">{r.retention_days} days</p>
            <p className="text-muted-foreground">then deleted. Audio is never stored.</p>
          </Card>
          <Card icon={Megaphone} title="What every caller hears first" wide>
            <p className="text-xl leading-relaxed italic">“{r.transcription_notice}”</p>
          </Card>
          <Card icon={Database} title="Where the data is processed">
            <p className="text-xl font-semibold">{r.data_region}</p>
          </Card>
          <Card icon={CheckCircle2} title="Needed before go-live">
            <ul className="grid gap-1.5 text-lg">
              {r.before_go_live.map((x) => (
                <li key={x} className="flex gap-2">
                  <Circle className="mt-1 size-4 shrink-0 text-muted-foreground" /> {x}
                </li>
              ))}
            </ul>
          </Card>
          <Card icon={ShieldCheck} title="EU AI Act">
            <p className="text-lg">{r.ai_act}</p>
          </Card>
          <Card icon={Clock} title="Incident reporting deadline">
            <p className="text-lg">{r.incident_reporting}</p>
            <p className="text-sm text-muted-foreground">The attack timeline and audit log give the evidence.</p>
          </Card>
          <Card icon={Landmark} title="Each law shaped a design choice" wide full>
            <table className="w-full text-left text-lg">
              <thead>
                <tr className="text-sm text-muted-foreground">
                  <th className="pb-2 font-medium">Law or rule</th>
                  <th className="pb-2 font-medium">How Triage360 is built for it</th>
                </tr>
              </thead>
              <tbody>
                {r.laws.map((l) => (
                  <tr key={l.name} className="border-t">
                    <td className="py-2 pr-6 align-top font-semibold">{l.name}</td>
                    <td className="py-2 align-top">{l.design}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      <p className="mt-6 text-sm text-muted-foreground">
        Region changes are recorded in the audit log. Not legal advice: to be confirmed by Legal and Privacy during the pilot.
      </p>
    </div>
  )
}

function Card({
  icon: Icon,
  title,
  wide,
  full,
  children,
}: {
  icon: typeof Clock
  title: string
  wide?: boolean
  full?: boolean
  children: React.ReactNode
}) {
  return (
    <section className={cn('rounded-xl border bg-card p-5', wide && 'lg:col-span-2', full && 'lg:col-span-3')}>
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        <Icon className="size-4" /> {title}
      </p>
      {children}
    </section>
  )
}

export type { Region }
