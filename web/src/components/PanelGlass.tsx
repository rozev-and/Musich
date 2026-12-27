import { lazy, Suspense } from 'react'
import { useStore } from '../store'
import type { GlassOptics } from '../vendor/liquid-glass/glass-layer'

// Преломление для широкого мини-плеера. При ошибке загрузки остаётся CSS из index.css.
const GlassLayer = lazy(() => import('../vendor/liquid-glass/glass-layer').catch(() => ({ default: () => <></> })))
const optics: GlassOptics = {
  bendMode: 'bezel',
  bendDepth: 0.32,
  refraction: 1.65,
  rimShine: 0.42,
  saturation: 1.3,
  dispersion: 0.15,
  frostEdge: 0.48,
  shadow: 0.35,
  cursorLight: false,
}

/** Первым дочерним элементом панели. Свайпы, нажатия и размеры остаются у самой панели. */
export function PanelGlass() {
  const enabled = useStore((s) => s.ui.liquidGlass !== false && !s.power.saving && s.power.visible)
  if (!enabled) return null
  return (
    <Suspense fallback={null}>
      <GlassLayer
        tint={0.68}
        blur={7}
        optics={optics}
        swell={false}
        pull={false}
        except="[data-glass-host], .modal-overlay, .full-player"
      />
    </Suspense>
  )
}
