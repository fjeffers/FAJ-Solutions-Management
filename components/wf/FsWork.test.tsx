// @vitest-environment jsdom
//
// The Field Service work order pieces as a tech sees them: the tabs, the one
// next step for each stage and the FAJ day tap each button sends, and the day's
// time and travel.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FsDayLog, FsStageAction, FsWorkSections, FS_SECTIONS, type FsSection } from './FsWork';
import type { DayActions } from './ProjectDay';
import type { DayEvent } from '@/lib/project-day';
import { useState } from 'react';

afterEach(cleanup);

const actions = (): DayActions => ({
  clockIn: vi.fn(), startTrip: vi.fn(), startJob: vi.fn(), lunch: vi.fn(), offSite: vi.fn(), arrived: vi.fn(),
});
const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function Tabs({ onPanel }: { onPanel: (s: FsSection) => void }) {
  const [active, setActive] = useState<FsSection>('overview');
  const panels = Object.fromEntries(FS_SECTIONS.map(([id, label]) => {
    if (id === active) onPanel(id);
    return [id, <p key={id}>{label} panel</p>];
  })) as Record<FsSection, React.ReactNode>;
  return <FsWorkSections active={active} onChange={setActive} panels={panels} />;
}

describe('FsWorkSections', () => {
  it('shows one tab at a time and moves with the arrow keys', async () => {
    const shown: FsSection[] = [];
    render(<Tabs onPanel={(s) => shown.push(s)} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(FS_SECTIONS.map(([, l]) => l));
    expect(screen.getByText('Overview panel')).toBeTruthy();
    expect(screen.queryByText('Messages panel')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Messages' }));
    expect(screen.getByText('Messages panel')).toBeTruthy();
    expect(screen.queryByText('Overview panel')).toBeNull();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Overview' }));
    await userEvent.keyboard('{End}');
    expect(screen.getByText('Messages panel')).toBeTruthy();
    // A closed tab is not rendered, so it can't load anything or mark messages read.
    expect(shown.every((s) => s === 'overview' || s === 'messages')).toBe(true);
  });
});

describe('FsStageAction', () => {
  it('clocks in, then starts travel to the site', async () => {
    const on = actions();
    const { rerender } = render(<FsStageAction stage="ready" events={[]} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: /Clock in/ }));
    expect(on.clockIn).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="clocked" events={[{ kind: 'day_start', at: iso(5) }]} busy={false} enabled on={on} />);
    expect(screen.getByText('Clocked in')).toBeTruthy();
    // The first drive on the job asks where they're leaving from.
    expect(screen.getByRole('combobox', { name: 'Leaving from' })).toHaveProperty('value', 'home');
    await userEvent.click(screen.getByRole('button', { name: /Start travel to site/ }));
    expect(on.startTrip).toHaveBeenCalledWith('site', 'home');
    await userEvent.click(screen.getByRole('button', { name: 'Already on site? Confirm arrival' }));
    expect(on.startJob).toHaveBeenCalledOnce();
  });

  it('confirms arrival: Start job at the site, Arrived at the next site', async () => {
    const on = actions();
    const toSite: DayEvent[] = [{ kind: 'day_start', at: iso(40) }, { kind: 'travel_start', at: iso(30), dest: 'site' }];
    const { rerender } = render(<FsStageAction stage="outbound" events={toSite} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm arrival' }));
    expect(on.startJob).toHaveBeenCalledOnce();
    const toNext: DayEvent[] = [...toSite.slice(0, 1), { kind: 'travel_start', at: iso(30), dest: 'next_site' }];
    rerender(<FsStageAction stage="outbound" events={toNext} busy={false} enabled on={on} />);
    expect(screen.getByText('Arrive at the next site')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm arrival' }));
    expect(on.arrived).toHaveBeenCalledOnce();
  });

  it('on site: off site, no lunch button (lunch stays on the clock); off site: travel to the hotel by default', async () => {
    const on = actions();
    const onSite: DayEvent[] = [{ kind: 'day_start', at: iso(120) }, { kind: 'in', at: iso(90) }];
    const { rerender } = render(<FsStageAction stage="onsite" events={onSite} busy={false} enabled on={on} />);
    expect(screen.getByText(/On site 1h 30m/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /lunch/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Off site' }));
    expect(on.offSite).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="offsite" events={[...onSite, { kind: 'out', at: iso(1) }]} busy={false} enabled={false} on={on} />);
    // After Work done the tech can still drive home.
    const form = screen.getByRole('heading', { name: 'Where to now?' }).closest('form')!;
    expect(within(form).getByRole('combobox')).toHaveProperty('value', 'hotel');
    // Leaving the site, the drive starts from the site: no need to ask.
    expect(within(form).queryByRole('combobox', { name: 'Leaving from' })).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: /Start travel/ }));
    expect(on.startTrip).toHaveBeenCalledWith('hotel', undefined);
  });

  it('a trip away: home to the hotel, signed out there, then clock in again for the site', async () => {
    const on = actions();
    const { rerender } = render(<FsStageAction stage="clocked" events={[{ kind: 'day_start', at: iso(300) }]} busy={false} enabled on={on} onReceipt={vi.fn()} />);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Travel to' }), 'hotel');
    await userEvent.click(screen.getByRole('button', { name: /Start travel/ }));
    expect(on.startTrip).toHaveBeenCalledWith('hotel', 'home');
    const driving: DayEvent[] = [{ kind: 'day_start', at: iso(300) }, { kind: 'travel_start', at: iso(290), origin: 'home', dest: 'hotel' }];
    rerender(<FsStageAction stage="outbound" events={driving} busy={false} enabled on={on} />);
    expect(screen.getByText('Arrive at the hotel')).toBeTruthy();
    expect(screen.getByText(/This signs you out for the day/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm arrival' }));
    expect(on.arrived).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="done" events={[...driving, { kind: 'travel_end', at: iso(60), miles: 210 }]} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: /Clock in again/ }));
    expect(on.clockIn).toHaveBeenCalledOnce();
  });

  it('offers a receipt on the road and on site (a meal at lunch), not when work is stopped', async () => {
    const onReceipt = vi.fn();
    const { rerender } = render(<FsStageAction stage="clocked" events={[]} busy={false} enabled on={actions()} onReceipt={onReceipt} />);
    await userEvent.click(screen.getByRole('button', { name: /Add a receipt/ }));
    expect(onReceipt).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="onsite" events={[]} busy={false} enabled on={actions()} onReceipt={onReceipt} />);
    await userEvent.click(screen.getByRole('button', { name: /Add a receipt/ }));
    expect(onReceipt).toHaveBeenCalledTimes(2);
    rerender(<FsStageAction stage="stopped" events={[]} busy={false} enabled on={actions()} onReceipt={onReceipt} />);
    expect(screen.queryByRole('button', { name: /Add a receipt/ })).toBeNull();
  });

  it('shows job details below check-in and above the receipt shortcut', () => {
    render(
      <FsStageAction
        stage="ready"
        events={[]}
        busy={false}
        enabled
        on={{ ...actions(), checkIn: vi.fn() }}
        onReceipt={vi.fn()}
        jobDetails={<section aria-label="Job details">Site and contacts</section>}
      />,
    );
    const checkIn = screen.getByRole('button', { name: 'Check in' });
    const details = screen.getByRole('region', { name: 'Job details' });
    const receipt = screen.getByRole('button', { name: /Add a receipt/ });
    expect(checkIn.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.compareDocumentPosition(receipt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('back from lunch, confirm return, and stopped work', async () => {
    const on = actions();
    const { rerender } = render(<FsStageAction stage="lunch" events={[]} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: 'Back from lunch' }));
    expect(on.lunch).toHaveBeenCalledWith(false);
    const home: DayEvent[] = [{ kind: 'day_start', at: iso(60) }, { kind: 'travel_start', at: iso(30), origin: 'hotel', dest: 'home' }];
    rerender(<FsStageAction stage="returning" events={home} busy={false} enabled on={on} />);
    expect(screen.getByText('Arrive home')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm arrival' }));
    expect(on.arrived).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="stopped" events={[]} busy={false} enabled on={on} />);
    expect(screen.getAllByText('Work stopped').length).toBeGreaterThan(0);
    // Sent home with the problem still open: Off site is there, without saying it's fixed.
    await userEvent.click(screen.getByRole('button', { name: 'Off site' }));
    expect(on.offSite).toHaveBeenCalledOnce();
  });

  it('after Work done: clock in again and drive to the hotel or home, nothing else', async () => {
    const on = actions();
    const atHotel: DayEvent[] = [{ kind: 'day_start', at: iso(600) }, { kind: 'travel_start', at: iso(500), origin: 'site', dest: 'hotel' }, { kind: 'travel_end', at: iso(470), miles: 12 }];
    const { rerender } = render(<FsStageAction stage="done" events={atHotel} busy={false} enabled={false} afterWork on={on} />);
    await userEvent.click(screen.getByRole('button', { name: /Clock in again/ }));
    expect(on.clockIn).toHaveBeenCalledOnce();
    rerender(<FsStageAction stage="clocked" events={[...atHotel, { kind: 'day_start', at: iso(5) }]} busy={false} enabled={false} afterWork on={on} />);
    const to = screen.getByRole('combobox', { name: 'Travel to' });
    expect(within(to).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['hotel', 'home']);
    expect((to as HTMLSelectElement).value).toBe('home');
    expect(screen.queryByRole('button', { name: /Already on site/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Start travel/ }));
    expect(on.startTrip).toHaveBeenCalledWith('home', undefined);
    // A closed job (not Work done) stays shut.
    rerender(<FsStageAction stage="ready" events={[]} busy={false} enabled={false} on={on} />);
    expect(screen.getByRole('button', { name: /Clock in/ })).toHaveProperty('disabled', true);
  });

  it('Check in replaces Clock in and the travel form when given', async () => {
    const on = { ...actions(), checkIn: vi.fn() };
    const { rerender } = render(<FsStageAction stage="ready" events={[]} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: /Check in/ }));
    expect(on.checkIn).toHaveBeenCalledOnce();
    expect(on.clockIn).not.toHaveBeenCalled();
    rerender(<FsStageAction stage="offsite" events={[{ kind: 'in', at: iso(60) }, { kind: 'out', at: iso(5) }]} busy={false} enabled on={on} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Check in for the next drive' }));
    expect(on.checkIn).toHaveBeenCalledTimes(2);
    rerender(<FsStageAction stage="done" events={[]} busy={false} enabled on={on} />);
    await userEvent.click(screen.getByRole('button', { name: /Check in again/ }));
    expect(on.checkIn).toHaveBeenCalledTimes(3);
  });

  it('holds the buttons while the location is being read', () => {
    render(<FsStageAction stage="ready" events={[]} busy enabled on={actions()} />);
    expect(screen.getByRole('button', { name: /Clock in/ })).toHaveProperty('disabled', true);
    expect(screen.getByText('Getting your location…')).toBeTruthy();
  });
});

