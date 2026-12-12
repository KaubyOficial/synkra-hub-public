import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Theme = 'dark' | 'light'
export type Density = 'comfortable' | 'compact'
export type DefaultView = '/' | '/board' | '/links'

interface LocalState {
  theme: Theme
  density: Density
  defaultView: DefaultView
  /** ids de links pinados (favoritos). */
  pinnedLinks: string[]
  /** Path do diretório memory/ (exibição/Settings). */
  memoryDir: string
  toggleTheme: () => void
  setTheme: (t: Theme) => void
  setDensity: (d: Density) => void
  setDefaultView: (v: DefaultView) => void
  togglePin: (linkId: string) => void
  setMemoryDir: (p: string) => void
}

export const useLocalStore = create<LocalState>()(
  persist(
    (set) => ({
      theme: 'dark',
      density: 'comfortable',
      defaultView: '/',
      pinnedLinks: [],
      memoryDir: '',
      toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' })),
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setDefaultView: (defaultView) => set({ defaultView }),
      togglePin: (linkId) =>
        set((s) => ({
          pinnedLinks: s.pinnedLinks.includes(linkId)
            ? s.pinnedLinks.filter((id) => id !== linkId)
            : [...s.pinnedLinks, linkId],
        })),
      setMemoryDir: (memoryDir) => set({ memoryDir }),
    }),
    { name: 'synkra-hub-local' },
  ),
)
