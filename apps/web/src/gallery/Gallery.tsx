import { useState } from 'react'
import { Button } from '../ui/controls/Button'
import { FilterMenu } from '../ui/controls/FilterMenu'
import { InsetSection, Row } from '../ui/controls/InsetList'
import { SegmentedControl } from '../ui/controls/SegmentedControl'
import { Switch } from '../ui/controls/Switch'
import { TextField } from '../ui/controls/TextField'
import { TileIcon } from '../ui/TileIcon'
import { rowTint } from '../ui/colors'
import { ActionSheet } from '../ui/sheet/ActionSheet'
import { Alert } from '../ui/sheet/Alert'
import { Menu } from '../ui/sheet/Menu'
import { Sheet } from '../ui/sheet/Sheet'
import styles from './Gallery.module.css'

type Open = 'sheet' | 'alert' | 'actions' | null

/** Every primitive in ui/controls and ui/sheet, in the look of the device that opens the page. */
export function Gallery() {
  const [heartRate, setHeartRate] = useState(true)
  const [unit, setUnit] = useState<'metric' | 'imperial'>('metric')
  const [view, setView] = useState<'week' | 'month'>('week')
  const [focus, setFocus] = useState<'all' | 'endurance' | 'threshold'>('threshold')
  const [duration, setDuration] = useState<'any' | 'short' | 'long'>('any')
  const [tss, setTss] = useState<'any' | 'low' | 'high'>('any')
  const [open, setOpen] = useState<Open>(null)

  return (
    <main className={styles.page}>
      <header className="page-head">
        <p className="sub">ui/controls and ui/sheet</p>
        <h1>Primitives</h1>
      </header>

      <InsetSection header="Training" footer="Rows with a value, a switch and a segmented control, as in Profile.">
        <Row title="FTP" detail="250 W" leading={<TileIcon glyph="bolt" color={rowTint.power} />} href="#ftp" onSelect={(event) => event.preventDefault()} />
        <Row title="Weight" detail="72.5 kg" leading={<TileIcon glyph="weight" color={rowTint.weight} />} href="#weight" onSelect={(event) => event.preventDefault()} />
        <Row
          title="Save heart rate"
          leading={<TileIcon glyph="heart" color={rowTint.heartRate} />}
          trailing={<Switch label="Save heart rate" checked={heartRate} onChange={setHeartRate} />}
        />
        <Row
          title="Units"
          leading={<TileIcon glyph="ruler" color={rowTint.units} />}
          trailing={
            <SegmentedControl
              label="Units"
              segments={[
                { value: 'metric', label: 'Metric' },
                { value: 'imperial', label: 'Imperial' },
              ]}
              value={unit}
              onChange={setUnit}
            />
          }
        />
      </InsetSection>

      <InsetSection header="This week" footer="Swipe a workout to the left for Move and Delete.">
        {['Monday', 'Wednesday', 'Saturday'].map((day, index) => (
          <Row
            key={day}
            title={['2×20 Threshold', 'Endurance 90', 'Sweet Spot 3×12'][index]!}
            subtitle={`${day} · ${['1:10', '1:30', '1:04'][index]!}`}
            onSelect={() => undefined}
            actions={[
              { label: 'Move', onSelect: () => undefined },
              { label: 'Delete', destructive: true, onSelect: () => undefined },
            ]}
          />
        ))}
      </InsetSection>

      <section className={styles.block} aria-labelledby="segmented-title">
        <h2 id="segmented-title">Segmented control</h2>
        <SegmentedControl
          label="View"
          segments={[
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
          value={view}
          onChange={setView}
        />
      </section>

      <section className={styles.block} aria-labelledby="filters-title">
        <h2 id="filters-title">Filter menus</h2>
        <div className={styles.row}>
          <FilterMenu
            label="Focus"
            options={[
              { value: 'all', label: 'All' },
              { value: 'endurance', label: 'Endurance' },
              { value: 'threshold', label: 'Threshold' },
            ]}
            value={focus}
            onChange={setFocus}
          />
          <FilterMenu
            label="Duration"
            options={[
              { value: 'any', label: 'Any length' },
              { value: 'short', label: 'Under an hour' },
              { value: 'long', label: 'An hour or more' },
            ]}
            value={duration}
            onChange={setDuration}
          />
          <FilterMenu
            label="TSS"
            options={[
              { value: 'any', label: 'Any TSS' },
              { value: 'low', label: 'Under 60' },
              { value: 'high', label: '60 or more' },
            ]}
            value={tss}
            onChange={setTss}
          />
        </div>
      </section>

      <section className={styles.block} aria-labelledby="buttons-title">
        <h2 id="buttons-title">Buttons</h2>
        <div className={styles.row}>
          <Button>Save</Button>
          <Button variant="tinted">Edit a copy</Button>
          <Button variant="plain">Cancel</Button>
          <Button variant="destructive">Delete</Button>
        </div>
        <div className={styles.row}>
          <Button size="small">Add workout</Button>
          <Button variant="tinted" size="small">
            Move to…
          </Button>
          <Button variant="plain" size="small">
            Not now
          </Button>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="fields-title">
        <h2 id="fields-title">Text fields</h2>
        <TextField label="Name" placeholder="Their name" defaultValue="Anna" />
        <TextField label="Age (optional)" inputMode="numeric" defaultValue="9" problem="An age has to be between 13 and 100." />
      </section>

      <section className={styles.block} aria-labelledby="overlays-title">
        <h2 id="overlays-title">Sheets, alerts and menus</h2>
        <div className={styles.row}>
          <Button variant="tinted" size="small" onClick={() => setOpen('sheet')}>
            Open a sheet
          </Button>
          <Button variant="tinted" size="small" onClick={() => setOpen('alert')}>
            Open an alert
          </Button>
          <Button variant="tinted" size="small" onClick={() => setOpen('actions')}>
            Open an action sheet
          </Button>
          <Menu
            label="Workout"
            triggerClassName="btn btn-soft btn-small"
            items={[
              { label: 'Edit a copy', onSelect: () => undefined },
              { label: 'Add to Plan', onSelect: () => undefined },
              { label: 'Delete', destructive: true, onSelect: () => undefined },
            ]}
          >
            Open a menu
          </Menu>
        </div>
      </section>

      {open === 'sheet' && (
        <Sheet title="Add a workout" subtitle="Thursday 15 October" detents={['medium', 'large']} onClose={() => setOpen(null)}>
          <InsetSection>
            {['2×20 Threshold', 'Endurance 90', 'Sweet Spot 3×12', 'VO2 5×4', 'Recovery 45'].map((name) => (
              <Row key={name} title={name} subtitle="Curated" onSelect={() => setOpen(null)} />
            ))}
          </InsetSection>
        </Sheet>
      )}
      {open === 'alert' && (
        <Alert title="Delete this ride?" confirmLabel="Delete Ride" destructive onConfirm={() => setOpen(null)} onCancel={() => setOpen(null)}>
          <p>Sweet Spot 3×10 on Thu 24 Sep is removed from History on all your devices. This can’t be undone.</p>
        </Alert>
      )}
      {open === 'actions' && (
        <ActionSheet
          title="Monday’s workout"
          message="2×20 Threshold"
          actions={[
            { label: 'Move to…', onSelect: () => setOpen(null) },
            { label: 'Edit a copy', onSelect: () => setOpen(null) },
            { label: 'Delete', destructive: true, onSelect: () => setOpen(null) },
          ]}
          onCancel={() => setOpen(null)}
        />
      )}
    </main>
  )
}
