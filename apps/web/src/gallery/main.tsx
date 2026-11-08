import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { applyPlatform } from '../platform'
import '../styles/app.css'
import { Gallery } from './Gallery'

// The primitives page (primitives.html): development only, never built into the app.
applyPlatform(document, navigator)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
)
