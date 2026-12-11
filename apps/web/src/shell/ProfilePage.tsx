import { useAccountState, useStore } from '../app-context'
import { type Rider, currentFtp, currentWeight, defaultUnit, goalsSummary, initial, unitOf, unitTitle, weightText } from '@openhammy/domain'
import { BackButton } from '../nav/NavContext'
import { Toolbar, ToolbarButton } from '../nav/Toolbar'
import { AccountSection } from '../profile/AccountSection'
import { AiSection } from '../profile/AiSection'
import { BackupsSection } from '../profile/BackupsSection'
import { FigureTiles } from '../profile/FigureTiles'
import { FtpHistoryCard, FtpPendingCards, FtpSection } from '../profile/FtpSection'
import { GoalsSection } from '../profile/GoalsSection'
import { HammyLine } from '../profile/HammyLine'
import { HeartRateSection } from '../profile/HeartRateSection'
import { RidersSection } from '../profile/RidersSection'
import { IntervalsSection } from '../profile/IntervalsSection'
import { StravaSection } from '../profile/StravaSection'
import { AboutSection, LicencesSection } from '../profile/AboutSection'
import { DeviceSection } from '../profile/DeviceSection'
import { UnitsSection } from '../profile/UnitsSection'
import { UpdatesSection } from '../profile/UpdatesSection'
import { WeightSection } from '../profile/WeightSection'
import { ProfileProvider, useProfileState } from '../profile/profile-context'
import {
  type ProfilePageId,
  type SettingsSectionId,
  profilePageFor,
  profilePath,
  profileTabFor,
  settingsLicencesPath,
  settingsPath,
  settingsSectionFor,
  settingsSectionPath,
  settingsSections,
} from '../profile/routes'
import { useIntervalsState } from '../intervals/useIntervals'
import { useStravaState } from '../strava/useStrava'
import { useSystem } from '../system/useSystem'
import { useEffect, useState } from 'react'
import { followInApp } from '../history/links'
import { navigate, usePathname } from '../router'
import { rowTint } from '../ui/colors'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { type TileGlyph, TileIcon } from '../ui/TileIcon'
import { compactQuery, useDesktop, useMediaQuery, usePhone } from '../ui/useMediaQuery'
import '../styles/profile.css'

/**
 * Profile: the riding rider's details, FTP and zones, weight, goals, units and heart rate, then what the
 * household shares: riders, Strava, the household password, backups and the export, update notices and signing out.
 *
 * On a computer Profile has two tabs in its bar, each the same page: a list of its sections beside one vertical
 * list of grouped cards with their coloured tiles. Training has the figures, FTP and zones, weight and the goals;
 * Settings has everything else as rows of a label and its control. On an iPad in landscape every section is on the page, in one column. On a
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
  const desktop = useDesktop()
  const pushed = profilePageFor(usePathname())
  if (compact) {
    return <div className="profile-stack">{pushed === null ? <PhoneProfile rider={rider} /> : <PushedScreen page={pushed} rider={rider} />}</div>
  }
  return desktop ? <DesktopProfile rider={rider} /> : <WideProfile rider={rider} />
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

/** The tile each section of Settings has in the list beside it: the one it wears on its card, and on a phone's row. */
const sectionTiles: Record<SettingsSectionId, { glyph: TileGlyph; color: string }> = {
  riders: { glyph: 'people', color: rowTint.riders },
  units: { glyph: 'ruler', color: rowTint.units },
  'heart-rate': { glyph: 'heart', color: rowTint.heartRate },
  strava: { glyph: 'link', color: rowTint.strava },
  intervals: { glyph: 'link', color: rowTint.intervals },
  ai: { glyph: 'bolt', color: rowTint.pro },
  backups: { glyph: 'shield', color: rowTint.privacy },
  updates: { glyph: 'bolt', color: rowTint.pro },
  device: { glyph: 'gauge', color: rowTint.power },
  about: { glyph: 'star', color: rowTint.units },
  household: { glyph: 'person', color: rowTint.account },
}

/** Training's sections in the order its list shows them, each with the tile its card wears. */
const trainingSections = [
  { id: 'ftp', title: 'FTP and zones', tile: { glyph: 'bolt', color: rowTint.power } },
  { id: 'weight', title: 'Weight', tile: { glyph: 'weight', color: rowTint.weight } },
  { id: 'goals', title: 'Goals', tile: { glyph: 'target', color: rowTint.goal } },
] as const satisfies readonly { id: string; title: string; tile: { glyph: TileGlyph; color: string } }[]

