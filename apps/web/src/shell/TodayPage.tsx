import './today.css'
import { type Rider, buildWeek, nextEntry, restDay, todayCard } from '@openhammy/domain'
import { usePlanView } from '../plan/usePlan'
import { TodayPhone, TodayPhoneMessage } from './TodayPhone'
import { TodayWide } from './TodayWide'
import { usePhone } from '../ui/useMediaQuery'

/**
 * Today for the rider riding now. On a phone the next ride is the page (TodayPhone). On a computer and an iPad the blue hero
 * leads with the next workout and the cards come under it (TodayWide): Coming up, Recent rides, the week's TSS and FTP.
 */
export function TodayPage({ rider, now }: { rider: Rider; now?: Date }) {
  const view = usePlanView(rider, now)
  const phone = usePhone()

  if (!phone) return <TodayWide rider={rider} view={view} />

  if (!view.ready) {
    const failed = view.state.status === 'failed' || view.catalogFailed
    return (
      <TodayPhoneMessage
        failed={failed}
        error={view.state.error}
        onRetry={() => {
          view.retryCatalog()
          view.reload()
        }}
      />
    )
  }
  const week = buildWeek(view.inputs, view.today)
  return (
    <TodayPhone
      card={todayCard(week, view.state.goals, view.catalog!)}
      rest={restDay(week, view.state.plan, view.state.deletedRides)}
      week={week}
      nextEntry={nextEntry(view.state.plan, view.today, view.state.deletedRides)}
      firstRide={view.state.rides.length === 0 && view.library.ftpWatts === null}
      view={view}
    />
  )
}
