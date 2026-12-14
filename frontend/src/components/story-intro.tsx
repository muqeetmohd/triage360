import { Headset, Inbox, Mail, MessageSquare, Phone, ShieldAlert, VenetianMask } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * The 25-second opening story: the attack as it plays out at Northwind TODAY, without Triage360.
 * Silent (captions only: meeting audio is unreliable), on the same page as the demo, so the
 * audience meets Priya, Marcus and Elena before their reports appear on the dashboard.
 * Space / right arrow = next, left arrow = back, Esc = skip.
 */

// the presenter narrates and moves on with →; only the call scene has sound
const LAST = 6
const SOUND: Record<number, string[]> = {
  4: ['/audio/ring.wav', '/audio/intro_priya.wav'],
  5: ['/audio/intro_helpdesk.wav'],
}

const CAPTIONS: ReactNode[] = [
  <>
    <b>Monday, 9 AM</b> at Northwind Logistics. Meet Priya, Marcus and Elena in Finance.
  </>,
  <>
    <b>9:02</b> · The same fake email reaches all three: <i>“Your invoices are on hold. Log in here.”</i>
  </>,
  <>
    <b>9:20</b> · “IT-Support” messages Elena on Teams. “IT” calls Marcus, asking for his code.
  </>,
  <>
    They all report it, but to <b>three different teams</b>. Nobody sees that it’s one attack.
  </>,
  <>
    <b>9:41</b> · The attacker calls the IT help desk, pretending to be Priya.
  </>,
  <>
    The help desk has no idea. It moves Priya’s MFA, <i>the sign-in code on her phone</i>, to the attacker.
  </>,
]

// positions in % of the stage
const ATTACKER = { x: 8, y: 45 }
const PEOPLE = [
  { name: 'Priya', y: 18 },
  { name: 'Marcus', y: 45 },
  { name: 'Elena', y: 72 },
]
const DESKS = [
  { name: 'Security team', sub: 'reported emails', icon: Inbox, y: 18, badge: '3 suspicious emails' },
  { name: 'IT help desk', sub: 'phone calls', icon: Headset, y: 45, badge: '1 odd call' },
  { name: 'Teams admins', sub: 'reported chats', icon: MessageSquare, y: 72, badge: '1 strange chat' },
]
const PX = 42 // people column
const DX = 82 // desks column

const at = (x: number, y: number): CSSProperties => ({ left: `${x}%`, top: `${y}%` })

