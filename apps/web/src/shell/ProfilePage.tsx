import { useAccountState, useStore } from '../app-context'
import { type Rider, defaultUnit, goalsSummary, initial, unitOf, unitTitle } from '@openhammy/domain'
import { BackButton } from '../nav/NavContext'
import { Toolbar, ToolbarButton } from '../nav/Toolbar'
import { AccountSection } from '../profile/AccountSection'
import { BackupsSection } from '../profile/BackupsSection'
import { FigureTiles } from '../profile/FigureTiles'
import { FtpSection } from '../profile/FtpSection'
import { GoalsSection } from '../profile/GoalsSection'
import { HammyLine } from '../profile/HammyLine'
import { HeartRateSection } from '../profile/HeartRateSection'
import { RidersSection } from '../profile/RidersSection'
import { StravaSection } from '../profile/StravaSection'
import { UnitsSection } from '../profile/UnitsSection'
import { UpdatesSection } from '../profile/UpdatesSection'
import { WeightSection } from '../profile/WeightSection'
import { ProfileProvider, useProfileState } from '../profile/profile-context'
import { type ProfilePageId, profilePageFor, profilePath } from '../profile/routes'
import { useStravaState } from '../strava/useStrava'
import { useSystem } from '../system/useSystem'
import { navigate, usePathname } from '../router'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { TileIcon } from '../ui/TileIcon'
import { compactQuery, useMediaQuery } from '../ui/useMediaQuery'
import '../styles/profile.css'

/**
 * Profile: the riding rider's details, FTP and zones, weight, goals, units and heart rate, then what the
 * household shares: riders, Strava, the household password, backups and the export, update notices and signing out.
 *
 * At regular widths (a computer, an iPad in landscape) every section is on the page, in two columns. On a
 * phone, or an iPad in portrait, Profile is Hammy's: a large title with ⚙, the rider card, the figures,
 * FTP, weight and heart rate, then grouped settings rows that push a screen each for riders, units, goals,
 * Strava and the household account, with Sign out at the foot.
 */
export function ProfilePage({ rider }: { rider: Rider }) {
  return (
    <ProfileProvider rider={rider}>
      <ProfileContent rider={rider} />
    </ProfileProvider>
  )
}

function ProfileContent({ rider }: { rider: Rider }) {
  const compact = useMediaQuery(compactQuery)
  const pushed = profilePageFor(usePathname())
  if (compact) {
    return <div className="profile-stack">{pushed === null ? <PhoneProfile rider={rider} /> : <PushedScreen page={pushed} rider={rider} />}</div>
  }
  return <WideProfile rider={rider} />
}

/** What Profile shows while the rider's details load, or when they can't: in place of the sections that need them. */
function useDetailsNotice(rider: Rider): React.ReactNode {
  const { status, error } = useProfileState()
  if (status === 'loading') {
    return (
      <p className="muted" role="status">
        Loading {rider.name}’s details…
      </p>
    )
  }
  if (status === 'failed') {
    return (
      <div className="card" role="alert">
        <h2>Couldn’t load {rider.name}’s details</h2>
        <p className="muted">{error}</p>
      </div>
    )
  }
  return null
}

function WideProfile({ rider }: { rider: Rider }) {
  const { status } = useProfileState()
  const { riders } = useAccountState()
  const notice = useDetailsNotice(rider)
  return (
    <>
      <header className="page-head">
        <h1>Profile</h1>
      </header>
      {notice}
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
            <StravaSection rider={rider} />
            <RidersSection />
            <AccountSection />
            <BackupsSection />
            <UpdatesSection />
          </div>
        </div>
      )}
      {status !== 'loaded' && riders.length > 0 && (
        <div className="profile-grid">
          <div className="profile-column">
            <AccountSection />
            <BackupsSection />
            <UpdatesSection />
          </div>
        </div>
      )}
      <HammyLine />
    </>
  )
}

