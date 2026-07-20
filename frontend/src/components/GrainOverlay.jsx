import { memo } from 'react'

/**
 * Full-screen SVG noise texture overlay.
 * Renders a fixed <svg> filter + a div that applies it at ~3% opacity.
 * Drop this once at the app root — it layers over dark backgrounds.
 */
function GrainOverlay() {
  return (
    <>
      {/* Hidden SVG filter definition */}
      <svg id="grain-filter" aria-hidden="true" style={{ position: 'fixed', width: 0, height: 0 }}>
        <defs>
          <filter id="grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.65"
              numOctaves="3"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
        </defs>
      </svg>

      {/* Overlay div */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 100,
          pointerEvents: 'none',
          opacity: 0.035,
          filter: 'url(#grain)',
          width: '100%',
          height: '100%',
        }}
      />
    </>
  )
}

export default memo(GrainOverlay)
