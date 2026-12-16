'use client';
// Field Service LIVE's work order screen pieces for the FAJ tech portal (Fred,
// 2026-10-18: FAJ techs get the Field Service tech screens on FAJ's own data).
// Ported from FieldService.app app/components/operations.js (WorkSections,
// NextAction) and field.js (StageAction). The stage buttons send FAJ's own day
// taps (DayActions) through the outbox, so they work with no signal. Styles
// live in app/tech/fs.css under fs- names.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { buildDayLogs, dayState, lastPlace, legLabel, onSiteMs, TRIPS, type DayEvent, type DayLog, type Origin, type Trip } from '@/lib/project-day';
import { FS_STAGE_NAME, type FsStage } from '@/lib/fs-stage';
import { formatDuration, type OdometerReading } from '@/lib/wf';
import { dayMiles, driveMiles, driveMilesText, legKey, type DriveMiles } from '@/lib/tech-miles';
import { groupLabel } from '@/lib/hours-look';
import { weekStartOf } from '@/lib/week-view';
import type { DayActions } from './ProjectDay';
import { FsChip, FsIcon } from './FsUi';

const TZ = 'America/New_York';
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });

export type FsSection = 'overview' | 'documents' | 'evidence' | 'time' | 'expenses' | 'messages';
export const FS_SECTIONS: [FsSection, string][] = [
  ['overview', 'Overview'],
  ['documents', 'Documents'],
  ['evidence', 'Photos & questions'],
  ['time', 'Time & travel'],
  ['expenses', 'Expenses'],
  ['messages', 'Messages'],
];

/**
 * The work order's tabs. Only the open tab is rendered, so a closed tab doesn't load or mark anything read.
 * A panel left null has no tab: the job didn't ask for it (lib/capture.ts).
 */
export function FsWorkSections({ active, onChange, panels }: {
  active: FsSection; onChange: (s: FsSection) => void; panels: Record<FsSection, ReactNode | null>;
}) {
  const sections = FS_SECTIONS.filter(([id]) => panels[id] != null);
  const move = (e: KeyboardEvent, index: number) => {
    const n = sections.length;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1
      : e.key === 'ArrowRight' ? (index + 1) % n : e.key === 'ArrowLeft' ? (index + n - 1) % n : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(sections[next][0]);
    document.getElementById(`fs-section-tab-${sections[next][0]}`)?.focus();
  };
  return (
    <div className="fs-work-sections">
      <div className="fs-work-section-tabs" role="tablist" aria-label="Work order sections">
        {sections.map(([id, label], index) => (
          <button key={id} id={`fs-section-tab-${id}`} type="button" role="tab" aria-controls={`fs-section-panel-${id}`}
            aria-selected={active === id} tabIndex={active === id ? 0 : -1} onClick={() => onChange(id)} onKeyDown={(e) => move(e, index)}>
            {label}
          </button>
        ))}
      </div>
      {sections.map(([id]) => (
        <section key={id} role="tabpanel" id={`fs-section-panel-${id}`} aria-labelledby={`fs-section-tab-${id}`} hidden={active !== id} tabIndex={0}>
          {active === id && panels[id]}
        </section>
      ))}
    </div>
  );
}

export function FsNextAction({ text, onContinue }: { text: string; onContinue: () => void }) {
  return (
    <div className="fs-next-action">
      <span><small>YOUR NEXT STEP</small><b>{text}</b></span>
      <button type="button" className="fs-btn fs-btn-secondary" onClick={onContinue}>
        Continue <FsIcon name="arrow" size={16} />
      </button>
    </div>
  );
}