type TrainingSectionId = (typeof trainingSections)[number]['id']

/** The list of a tab's sections beside them, each with its coloured tile: Settings' and Training's are this one. */
function SectionNav({
  label,
  title,
  items,
  current,
  onChoose,
}: {
  label: string
  title: string
  items: readonly { id: string; title: string; href: string; tile: { glyph: TileGlyph; color: string } }[]
  current: string
  onChoose: (id: string, href: string) => void
}) {
  return (
    <nav className="settings-nav" aria-label={label}>
      <h2>{title}</h2>
      {items.map((item) => (
        <a
          key={item.id}
          href={item.href}
          aria-current={current === item.id ? 'true' : undefined}
          onClick={(event) => followInApp(event, item.href, () => onChoose(item.id, item.href))}
        >
          <TileIcon glyph={item.tile.glyph} color={item.tile.color} size={22} />
          {item.title}
        </a>
      ))}
    </nav>
  )
}

/** The screens a phone pushes for Training's sections: a link made on a phone opens the same section here. */
const trainingPages: Readonly<Record<string, TrainingSectionId>> = { ftp: 'ftp', weight: 'weight', goals: 'goals' }

function trainingSectionFor(path: string): TrainingSectionId | null {
  const page = profilePageFor(path)
  return page === null ? null : (trainingPages[page] ?? null)
}

function reveal(id: string) {
  document.getElementById(`settings-${id}`)?.scrollIntoView?.({ block: 'start' })
}

/** One section of a tab's list: where its link and an address bring it into view, under the bar. */
function Part({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div id={`settings-${id}`} className="settings-section">
      {children}
    </div>
  )
}