export function StoryIntro({ onClose }: { onClose: () => void }) {
  const [scene, setScene] = useState(0)

  // the call scene: ring, the fake Priya, then the help desk saying yes
  useEffect(() => {
    const clips = SOUND[scene]
    if (!clips) return
    let cancelled = false
    const a = new Audio()
    void (async () => {
      for (const src of clips) {
        if (cancelled) return
        a.src = src
        try {
          await a.play()
        } catch {
          return // audio blocked or missing: the captions still tell the story
        }
        await new Promise((r) => (a.onended = r))
      }
    })()
    return () => {
      cancelled = true
      a.pause()
    }
  }, [scene])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'Enter') {
        e.preventDefault()
        setScene((s) => {
          if (s >= LAST) {
            onClose()
            return s
          }
          return s + 1
        })
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') setScene((s) => Math.max(0, s - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const dimReports = scene >= 4
  const packetDim = scene >= 4 ? 0.3 : 1

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-label="The attack, without Triage360">
      <div className="flex items-center justify-between px-8 pt-6">
        <p className="text-sm font-medium tracking-wide text-muted-foreground uppercase">The problem · today, without Triage360</p>
        <div className="flex items-center gap-4">
          <span className="flex gap-1.5" aria-hidden>
            {Array.from({ length: LAST + 1 }, (_, i) => (
              <span key={i} className={cn('size-2 rounded-full transition-colors', i <= scene ? 'bg-foreground' : 'bg-muted')} />
            ))}
          </span>
          <button onClick={onClose} className="text-xs text-muted-foreground underline-offset-4 hover:underline">
            Skip (Esc)
          </button>
        </div>
      </div>

      {/* the stage */}
      <div className="relative mx-auto my-2 aspect-[16/8] w-full max-w-[1500px] flex-1">
        {/* lines: who reported what to whom, and the attacker's call */}
        <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <g
            stroke="var(--muted-foreground)"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            fill="none"
            className="transition-opacity duration-700"
            style={{ opacity: scene >= 3 ? (dimReports ? 0.2 : 0.7) : 0 }}
          >
            {/* everyone reports the email to the security team */}
            <path d={`M${PX + 5} 18 L${DX - 10} 18`} vectorEffect="non-scaling-stroke" />
            <path d={`M${PX + 5} 45 L${DX - 10} 20`} vectorEffect="non-scaling-stroke" />
            <path d={`M${PX + 5} 72 L${DX - 10} 22`} vectorEffect="non-scaling-stroke" />
            {/* Marcus reports the call to the help desk, Elena the chat to the Teams admins */}
            <path d={`M${PX + 5} 47 L${DX - 10} 46`} vectorEffect="non-scaling-stroke" strokeDasharray="4 3" />
            <path d={`M${PX + 5} 74 L${DX - 10} 73`} vectorEffect="non-scaling-stroke" strokeDasharray="4 3" />
          </g>
          <path
            d={`M${ATTACKER.x + 3} 52 Q ${(ATTACKER.x + DX) / 2} 128 ${DX - 10} 52`}
            stroke="var(--risk-critical)"
            strokeWidth="3"
            strokeDasharray="7 5"
            vectorEffect="non-scaling-stroke"
            fill="none"
            className="transition-opacity duration-700"
            style={{ opacity: scene >= 4 ? 1 : 0 }}
          />
        </svg>

        {/* attacker */}
        <Node style={at(ATTACKER.x, ATTACKER.y)} visible>
          <span className="flex size-24 items-center justify-center rounded-full border-2 border-risk-critical bg-risk-critical/10 text-risk-critical">
            <VenetianMask className="size-12" />
          </span>
          <span className="mt-2 text-2xl font-semibold text-risk-critical">Attacker</span>
        </Node>

        {/* the three people in Finance */}
        {PEOPLE.map((p) => (
          <Node key={p.name} style={at(PX, p.y)} visible dim={scene >= 4 && p.name !== 'Priya'}>
            <span
              className={cn(
                'flex size-20 items-center justify-center rounded-full border-2 bg-card text-3xl font-bold transition-all duration-500',
                scene >= 4 && p.name === 'Priya' && 'border-risk-critical text-risk-critical',
              )}
            >
              {p.name.at(0)}
            </span>
            <span className="mt-1.5 text-2xl font-semibold">{p.name}</span>
            <span className="text-base text-muted-foreground">Finance</span>
          </Node>
        ))}

        {/* what reaches them: three emails, then a Teams message and a call */}
        {PEOPLE.map((p, i) => (
          <Packet key={`mail-${p.name}`} show={scene >= 1} from={ATTACKER} to={{ x: PX - 6, y: p.y - 4 }} delay={i * 250} fade={p.name === 'Priya' ? 1 : packetDim}>
            <Mail className="size-5" />
          </Packet>
        ))}
        <Packet show={scene >= 2} from={ATTACKER} to={{ x: PX - 6, y: 78 }} delay={0} fade={packetDim}>
          <MessageSquare className="size-5" />
        </Packet>
        <Packet show={scene >= 2} from={ATTACKER} to={{ x: PX - 6, y: 51 }} delay={400} fade={packetDim}>
          <Phone className="size-5" />
        </Packet>

        {/* the three teams, each seeing only its own piece */}
        {DESKS.map((d) => (
          <Node key={d.name} style={at(DX, d.y)} visible dim={scene >= 4 && d.name !== 'IT help desk'}>
            <span
              className={cn(
                'flex w-64 items-center gap-3 rounded-xl border-2 bg-card px-5 py-4 text-left transition-all duration-500',
                scene >= 4 && d.name === 'IT help desk' && 'border-risk-critical shadow-lg',
              )}
            >
              <d.icon className="size-8 shrink-0 text-muted-foreground" />
              <span>
                <span className="block text-xl leading-tight font-semibold">{d.name}</span>
                <span className="block text-base text-muted-foreground">{d.sub}</span>
              </span>
            </span>
            <span
              className="mt-2 rounded-full bg-muted px-3 py-0.5 text-base font-medium transition-opacity duration-500"
              style={{ opacity: scene >= 3 ? 1 : 0 }}
            >
              {d.badge}
            </span>
          </Node>
        ))}

        {/* 9:41: the call */}
        <Bubble show={scene >= 4} style={{ left: '61%', top: '22%' }} tone="attacker">
          “Hi, it’s Priya from Finance. I lost my phone at the airport. Please move my MFA to my new number. I can’t do a
          callback, I need it before 5.”
        </Bubble>
        <Bubble show={scene >= 5} style={{ left: '61%', top: '58%' }} tone="desk">
          “Sure, no problem. Done!”
        </Bubble>
        <div
          className="pointer-events-none absolute top-[2%] left-1/2 rounded-xl border-2 border-risk-critical bg-risk-critical px-8 py-3 text-3xl font-bold text-white shadow-xl transition-all duration-500"
          style={{ opacity: scene === 5 ? 1 : 0, transform: `translateX(-50%) scale(${scene === 5 ? 1 : 0.9})` }}
        >
          <ShieldAlert className="mr-3 inline size-8 align-[-6px]" />
          The attacker is in.
        </div>

        {/* end card */}
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-background/95 px-10 text-center transition-opacity duration-700"
          style={{ opacity: scene >= LAST ? 1 : 0, pointerEvents: scene >= LAST ? 'auto' : 'none' }}
        >
          <p className="max-w-4xl text-3xl leading-snug font-semibold">
            This is how MGM’s 2023 breach reportedly began: one call to the IT help desk.
          </p>
          <p className="text-5xl font-bold text-risk-critical">MGM reported a $100 million hit.</p>
          <p className="mt-4 text-3xl">
            Now: the same morning, <span className="font-bold">with Triage360.</span>
          </p>
          <button
            onClick={onClose}
            className="mt-2 rounded-lg bg-foreground px-6 py-2.5 text-lg font-medium text-background hover:opacity-90"
          >
            Continue ▸
          </button>
          <p className="text-xs text-muted-foreground">Sources: MGM Resorts Form 8-K (5 Oct 2023); Bloomberg (16 Sep 2023).</p>
        </div>
      </div>

      {/* caption */}
      <div className="min-h-28 px-10 pb-8 text-center">
        <p key={scene} className="animate-in fade-in slide-in-from-bottom-2 mx-auto max-w-5xl text-3xl leading-snug duration-500">
          {scene < LAST ? CAPTIONS.at(scene) : null}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">→ next · ← back · Esc skip · Northwind Logistics is fictional</p>
      </div>
    </div>
  )
}

