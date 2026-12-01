/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, type ReactNode } from 'react'

/**
 * Simulated identity. The prototype has no login: the person and role are picked in the
 * sidebar and sent with every decision so the gateway and audit log can check and record them.
 * A real deployment would take both from the company's identity provider.
 */
export interface Identity {
  actor: string
  role: 'analyst' | 'viewer'
  label: string
}

export const PEOPLE: Identity[] = [
  { actor: 'raj.patel', role: 'analyst', label: 'Raj Patel · SOC analyst' },
  { actor: 'ben.carter', role: 'viewer', label: 'Ben Carter · Help desk (viewer)' },
  { actor: 'guest', role: 'viewer', label: 'Guest · read only' },
]

const KEY = 't360.identity'

function initial(): Identity {
  try {
    const saved = localStorage.getItem(KEY)
    const found = PEOPLE.find((p) => p.actor === saved)
    if (found) return found
  } catch {
    /* storage unavailable */
  }
  return PEOPLE[0]
}

const Ctx = createContext<{ me: Identity; setMe: (i: Identity) => void } | null>(null)

export function IdentityProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Identity>(initial)
  const setMe = (i: Identity) => {
    setMeState(i)
    try {
      localStorage.setItem(KEY, i.actor)
    } catch {
      /* storage unavailable */
    }
  }
  return <Ctx.Provider value={{ me, setMe }}>{children}</Ctx.Provider>
}

export function useIdentity() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useIdentity outside IdentityProvider')
  return ctx
}
