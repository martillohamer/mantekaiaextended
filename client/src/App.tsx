import { useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, NavLink } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Sun, Moon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import KeysPage from '@/pages/KeysPage'
import ApiKeysPage from '@/pages/ApiKeysPage'
import PlaygroundPage from '@/pages/PlaygroundPage'
import CommandCenterPage from '@/pages/CommandCenterPage'
import FallbackPage from '@/pages/FallbackPage'
import AnalyticsPage from '@/pages/AnalyticsPage'
import ModelStatusPage from '@/pages/ModelStatusPage'
import BatchesPage from '@/pages/BatchesPage'

const queryClient = new QueryClient()

const NAV_LINKS = [
  { to: '/playground', label: 'Playground' },
  { to: '/command-center', label: 'Command Center' },
  { to: '/keys', label: 'Provider Keys' },
  { to: '/api-keys', label: 'API Keys' },
  { to: '/fallback', label: 'Fallback' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/model-status', label: 'Model Status' },
  { to: '/batches', label: 'Batches' },
]

function NavItem({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `relative text-sm font-medium px-2 py-3.5 rounded-md transition-all whitespace-nowrap ${
          isActive
            ? 'text-teal-300 after:absolute after:inset-x-1.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-teal-400'
            : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
        }`
      }
    >
      {children}
    </NavLink>
  )
}

function DarkModeToggle() {
  const [dark, setDark] = useState(() =>
    typeof window !== 'undefined' && document.documentElement.classList.contains('dark')
  )

  useEffect(() => {
    const stored = localStorage.getItem('theme')
    if (stored === 'dark' || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
      document.documentElement.classList.add('dark')
      setDark(true)
    }
  }, [])

  function toggle() {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    localStorage.setItem('theme', next ? 'dark' : 'light')
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={toggle}
      aria-label="Cambiar tema"
      className="text-muted-foreground hover:text-foreground hover:bg-muted/50"
    >
      {dark ? <Sun className="size-4 text-amber-400" /> : <Moon className="size-4" />}
    </Button>
  )
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5 shrink-0">
      <span className="relative flex h-2.5 w-2.5">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-60" />
        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-teal-400" />
      </span>
      <span className="font-semibold tracking-tight text-sm text-foreground">MyLLM</span>
    </div>
  )
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <div className="min-h-screen bg-background text-foreground">
          <header className="sticky top-0 z-40 bg-background/85 backdrop-blur-md border-b border-border/80">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-4 overflow-x-auto">
              <Brand />
              <nav className="flex items-center gap-2 sm:gap-4">
                {NAV_LINKS.map(item => (
                  <NavItem key={item.to} to={item.to}>
                    {item.label}
                  </NavItem>
                ))}
              </nav>
              <div className="py-2 shrink-0">
                <DarkModeToggle />
              </div>
            </div>
          </header>
          <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <Routes>
              <Route path="/" element={<Navigate to="/playground" replace />} />
              <Route path="/playground" element={<PlaygroundPage />} />
              <Route path="/command-center" element={<CommandCenterPage />} />
              <Route path="/keys" element={<KeysPage />} />
              <Route path="/api-keys" element={<ApiKeysPage />} />
              <Route path="/fallback" element={<FallbackPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/model-status" element={<ModelStatusPage />} />
              <Route path="/batches" element={<BatchesPage />} />
              <Route path="/test" element={<Navigate to="/playground" replace />} />
              <Route path="/health" element={<Navigate to="/keys" replace />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