function PhoneProfile({ rider }: { rider: Rider }) {
  const store = useStore()
  const { riders } = useAccountState()
  const { status, details } = useProfileState()
  const notice = useDetailsNotice(rider)
  const { state: stravaState } = useStravaState(rider.id)
  const stravaDetail =
    stravaState.status !== 'loaded' ? undefined : stravaState.value.status.connected ? 'Connected' : stravaState.value.app.configured ? 'Not connected' : 'Set up'
  const { state: systemState } = useSystem()
  const system = systemState.status === 'loaded' ? systemState.value : null
  const open = (page: ProfilePageId) => (event: React.MouseEvent) => {
    event.preventDefault()
    navigate(profilePath(page))
  }

  return (
    <>
      <header className="page-head profile-head">
        <h1>Profile</h1>
        <Toolbar>
          <ToolbarButton icon="settings" label="Account" onClick={() => navigate(profilePath('account'))} />
        </Toolbar>
      </header>

      <section className="rider-card" aria-label="Rider">
        <span className="avatar large" aria-hidden="true">
          {initial(rider.name)}
        </span>
        <div className="rider-card-text">
          <b>{rider.name}</b>
          <span>Riding now</span>
        </div>
        {riders.length > 1 ? (
          <button type="button" className="btn btn-soft btn-small" onClick={() => store.requestSwitch()}>
            Switch rider
          </button>
        ) : (
          <a className="btn btn-soft btn-small" href={profilePath('riders')} onClick={open('riders')}>
            Add rider
          </a>
        )}
      </section>

      {notice}
      {status === 'loaded' && (
        <>
          <FigureTiles />
          <FtpSection />
          <WeightSection />
          <HeartRateSection riderName={rider.name} />
          <InsetSection header={`${rider.name}’s settings`}>
            <Row
              title="Units"
              detail={unitTitle(unitOf(details, defaultUnit()))}
              leading={<TileIcon glyph="ruler" color={rowTint.units} />}
              href={profilePath('units')}
              onSelect={open('units')}
            />
            <Row
              title="Goals"
              detail={<span data-testid="goals-summary">{goalsSummary(details.goals)}</span>}
              leading={<TileIcon glyph="target" color={rowTint.goal} />}
              href={profilePath('goals')}
              onSelect={open('goals')}
            />
            <Row
              title="Strava"
              detail={<span data-testid="strava-row-status">{stravaDetail}</span>}
              leading={<TileIcon glyph="link" color={rowTint.strava} />}
              href={profilePath('strava')}
              onSelect={open('strava')}
            />
          </InsetSection>
        </>
      )}
      <InsetSection header="Household">
        <Row
          title="Riders"
          detail={`${riders.length} ${riders.length === 1 ? 'rider' : 'riders'}`}
          leading={<TileIcon glyph="people" color={rowTint.riders} />}
          href={profilePath('riders')}
          onSelect={open('riders')}
        />
        <Row
          title="Household account"
          leading={<TileIcon glyph="person" color={rowTint.account} />}
          href={profilePath('account')}
          onSelect={open('account')}
        />
        <Row
          title="Backups"
          detail={system === null ? undefined : system.backups.enabled ? 'Nightly' : 'Off'}
          leading={<TileIcon glyph="shield" color={rowTint.privacy} />}
          href={profilePath('backups')}
          onSelect={open('backups')}
        />
        <Row
          title="Updates"
          detail={system?.update.available === true ? <span data-testid="updates-row-status">{system.update.latestVersion} available</span> : undefined}
          leading={<TileIcon glyph="bolt" color={rowTint.pro} />}
          href={profilePath('updates')}
          onSelect={open('updates')}
        />
      </InsetSection>
      <InsetSection>
        <Row title="Sign out" destructive onSelect={() => void store.signOut()} />
      </InsetSection>
      <HammyLine />
    </>
  )
}

/** One pushed screen: Back to Profile in the top bar, and the section it opens. */
function PushedScreen({ page, rider }: { page: ProfilePageId; rider: Rider }) {
  const { status } = useProfileState()
  const notice = useDetailsNotice(rider)
  const needsDetails = page === 'units' || page === 'goals'
  return (
    <>
      <BackButton to="/profile">Profile</BackButton>
      {/* The section's own title is the heading of the screen; the page's stays for the outline. */}
      <h1 className="sr-only">Profile</h1>
      {page === 'riders' && <RidersSection />}
      {page === 'account' && <AccountSection />}
      {page === 'backups' && <BackupsSection />}
      {page === 'updates' && <UpdatesSection />}
      {page === 'strava' && <StravaSection rider={rider} />}
      {needsDetails && status !== 'loaded' && notice}
      {page === 'units' && status === 'loaded' && <UnitsSection riderName={rider.name} />}
      {page === 'goals' && status === 'loaded' && <GoalsSection />}
    </>
  )
}