describe('FsDayLog', () => {
  it('lists the clock in, the drive and the time on site', () => {
    render(<FsDayLog events={[
      { kind: 'day_start', at: iso(200) },
      { kind: 'travel_start', at: iso(190), origin: 'hotel', dest: 'site' },
      { kind: 'travel_end', at: iso(160), miles: 12.5 },
      { kind: 'in', at: iso(160) },
      { kind: 'out', at: iso(40) },
    ]} />);
    expect(screen.getByText('Clocked in')).toBeTruthy();
    expect(screen.getByText('Hotel → Site')).toBeTruthy();
    expect(within(screen.getByText('Hotel → Site').parentElement!).getByText(/ · 30m · 12.5 mi \(GPS\)$/)).toBeTruthy();
    expect(within(screen.getByText('On site').parentElement!).getByText(/ · 2h 00m$/)).toBeTruthy();
    expect(screen.getByText(/^On site 2h 00m · travel 30m · 12.5 mi \(from GPS — the office can correct it\)/)).toBeTruthy();
  });

  // Fred, 2026-10-29: "Tech are complaining the take pictures a day it takes the milage but at the end it [shows] different figures".
  it('shows the drive’s miles from its odometer photos when it has both', () => {
    render(<FsDayLog events={[
      { kind: 'travel_start', at: iso(190), origin: 'hotel', dest: 'site' },
      { kind: 'travel_end', at: iso(160), miles: 12.5 },
    ]} readings={[{ at: iso(189), reading: 228889, moment: 'start' }, { at: iso(159), reading: 228903, moment: 'end' }]} />);
    expect(within(screen.getByText('Hotel → Site').parentElement!).getByText(/ · 30m · 14 mi \(odometer 228,889 → 228,903\)$/)).toBeTruthy();
    expect(screen.getByText(/^On site 0m · travel 30m · 14 mi \(your odometer photos\)$/)).toBeTruthy();
  });

  // Fred, 2026-10-29: "Need to add Sunday to Saturday".
  it('puts the days under their week, Sunday to Saturday, with the week’s totals', () => {
    const drive = (start: string, end: string, miles: number): DayEvent[] => [
      { kind: 'travel_start', at: start, origin: 'home', dest: 'site' },
      { kind: 'travel_end', at: end, miles },
    ];
    render(<FsDayLog events={[
      ...drive('2026-10-24T12:00:00Z', '2026-10-24T13:00:00Z', 40), // Saturday
      ...drive('2026-10-25T12:00:00Z', '2026-10-25T13:00:00Z', 50), // Sunday
      ...drive('2026-10-26T12:00:00Z', '2026-10-26T13:30:00Z', 60), // Monday
    ]} readings={[{ at: '2026-10-26T12:01:00Z', reading: 1000, moment: 'start' }, { at: '2026-10-26T13:31:00Z', reading: 1072, moment: 'end' }]} />);
    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(titles).toEqual([
      'Week of Sun, Oct 25 – Sat, Oct 31', 'Monday, October 26', 'Sunday, October 25',
      'Week of Sun, Oct 18 – Sat, Oct 24', 'Saturday, October 24',
    ]);
    const weekTotals = screen.getAllByText('Week total:').map((b) => b.parentElement!.textContent);
    expect(weekTotals).toEqual([
      'Week total: 2 days · on site 0m · travel 2h 30m · 122 mi (odometer photos and GPS — the office can correct it)',
      'Week total: 1 day · on site 0m · travel 1h 00m · 40 mi (from GPS — the office can correct it)',
    ]);
  });

  // Fred, 2026-11-02: "it add to the rest of the milages giving a total at the end of the woork week".
  it('adds the miles added by hand to their day and the week, and shows a day with only those', () => {
    render(<FsDayLog events={[
      { kind: 'travel_start', at: '2026-10-26T12:00:00Z', origin: 'hotel', dest: 'site' },
      { kind: 'travel_end', at: '2026-10-26T13:00:00Z', miles: 20 },
    ]} added={{ '2026-10-25': 85, '2026-10-26': 10 }} />);
    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(titles).toEqual(['Week of Sun, Oct 25 – Sat, Oct 31', 'Monday, October 26', 'Sunday, October 25']);
    expect(screen.getByText('Week total:').parentElement!.textContent)
      .toBe('Week total: 2 days · on site 0m · travel 1h 00m · 115 mi (from GPS — the office can correct it; 95 mi added by hand)');
    expect(screen.getByText('85 mi (added by hand)')).toBeTruthy();
  });

    it('says so when nothing is recorded yet', () => {
    render(<FsDayLog events={[]} />);
    expect(screen.getByText(/Nothing recorded yet/)).toBeTruthy();
  });
});
