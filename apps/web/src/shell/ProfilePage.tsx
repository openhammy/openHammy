import { useAccountState } from '../app-context'
import type { Rider } from '@openhammy/domain'
import { AccountSection } from '../profile/AccountSection'
import { FigureTiles } from '../profile/FigureTiles'
import { FtpSection } from '../profile/FtpSection'
import { GoalsSection } from '../profile/GoalsSection'
import { HeartRateSection } from '../profile/HeartRateSection'
import { RidersSection } from '../profile/RidersSection'
import { StravaSection } from '../profile/StravaSection'
import { UnitsSection } from '../profile/UnitsSection'
import { WeightSection } from '../profile/WeightSection'
import { ProfileProvider, useProfileState } from '../profile/profile-context'
import '../styles/profile.css'

/**
 * Profile: the riding rider's details, FTP and zones, weight, goals, units and heart rate, then what the
 * household shares: riders, Strava (not set up yet), the household password, the data export and signing out.
 */
export function ProfilePage({ rider }: { rider: Rider }) {
  return (
    <ProfileProvider rider={rider}>
      <ProfileContent rider={rider} />
    </ProfileProvider>
  )
}

function ProfileContent({ rider }: { rider: Rider }) {
  const { status, error } = useProfileState()
  const { riders } = useAccountState()
  return (
    <>
      <header className="page-head">
        <p className="sub">{rider.name}</p>
        <h1>Profile</h1>
      </header>
      {status === 'loading' && <p className="muted" role="status">Loading {rider.name}’s details…</p>}
      {status === 'failed' && (
        <div className="card" role="alert">
          <h2>Couldn’t load {rider.name}’s details</h2>
          <p className="muted">{error}</p>
        </div>
      )}
      {status === 'loaded' && (
        <div className="profile-grid">
          <div className="profile-column">
            <FigureTiles />
            <FtpSection />
            <WeightSection />
            <GoalsSection />
            <UnitsSection riderName={rider.name} />
          </div>
          <div className="profile-column">
            <HeartRateSection riderName={rider.name} />
            <StravaSection riderName={rider.name} />
            <RidersSection />
            <AccountSection />
          </div>
        </div>
      )}
      {status !== 'loaded' && riders.length > 0 && (
        <div className="profile-grid">
          <div className="profile-column">
            <AccountSection />
          </div>
        </div>
      )}
    </>
  )
}
