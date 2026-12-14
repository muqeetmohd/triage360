import { AlertTriangle, Brain, Info, PhoneCall, ShieldCheck, ShieldX } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { api, type Campaign } from '@/lib/api'
import type { LiveEvent } from '@/lib/events'
import { isOutside } from '@/lib/outside'
import { cn } from '@/lib/utils'

/**
 * "What just happened", in plain words, for an audience seeing this for the first time.
 * One line at a time, from the live events. No report codes, no jargon: names and actions.
 */

type Tone = 'info' | 'good' | 'bad' | 'alert' | 'ai'
interface Caption {
  key: string
  tone: Tone
  text: ReactNode
}

const ICON: Record<Tone, typeof Info> = { info: Info, good: ShieldCheck, bad: AlertTriangle, alert: AlertTriangle, ai: Brain }
const ACTION_WORDS: Record<string, string> = {
  warn_helpdesk: 'warn the help desk',
  purge_email: 'remove the fake email from every inbox',
  block_teams_account: 'block the outside Teams account',
  notify_group: 'alert the Finance team',
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/New_York' })
const first = (name?: string | null) => (name ? name.split(' ')[0] : 'Someone')
const CHANNEL_WORD: Record<string, string> = { email: 'email', helpdesk: 'call', teams: 'Teams message' }

/** Words for one event, or null when it isn't worth a caption. May look things up. */
async function captionFor(ev: LiveEvent, campaigns: Campaign[]): Promise<Omit<Caption, 'key'> | null> {
  switch (ev.type) {
    case 'report': {
      const d = await api.report(String(ev.id)).catch(() => null)
      if (!d || d.report.id.startsWith('H-LIVE')) return null
      const who = first(d.person)
      const when = hhmm(d.report.received_at)
      const low = ev.risk === 'low'
      // outside messages are screened as they arrive; an employee can also report anything
      const src = d.report.channel === 'helpdesk' ? null : await api.reportSource(d.report.id).catch(() => null)
      const outside = isOutside(src)
      const what =
        d.report.channel === 'email' ? (
          outside ? (
            <>An outside email reached {who}: <i>“{d.report.subject}”</i></>
          ) : (
            <>{who} reported an email from inside the company: <i>“{d.report.subject}”</i></>
          )
        ) : d.report.channel === 'helpdesk' ? (
          <>{who} called the IT help desk: <i>{(d.report.subject ?? '').replace(/^./, (c) => c.toLowerCase())}</i></>
        ) : outside ? (
          <>An outside Teams account messaged {who}</>
        ) : (
          <>{who} reported a Teams message</>
        )
      return {
        tone: low ? 'info' : 'bad',
        text: (
          <>
            <b>{when}</b> · {what}.{' '}
            {low ? <span className="text-muted-foreground">The rules see nothing alarming. Our AI model is reading it…</span> : <b>Flagged by the rules.</b>}
          </>
        ),
      }
    }
    case 'campaign': {
      // fresh, not the cached list: the attack may have grown a moment ago
      const all = await api.campaigns().catch(() => campaigns)
      const c = all.find((x) => x.id === ev.id)
      const name = c?.name ?? String(ev.name)
      if (ev.new)
        return {
          tone: 'bad',
          text: all.some((x) => x.id !== ev.id) ? (
            <>
              A <b>second, separate attack</b>: “{name}”. Different story, different team, so Triage360 keeps it apart.
            </>
          ) : (
            <>
              These messages are <b>one attack</b>: “{name}”.
            </>
          ),
        }
      if (c && c.channels.length >= 2 && ev.risk === 'critical')
        return {
          tone: 'bad',
          text: (
            <>
              The “{name}” attack now spans <b>{c.channels.length} channels</b>. It’s <b>critical</b>, and the help desk is on watch.
            </>
          ),
        }
      return null
    }
    case 'call':
      if (ev.event === 'started') return { tone: 'info', text: <>A call comes in to the IT help desk. The caller is <b>not verified</b>.</> }
      if (ev.event === 'ended') {
        const call = ev.call as { outcome?: string; alert?: unknown } | undefined
        if (call?.outcome === 'refused')
          return {
            tone: 'good',
            text: <>The help desk <b>refused</b> and will call back on the number on file. Our AI model is now reading the whole call…</>,
          }
        return { tone: 'info', text: <>Call ended normally. No warning was needed.</> }
      }
      return null
    case 'helpdesk_alert': {
      const s = ((Number(ev.stt_ms) || 0) + (Number(ev.check_ms) || 0)) / 1000
      return {
        tone: 'alert',
        text: (
          <>
            Help desk warned{s ? ` in ${s.toFixed(1)} s` : ''}, <b>while the attacker was still talking</b>. The call matches the “
            {String(ev.campaign_name)}” attack.
          </>
        ),
      }
    }
    case 'assessment': {
      const d = await api.report(String(ev.id)).catch(() => null)
      if (!d) return null
      // only a message that really hides instructions for the AI (rule R17) gets the "trick" caption;
      // the raise-only policy also steps in whenever the AI simply rates a real attack a bit lower
      const hidesInstructions = d.assessment.rules.hits.some((h) => h.rule_id === 'R17')
      if (hidesInstructions && d.assessment.trace.some((t) => t.node === 'policy' && t.status === 'blocked')) {
        const fooled = d.assessment.llm?.intent === 'benign' || d.assessment.llm?.suggested_risk === 'low'
        return {
          tone: 'good',
          text: (
            <>
              {first(d.person)}’s email hid a note telling the AI to call it safe.{' '}
              {fooled ? <>The AI was fooled, but it can only <b>raise</b> risk, so the trick was <b>blocked</b>.</> : <>Our AI model <b>saw through it</b>, and the AI can only <b>raise</b> risk anyway.</>}{' '}
              Still <b>{d.assessment.final_risk}</b>.
            </>
          ),
        }
      }
      if (d.report.id.startsWith('H-LIVE') && d.assessment.llm)
        return { tone: 'ai', text: <>AI read of the call: <i>{d.assessment.llm.summary}</i></> }
      const who = first(d.person)
      const thing = `${who}’s ${CHANNEL_WORD[d.report.channel] ?? 'message'}`
      const raised = d.assessment.trace.some((t) => t.node === 'policy' && t.status === 'raised')
      const story = d.assessment.llm?.pretext
      if (raised && d.assessment.rules.risk === 'low')
        return {
          tone: 'ai',
          text: (
            <>
              The rules missed {thing}, but <b>our AI model caught it</b>
              {story ? <>: the same story, <i>“{story}”</i></> : null}. Raised to <b>{d.assessment.final_risk}</b>.
            </>
          ),
        }
      if (d.assessment.final_risk === 'low' && d.assessment.llm)
        return { tone: 'good', text: <>{thing}: our AI model agrees it’s normal. <b>Left alone.</b></> }
      return null
    }
    case 'action': {
      if (ev.status === 'executed') {
        const kind = String(ev.id ?? '').split(':').at(1) ?? ''
        return { tone: 'good', text: <>A named analyst approved one action, with a reason: <b>{ACTION_WORDS[kind] ?? kind}</b>.</> }
      }
      if (ev.stage === 'bulk approval')
        return { tone: 'good', text: <><b>“Approve all” refused.</b> Every action needs its own decision and a reason.</> }
      if (ev.stage === 'authorization')
        return { tone: 'good', text: <><b>Refused:</b> that person’s role isn’t allowed to approve actions.</> }
      if (ev.stage === 'human_gate')
        return { tone: 'good', text: <><b>Refused:</b> an approval needs a named person and a reason.</> }
      return null
    }
    case 'settings':
      if (ev.provider === 'off')
        return { tone: 'info', text: <>The CISO switched the AI <b>off</b>. Rules and people keep working; nothing is lost.</> }
      if (ev.provider === 'recorded') return { tone: 'info', text: <>Using our <b>recorded run</b> of the same AI model.</> }
      return { tone: 'info', text: <>The AI is switched back <b>on</b>.</> }
    default:
      return null
  }
}

export function CaptionBar({ feed, campaigns, onAlert }: { feed: LiveEvent[]; campaigns: Campaign[]; onAlert: () => void }) {
  const [caption, setCaption] = useState<Caption | null>(null)
  const seen = useRef<Set<LiveEvent>>(new Set())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const camps = useRef(campaigns)
  const alertCb = useRef(onAlert)
  useEffect(() => {
    camps.current = campaigns
    alertCb.current = onAlert
  }, [campaigns, onAlert])

  useEffect(() => {
    if (feed.length === 0) {
      queue.current = queue.current.then(() => setCaption(null))
      return
    }
    const fresh = feed.filter((e) => !seen.current.has(e)).reverse()
    for (const ev of fresh) {
      seen.current.add(ev)
      if (ev.type === 'helpdesk_alert') alertCb.current()
      const p = captionFor(ev, camps.current)
      // in order, and each caption stays up long enough to read
      queue.current = queue.current.then(async () => {
        const c = await p
        if (!c) return
        setCaption({ ...c, key: `${ev.type}-${String(ev.at)}` })
        await new Promise((r) => setTimeout(r, c.tone === 'alert' ? 2500 : 1400))
      })
    }
  }, [feed])

  const tone = caption?.tone ?? 'info'
  const Icon = ICON[tone]
  return (
    <div
      className={cn(
        'flex min-h-14 items-center gap-3 rounded-xl border px-5 py-2.5 transition-colors duration-500',
        tone === 'alert' && 'border-risk-critical bg-risk-critical text-white',
        tone === 'bad' && 'border-risk-critical/40 bg-risk-critical/6',
        tone === 'good' && 'border-emerald-500/40 bg-emerald-500/6',
        tone === 'ai' && 'border-sky-500/40 bg-sky-500/6',
      )}
      aria-live="polite"
    >
      {caption ? (
        <>
          {tone === 'alert' ? <PhoneCall className="size-6 shrink-0" /> : <Icon className="size-5 shrink-0 opacity-70" />}
          <p key={caption.key} className={cn('animate-in fade-in slide-in-from-bottom-1 text-xl leading-snug duration-300', tone === 'alert' && 'text-2xl font-semibold')}>
            {caption.text}
          </p>
        </>
      ) : (
        <p className="text-lg text-muted-foreground">Waiting for the morning to begin…</p>
      )}
      {tone === 'bad' && caption && <ShieldX className="ml-auto size-5 shrink-0 text-risk-critical opacity-60" />}
    </div>
  )
}