/** Profile on a computer: Training and Settings as tabs in the page's bar. The tab, and the section of Settings, are in the address. */
function DesktopProfile({ rider }: { rider: Rider }) {
  const { status } = useProfileState()
  const notice = useDetailsNotice(rider)
  const path = usePathname()
  const tab = profileTabFor(path)
  const section = settingsSectionFor(path)
  const training = trainingSectionFor(path)
  // Training's list marks the section last chosen; the first until one is.
  const [chosen, setChosen] = useState<TrainingSectionId | null>(null)
  const loaded = status === 'loaded'

  // A section's link, or an address that names one, brings it into view under the bar.
  useEffect(() => {
    if (section !== null) reveal(section)
  }, [section, loaded])
  useEffect(() => {
    if (training !== null) {
      setChosen(training)
      if (loaded) reveal(training)
    }
  }, [training, loaded])

  const tabs = [
    { id: 'training', title: 'Training', href: '/profile' },
    { id: 'settings', title: 'Settings', href: settingsPath },
  ] as const

  return (
    <>
      <header className="page-head profile-bar">
        <h1>Profile</h1>
        <nav className="bar-tabs" aria-label="Profile">
          {tabs.map((item) => (
            <a
              key={item.id}
              href={item.href}
              aria-current={item.id === tab ? 'page' : undefined}
              onClick={(event) =>
                followInApp(event, item.href, (to) => {
                  navigate(to)
                  if (window.scrollY > 0) window.scrollTo(0, 0)
                })
              }
            >
              {item.title}
            </a>
          ))}
        </nav>
        <span className="bar-rider" data-testid="profile-rider">
          <span className="avatar" aria-hidden="true">
            {initial(rider.name)}
          </span>
          {rider.name}
        </span>
      </header>
      {tab === 'training' ? (
        <div className="settings-layout">
          <SectionNav
            label="Training sections"
            title="Training"
            items={trainingSections.map((item) => ({ ...item, href: profilePath(item.id) }))}
            current={chosen ?? trainingSections[0].id}
            onChoose={(id) => {
              setChosen(id as TrainingSectionId)
              reveal(id)
            }}
          />
          <div className="settings-column">
            {notice}
            {loaded && (
              <>
                <FigureTiles />
                <Part id="ftp">
                  <FtpSection />
                </Part>
                <Part id="weight">
                  <WeightSection />
                </Part>
                <Part id="goals">
                  <GoalsSection />
                </Part>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="settings-layout">
          <SectionNav
            label="Settings sections"
            title="Settings"
            items={settingsSections.map((item) => ({ ...item, href: settingsSectionPath(item.id), tile: sectionTiles[item.id] }))}
            current={section ?? settingsSections[0].id}
            onChoose={(id, href) => {
              navigate(href, { replace: true })
              reveal(id)
            }}
          />
          <div className="settings-column">
            <Part id="riders">
              <RidersSection />
            </Part>
            {!loaded && notice}
            {loaded && (
              <Part id="units">
                <UnitsSection riderName={rider.name} />
              </Part>
            )}
            {loaded && (
              <Part id="heart-rate">
                <HeartRateSection riderName={rider.name} />
              </Part>
            )}
            {loaded && (
              <Part id="strava">
                <StravaSection rider={rider} />
              </Part>
            )}
            {loaded && (
              <Part id="intervals">
                <IntervalsSection rider={rider} />
              </Part>
            )}
            <Part id="ai">
              <AiSection />
            </Part>
            <Part id="backups">
              <BackupsSection />
            </Part>
            <Part id="updates">
              <UpdatesSection />
            </Part>
            <Part id="device">
              <DeviceSection />
            </Part>
            <Part id="about">
              <AboutSection licencesHref={settingsLicencesPath} closeHref={settingsSectionPath('about')} />
            </Part>
            <Part id="household">
              <AccountSection />
            </Part>
          </div>
        </div>
      )}
      <HammyLine />
    </>
  )
}

/**
 * Profile on an iPad in landscape: one page in one column, the figures, FTP, weight and goals first, then the
 * settings in the order the desktop's Settings list has them, each a card with its coloured tile.
 */
function WideProfile({ rider }: { rider: Rider }) {
  const { status } = useProfileState()
  const { riders } = useAccountState()
  const notice = useDetailsNotice(rider)
  const loaded = status === 'loaded'
  return (
    <>
      <header className="page-head">
        <h1>Profile</h1>
      </header>
      {notice}
      {(loaded || riders.length > 0) && (
        <div className="profile-grid">
          {loaded && (
            <>
              <FigureTiles />
              <FtpSection />
              <WeightSection />
              <GoalsSection />
            </>
          )}
          <RidersSection />
          {loaded && <UnitsSection riderName={rider.name} />}
          {loaded && <HeartRateSection riderName={rider.name} />}
          {loaded && <StravaSection rider={rider} />}
          {loaded && <IntervalsSection rider={rider} />}
          <AiSection />
          <BackupsSection />
          <UpdatesSection />
          <DeviceSection />
          <AboutSection licencesHref={settingsLicencesPath} closeHref={settingsSectionPath('about')} />
          <AccountSection />
        </div>
      )}
      <HammyLine />
    </>
  )
}

function PhoneProfile({ rider }: { rider: Rider }) {
  const store = useStore()
  const { riders } = useAccountState()
  const { status, details, ftp } = useProfileState()
  const phone = usePhone()
  const notice = useDetailsNotice(rider)
  const { state: stravaState } = useStravaState(rider.id)
  const stravaDetail =
    stravaState.status !== 'loaded' ? undefined : stravaState.value.status.connected ? 'Connected' : stravaState.value.app.configured ? 'Not connected' : 'Set up'
  const { state: intervalsState } = useIntervalsState(rider.id)
  const intervalsDetail = intervalsState.status !== 'loaded' ? undefined : intervalsState.value.status.connected ? 'Connected' : 'Not connected'
  const { state: systemState } = useSystem()
  const system = systemState.status === 'loaded' ? systemState.value : null
  const open = (page: ProfilePageId) => (event: React.MouseEvent) => {
    event.preventDefault()
    navigate(profilePath(page))
  }

  const ftpWatts = currentFtp(ftp)?.watts ?? null
  const weight = currentWeight(details)
  const unit = unitOf(details, defaultUnit())
  const unitsRow = (
    <Row title="Units" detail={unitTitle(unit)} leading={<TileIcon glyph="ruler" color={rowTint.units} />} href={profilePath('units')} onSelect={open('units')} />
  )
  const goalsRow = (
    <Row
      title="Goals"
      detail={<span data-testid="goals-summary">{goalsSummary(details.goals)}</span>}
      leading={<TileIcon glyph="target" color={rowTint.goal} />}
      href={profilePath('goals')}
      onSelect={open('goals')}
    />
  )
  const stravaRow = (
    <Row
      title="Strava"
      detail={<span data-testid="strava-row-status">{stravaDetail}</span>}
      leading={<TileIcon glyph="link" color={rowTint.strava} />}
      href={profilePath('strava')}
      onSelect={open('strava')}
    />
  )

  const intervalsRow = (
    <Row
      title="intervals.icu"
      detail={<span data-testid="intervals-row-status">{intervalsDetail}</span>}
      leading={<TileIcon glyph="link" color={rowTint.intervals} />}
      href={profilePath('intervals')}
      onSelect={open('intervals')}
    />
  )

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
          {phone ? (
            <>
              {/* Hammy's Profile: the FTP history, the heart rate switch and a row each for what is entered elsewhere. */}
              <FtpPendingCards />
              <FtpHistoryCard />
              <HeartRateSection riderName={rider.name} />
              <InsetSection header="Training" footer="Goals pick which collections and workouts Today and the Library suggest. They never change your Plan.">
                <Row
                  title="FTP and zones"
                  detail={<span data-testid="ftp-row-value">{ftpWatts === null ? 'Not entered' : `${ftpWatts} W`}</span>}
                  leading={<TileIcon glyph="bolt" color={rowTint.power} />}
                  href={profilePath('ftp')}
                  onSelect={open('ftp')}
                />
                <Row
                  title="Weight"
                  detail={<span data-testid="weight-row-value">{weight === null ? 'Not entered' : weightText(unit, weight.kilograms)}</span>}
                  leading={<TileIcon glyph="weight" color={rowTint.weight} />}
                  href={profilePath('weight')}
                  onSelect={open('weight')}
                />
                {goalsRow}
                {unitsRow}
              </InsetSection>
              <InsetSection header={`Sync ${rider.name}’s rides`}>
                {stravaRow}
                {intervalsRow}
              </InsetSection>
            </>
          ) : (
            <>
              <FtpSection />
              <WeightSection />
              <HeartRateSection riderName={rider.name} />
              <InsetSection header={`${rider.name}’s settings`}>
                {unitsRow}
                {goalsRow}
                {stravaRow}
                {intervalsRow}
              </InsetSection>
            </>
          )}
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
        <Row title="AI connection" leading={<TileIcon glyph="bolt" color={rowTint.pro} />} href={profilePath('ai')} onSelect={open('ai')} />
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
      <DeviceSection />
      <InsetSection>
        <Row
          title="About openHammy"
          detail={system === null ? undefined : <span data-testid="about-row-version">{system.version}</span>}
          leading={<TileIcon glyph="star" color={rowTint.units} />}
          href={profilePath('about')}
          onSelect={open('about')}
        />
      </InsetSection>
      <InsetSection>
        <Row title="Sign out" destructive onSelect={() => void store.signOut()} />
      </InsetSection>
      <HammyLine />
    </>
  )
}

/** One pushed screen: Back to Profile in the top bar (to About from Licences), and the section it opens. */
function PushedScreen({ page, rider }: { page: ProfilePageId; rider: Rider }) {
  const { status } = useProfileState()
  const notice = useDetailsNotice(rider)
  const needsDetails = page === 'units' || page === 'goals' || page === 'ftp' || page === 'weight'
  return (
    <>
      {page === 'licences' ? <BackButton to={profilePath('about')}>About</BackButton> : <BackButton to="/profile">Profile</BackButton>}
      {/* The section's own title is the heading of the screen; the page's stays for the outline. */}
      <h1 className="sr-only">Profile</h1>
      {page === 'riders' && <RidersSection />}
      {page === 'account' && <AccountSection />}
      {page === 'ai' && <AiSection />}
      {page === 'backups' && <BackupsSection />}
      {page === 'updates' && <UpdatesSection />}
      {page === 'about' && <AboutSection licencesHref={profilePath('licences')} />}
      {page === 'licences' && <LicencesSection />}
      {page === 'strava' && <StravaSection rider={rider} />}
      {page === 'intervals' && <IntervalsSection rider={rider} />}
      {needsDetails && status !== 'loaded' && notice}
      {page === 'units' && status === 'loaded' && <UnitsSection riderName={rider.name} />}
      {page === 'goals' && status === 'loaded' && <GoalsSection />}
      {page === 'ftp' && status === 'loaded' && <FtpSection />}
      {page === 'weight' && status === 'loaded' && <WeightSection />}
    </>
  )
}