function Node({ style, visible, dim, children }: { style: CSSProperties; visible: boolean; dim?: boolean; children: ReactNode }) {
  return (
    <div
      className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-opacity duration-500"
      style={{ ...style, opacity: visible ? (dim ? 0.3 : 1) : 0 }}
    >
      {children}
    </div>
  )
}

function Packet({
  show,
  from,
  to,
  delay,
  fade = 1,
  children,
}: {
  show: boolean
  fade?: number
  from: { x: number; y: number }
  to: { x: number; y: number }
  delay: number
  children: ReactNode
}) {
  const p = show ? to : from
  return (
    <span
      className="absolute flex size-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-lg border-2 border-risk-critical bg-card text-risk-critical shadow-md [&>svg]:size-6"
      style={{
        ...at(p.x, p.y),
        opacity: show ? fade : 0,
        transition: `left 1.2s ease-in-out ${delay}ms, top 1.2s ease-in-out ${delay}ms, opacity 0.4s ${delay}ms`,
      }}
      aria-hidden
    >
      {children}
    </span>
  )
}

function Bubble({ show, style, tone, children }: { show: boolean; style: CSSProperties; tone: 'attacker' | 'desk'; children: ReactNode }) {
  return (
    <div
      className={cn(
        'absolute w-[23%] rounded-2xl border-2 px-5 py-3 text-2xl leading-snug shadow-lg transition-all duration-500',
        tone === 'attacker' ? 'border-risk-critical bg-card' : 'border-border bg-card',
      )}
      style={{ ...style, opacity: show ? 1 : 0, transform: `translateX(-50%) translateY(${show ? 0 : 8}px)` }}
    >
      {tone === 'attacker' && <Phone className="mr-2 inline size-5 align-[-3px] text-risk-critical" />}
      {children}
    </div>
  )
}