/** Re-render every 20 seconds so the timers move. */
function useTick(ms = 20_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const FROM: { key: Origin; label: string }[] = [
  { key: 'home', label: 'Home' },
  { key: 'hotel', label: 'Hotel' },
  { key: 'other', label: 'Somewhere else' },
];
const ARRIVE: Record<string, string> = {
  site: 'Arrive on site', next_site: 'Arrive at the next site', hotel: 'Arrive at the hotel', home: 'Arrive home',
  fuel: 'Arrive at the fuel stop', materials: 'Arrive at the vendor',
};

/**
 * The one thing to do next, in Field Service's words, sending FAJ's day taps.
 * Every drive is its own leg with its own miles: home → hotel, hotel → site,
 * site → hotel, and the hotel → home on the last day (Fred, 2026-10-18).
 * Stopped work is resolved from the problem bar above it (SiteAccessBar).
 */
export function FsStageAction({ stage, events, busy, enabled, afterWork = false, on, onReceipt, jobDetails, travel: asksTravel = true }: {
  stage: FsStage;
  /** The tech's own taps on this job (job.myDay). */
  events: DayEvent[];
  busy: boolean;
  /** The job is accepted and still open. Driving home and lunch still work after Work done. */
  enabled: boolean;
  /**
   * The site is finished (Work done) but the trip isn't: the tech can still clock in and
   * drive to the hotel or home, another day too, without reopening the work.
   */
  afterWork?: boolean;
  on: DayActions;
  /** Gas, a meal or the hotel, on the road or on site. */
  onReceipt?: () => void;
  /** The job summary sits directly below check-in and above expenses. */
  jobDetails?: ReactNode;
  /** The job asks for each drive (lib/capture.ts). Without it the tech just arrives on site. */
  travel?: boolean;
}) {
  const now = useTick();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [from, setFrom] = useState<Origin>('home');
  const st = dayState(events, now, TZ);
  // After Work done only the drive back is left: to the hotel or home.
  const homeward = !enabled && afterWork;
  const trips = homeward ? TRIPS.filter((t) => t.key === 'hotel' || t.key === 'home') : TRIPS;
  const picked: Trip = trip && trips.some((t) => t.key === trip) ? trip : homeward ? 'home' : stage === 'offsite' ? 'hotel' : 'site';
  // The first drive on a job: nothing says where they're leaving from, so ask.
  const askFrom = stage === 'clocked' && picked !== 'between' && lastPlace(events, now, TZ) === null;
  const off = !enabled || busy;
  // Clocking in and the drive back stay open after Work done.
  const offTrip = (!enabled && !afterWork) || busy;
  const since = 'since' in st ? st.since : null;
  const line = stage === 'onsite' || stage === 'lunch' ? `On site ${formatDuration(onSiteMs(st, now))}${'lunchMs' in st && st.lunchMs ? ` · lunch ${formatDuration(st.lunchMs)}` : ''}`
    : since && stage !== 'done' ? `Since ${timeOf(since)}` : null;
  const travel = (
    <form className="fs-card fs-form" onSubmit={(e) => { e.preventDefault(); setTrip(null); on.startTrip(picked, askFrom ? from : undefined); }}>
      <h3>{stage === 'offsite' ? 'Where to now?' : 'Start travel'}</h3>
      {askFrom && (
        <label>
          Leaving from
          <select value={from} onChange={(e) => setFrom(e.target.value as Origin)} disabled={offTrip}>
            {FROM.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
      )}
      <label>
        Travel to
        <select value={picked} onChange={(e) => setTrip(e.target.value as Trip)} disabled={stage === 'clocked' ? offTrip : busy}>
          {trips.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </label>
      <button className="fs-btn fs-btn-primary" disabled={stage === 'clocked' ? offTrip : busy}>
        <FsIcon name="travel" size={18} /> {picked === 'site' ? 'Start travel to site' : 'Start travel'}
      </button>
      {stage === 'clocked' && !homeward && (
        <button type="button" className="fs-text-button" disabled={off} onClick={on.startJob}>Already on site? Confirm arrival</button>
      )}
    </form>
  );
  // Check in (components/wf/CheckIn.tsx) asks the drive, the starting mileage and the office's items in one go.
  const checkIn = on.checkIn && (
    <div className="fs-card fs-form">
      <h3>{stage === 'offsite' ? 'Where to now?' : stage === 'clocked' ? 'Where are you driving?' : 'Check in'}</h3>
      <p className="fs-muted">Pick the drive (Home → Hotel, Hotel → Site…), then take the photo of the starting mileage.</p>
      <button type="button" className="fs-btn fs-btn-primary" disabled={offTrip} onClick={on.checkIn}>
        <FsIcon name="travel" size={18} /> {stage === 'offsite' || stage === 'clocked' ? 'Check in for the next drive' : 'Check in'}
      </button>
      {stage === 'clocked' && !homeward && (
        <button type="button" className="fs-text-button" disabled={off} onClick={on.startJob}>Already on site? Confirm arrival</button>
      )}
    </div>
  );
  let action: ReactNode = null;
  switch (stage) {
    case 'ready':
      action = on.checkIn
        ? <button type="button" className="fs-btn fs-btn-primary fs-btn-big" disabled={offTrip} onClick={on.checkIn}><FsIcon name="clock" /> Check in</button>
        : <button type="button" className="fs-btn fs-btn-primary fs-btn-big" disabled={offTrip} onClick={on.clockIn}><FsIcon name="clock" /> Clock in</button>;
      break;
    case 'clocked':
    case 'offsite':
      action = asksTravel ? (checkIn || travel) : (
        <div className="fs-card fs-form">
          <h3>{stage === 'offsite' ? 'Off site' : 'Arrive on site'}</h3>
          <p className="fs-muted">
            {stage === 'offsite' ? 'Back on site later today? Tap below when you get there.' : 'Tap when you get to the site. Your time on site starts then.'}
          </p>
          <button type="button" className="fs-btn fs-btn-primary" disabled={off} onClick={on.startJob}>
            {stage === 'offsite' ? 'Back on site' : 'Confirm arrival'}
          </button>
        </div>
      );
      break;
    case 'outbound':
    case 'returning': {
      // Arriving on site starts the job; anywhere else ends the drive (and at
      // the hotel or home, signs out for the day).
      const dest = st.stage === 'travel' ? st.dest : 'site';
      action = (
        <div className="fs-card fs-form">
          <h3>{ARRIVE[dest]}</h3>
          <p className="fs-muted">
            Your miles for this drive are worked out from your location when you tap.
            {dest === 'hotel' || dest === 'home' ? ' This signs you out for the day.' : ''}
          </p>
          <button type="button" className="fs-btn fs-btn-primary" disabled={dest === 'site' ? off : busy}
            onClick={dest === 'site' ? on.startJob : on.arrived}>Confirm arrival</button>
        </div>
      );
      break;
    }
    case 'onsite':
      // No lunch button: lunch stays on the clock (Fred, 2026-10-21). A meal receipt is below.
      action = (
        <div className="fs-stack">
          <div className="fs-card fs-form">
            <h3>Finish on site</h3>
            <p className="fs-muted">Send today&apos;s report when you&apos;re coming back, or finish the site.</p>
            <button type="button" className="fs-btn fs-btn-primary" disabled={busy} onClick={on.offSite}>Off site</button>
          </div>
        </div>
      );
      break;
    case 'lunch':
      // Only a lunch started before lunch buttons were taken away (2026-10-21).
      action = <button type="button" className="fs-btn fs-btn-primary fs-btn-big" disabled={busy} onClick={() => on.lunch(false)}>Back from lunch</button>;
      break;
    case 'stopped':
      // Sent home with the problem still open: Off site is still there, without saying it's fixed.
      action = (
        <div className="fs-stack">
          <div className="fs-card fs-stop">
            <b>Work stopped</b>
            <p>Your project manager has been told. Tap the button above when you&apos;re back to work, or Off site if you have to leave.</p>
          </div>
          <button type="button" className="fs-btn fs-btn-secondary" disabled={busy} onClick={on.offSite}>Off site</button>
        </div>
      );
      break;
    case 'done':
      // Signed out at the hotel, and still driving on today (the hotel to the site).
      action = (
        <div className="fs-card fs-form">
          <h3>Signed out for the day</h3>
          <p className="fs-muted">Heading out again? {on.checkIn ? 'Check in for the drive.' : 'Clock in, then start the drive.'}</p>
          <button type="button" className="fs-btn fs-btn-secondary" disabled={offTrip} onClick={on.checkIn ?? on.clockIn}>
            <FsIcon name="clock" size={18} /> {on.checkIn ? 'Check in again' : 'Clock in again'}
          </button>
        </div>
      );
      break;
  }
  return (
    <div className="fs-stack">
      <div className="fs-stage-line">
        <FsChip tone={stage === 'stopped' ? 'red' : stage === 'ready' || stage === 'done' ? 'grey' : 'green'} dot={stage !== 'ready' && stage !== 'done'}>
          {FS_STAGE_NAME[stage]}
        </FsChip>
        {line && <span>{line}</span>}
      </div>
      {action}
      {busy && <p className="fs-muted">Getting your location…</p>}
      {jobDetails}
      {onReceipt && stage !== 'stopped' && (
        <button type="button" className="fs-text-button" onClick={onReceipt}>
          <FsIcon name="receipt" size={16} /> Add a receipt (gas, meal, hotel)
        </button>
      )}
    </div>
  );
}

/**
 * Time & travel: each day's clock in, drives and time on site, newest day first, under its week
 * (Sunday to Saturday, like the bill) and the week's totals. A drive's miles are its odometer
 * photos' (`readings`, the tech's own) when it has both, else the GPS's. `added`: the miles the
 * tech added by hand, by day (Receipt → Mileage), on top, and in the week's total.
 */
export function FsDayLog({ events, readings = [], added = {} }: { events: DayEvent[]; readings?: OdometerReading[]; added?: Record<string, number> }) {
  const now = useTick(60_000);
  const logs = buildDayLogs(events, now, TZ).reverse();
  const handDays = Object.keys(added).filter((d) => added[d] > 0);
  if (logs.length === 0 && handDays.length === 0) return <p className="fs-muted">Nothing recorded yet. Your clock in, drives and time on site show here.</p>;
  const drives = driveMiles(logs.flatMap((d) => d.legs), readings);
  // Fred, 2026-10-29: "Need to add Sunday to Saturday".
  const days = [...new Set([...logs.map((d) => d.day), ...handDays])].sort().reverse();
  const weeks: { key: string; days: string[] }[] = [];
  for (const day of days) {
    const key = weekStartOf(day);
    const last = weeks.at(-1);
    if (last?.key === key) last.days.push(day); else weeks.push({ key, days: [day] });
  }
  return (
    <div className="fs-stack">
      {weeks.map((w) => {
        const wlogs = logs.filter((d) => w.days.includes(d.day));
        const total = dayMiles(wlogs, drives);
        const hand = r1(w.days.reduce((t, d) => t + (added[d] ?? 0), 0));
        const sum = (f: (d: DayLog) => number) => wlogs.reduce((t, d) => t + f(d), 0);
        return (
          <div key={w.key} className="fs-stack">
            <div>
              <h4 className="fs-day-title">{groupLabel(w.key, 'week')}</h4>
              <p className="fs-muted">
                <b>Week total:</b> {w.days.length} day{w.days.length === 1 ? '' : 's'} · on site {formatDuration(sum((d) => d.onSiteMs))} · travel {formatDuration(sum((d) => d.travelMs))}
                {milesText(total, hand)}
              </p>
            </div>
            {w.days.map((day) => {
              const mine = wlogs.filter((d) => d.day === day);
              if (mine.length === 0) return <FsHandDay key={day} day={day} miles={added[day]} />;
              return mine.map((log, i) => <FsDay key={log.day + log.tech} log={log} drives={drives} added={i === 0 ? added[day] : undefined} />);
            })}
          </div>
        );
      })}
    </div>
  );
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** " · 122 mi (odometer photos)", with the miles added by hand in the total and said so. */
function milesText(total: { miles: number; source: string }, hand = 0): string {
  if (hand > 0 && total.miles > 0) return ` · ${r1(total.miles + hand)} mi (${total.source}; ${hand} mi added by hand)`;
  if (hand > 0) return ` · ${hand} mi (added by hand)`;
  return total.miles > 0 ? ` · ${total.miles} mi (${total.source})` : '';
}

const dayTitle = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

/** A day with only miles added by hand (a drive the app didn't track). */
function FsHandDay({ day, miles }: { day: string; miles: number }) {
  return (
    <div>
      <h4 className="fs-day-title">{dayTitle(day)}</h4>
      <p className="fs-muted">{r1(miles)} mi (added by hand)</p>
    </div>
  );
}

/** One day on the phone: its clock in, drives and time on site, and its totals. */
function FsDay({ log, drives, added = 0 }: { log: DayLog; drives: Map<string, DriveMiles>; added?: number }) {
  const total = dayMiles(log, drives);
  const rows = [
    ...(log.clockIn ? [{ at: log.clockIn, title: 'Clocked in', detail: timeOf(log.clockIn) }] : []),
    ...log.legs.map((l) => {
      const miles = driveMilesText(drives.get(legKey(l)));
      return {
        at: l.start, title: legLabel(l),
        detail: `${timeOf(l.start)}–${l.end ? timeOf(l.end) : 'now'} · ${formatDuration(l.ms)}${miles ? ` · ${miles}` : ''}`,
      };
    }),
    ...log.spans.map((s) => ({
      at: s.in, title: 'On site',
      detail: `${timeOf(s.in)}–${s.out ? timeOf(s.out) : 'now'} · ${formatDuration(s.ms)}${s.lunchMs ? ` (lunch ${formatDuration(s.lunchMs)})` : ''}`,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <div>
      <h4 className="fs-day-title">{dayTitle(log.day)}</h4>
      <ul className="fs-timeline">
        {rows.map((r) => <li key={r.at + r.title}><i /><div><b>{r.title}</b><small>{r.detail}</small></div></li>)}
      </ul>
      <p className="fs-muted">
        On site {formatDuration(log.onSiteMs)} · travel {formatDuration(log.travelMs)}{milesText(total, added)}
      </p>
    </div>
  );
}
