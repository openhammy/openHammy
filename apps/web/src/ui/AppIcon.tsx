import appIcon from '../assets/app-icon.png'

/** The app icon (a neutral placeholder until the real one is chosen). The logo beside the wordmark; decorative, because the name is always written next to it. */
export function AppIcon() {
  return <img className="app-icon" src={appIcon} alt="" width="30" height="30" />
}
