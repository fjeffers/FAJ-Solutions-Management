'use client';
// WorkFlow's job screen, in the FAJ app. The same layout for the office and for
// a tech; what differs is passed in — the office adds Techs, Money and its own
// buttons, a tech gets the time clock and Accept / Work done. A tech's job never
// carries money (lib/wf.ts), so there is nothing here to hide from them.
import { linkTag } from '@/lib/site-links';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, CalendarDays, Camera, CheckCircle2, Circle, FileCheck2, Info, KeyRound,
  Mail, MapPin, PackageCheck, ParkingSquare, Phone, PlayCircle, RefreshCw, StopCircle, Timer, TriangleAlert, Wrench, XCircle,
} from 'lucide-react';
import {
  WF_WORK_TYPE_LABEL, workTypeFor, whenDay, place, fullAddress, isClockedIn, workedMs, wfStatusLabel,
  formatClock, formatDuration, parseClockTime, fmtClock12, askedOnly, type WfJob, type WfTask,
} from '@/lib/wf';
import { Section } from './WfUi';
import { linkLabel } from '@/lib/client-links';
import { PrimioBar } from './PrimioScreens';

export const mapsSearch = (j: WfJob) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress(j))}`;
export const mapsDirections = (j: WfJob) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(fullAddress(j))}`;

function InfoItem({ icon, title, lines }: { icon: ReactNode; title: string; lines: string[] }) {
  return (
    <div style={{ display: 'flex', gap: 8, minWidth: 0 }}>
      <span style={{ color: 'var(--wf-gold)', flexShrink: 0, marginTop: 1 }}>{icon}</span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{title}</div>
        {lines.filter(Boolean).map((l) => <div key={l} className="wf-subtle" style={{ fontSize: 12.5 }}>{l}</div>)}
      </div>
    </div>
  );
}

/**
 * Primio's work order header (widgets/detail/wo_header.dart): the stage badge
 * and #number, "City - title", the company, then four key facts. The office
 * also sees who is on it and what the client pays; a tech sees no money.
 */
export function DetailHeader({ job, ownerView, loggedMs, billedHours }: {
  job: WfJob; ownerView: boolean;
  /** The office: every clock-in and clock-out on the job added up (job_punches). */
  loggedMs?: number;
  /** The office: hours on site as billed, with its changes on the Hours screen. */
  billedHours?: number | null;
}) {
  const logged = loggedMs ?? workedMs(job);
  const type = workTypeFor(job.serviceType, job.title);
  const city = place(job);
  const times = [job.startTime, job.endTime].filter(Boolean).map(fmtTime).join(' – ');
  return (
    <div className="wf-card" style={{ padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ background: 'var(--wf-navy)', color: '#fff', borderRadius: 8, padding: '3px 8px', fontSize: 12, fontWeight: 500 }}>
          {wfStatusLabel(job.status, ownerView)}
        </span>
        <h2 className="wf-title" style={{ fontSize: 20 }}>#{job.number}</h2>
        {ownerView && job.officeStatus && <span className="wf-subtle" style={{ fontSize: 12 }}>Office stage: {job.officeStatus}</span>}
      </div>
      <div className="wf-p-title" style={{ marginTop: 8 }}>{city ? `${city} - ${job.title}` : job.title}</div>
      {job.client && <div className="wf-p-small wf-subtle">Company: {job.client}</div>}
      {ownerView && (
        <div style={{ fontSize: 13, marginTop: 4, color: job.techs.length ? 'var(--wf-subtle)' : 'var(--wf-danger)', fontWeight: job.techs.length ? 400 : 700 }}>
          {job.techs.length ? `Tech: ${job.techs.join(', ')}` : 'No tech yet'}
        </div>
      )}
      <hr style={{ border: 'none', borderTop: '1px solid var(--wf-line)', margin: '12px 0' }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px 16px' }}>
        <InfoItem icon={<Info size={16} />} title={`Status: ${wfStatusLabel(job.status, ownerView)}`}
          lines={billedHours != null
            // The hours as billed (with the office's changes) first; the techs' own clock under it.
            ? [`Hours on site: ${billedHours.toFixed(2)} h (as billed)`, `Techs' clock: ${logged ? formatDuration(logged) : '0m'}`]
            : [`Time logged: ${logged ? formatDuration(logged) : '0m'}`]} />
        <InfoItem icon={<MapPin size={16} />} title={`Location: ${(ownerView ? city || job.siteName : job.siteName || city) || 'not set'}`} lines={[fullAddress(job)]} />
        <InfoItem icon={<Wrench size={16} />} title="Work type" lines={[job.serviceType || WF_WORK_TYPE_LABEL[type], ...(job.priorityLabel ? [`${job.priorityLabel} priority`] : [])]} />
        <InfoItem icon={<CalendarDays size={16} />} title="Schedule" lines={[whenDay(job), times || 'No set time']} />
      </div>
    </div>
  );
}

/** Primio's InfoListCard: "Label: value" lines under a section title. Empty values are left out. */
export function InfoListCard({ title, rows }: { title: string; rows: [string, string][] }) {
  const shown = rows.filter(([, v]) => v);
  if (shown.length === 0) return null;
  return (
    <Section title={title}>
      {shown.map(([k, v]) => (
        <div key={k} style={{ marginBottom: 4, fontSize: 13.5, overflowWrap: 'anywhere' }}>
          <b>{k}:</b> {v}
        </div>
      ))}
    </Section>
  );
}

function fmtTime(raw: string): string {
  const t = parseClockTime(raw);
  return t ? fmtClock12(t) : raw;
}

/** Clock in / out with a live running time. */
export function TimeClockCard({ job, enabled, busy, onToggle, showButton = true }: {
  job: WfJob; enabled: boolean; busy?: boolean; onToggle: () => void;
  /** False when the quick-action row carries the clock button. */
  showButton?: boolean;
}) {
  const on = isClockedIn(job);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [on]);
  const total = workedMs(job, now);
  const since = job.checkedInAt ? new Date(job.checkedInAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
  // Fred, 2026-10-02: "timer is too big … make it readable and manageable".
  // One compact row: the time and what it means on the left, the button on the
  // right. On a narrow phone the button drops underneath, full width.
  return (
    <div className="wf-card" style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <Timer size={22} color={on ? 'var(--wf-gold)' : 'var(--wf-subtle)'} style={{ flexShrink: 0 }} />
      <div style={{ flex: '1 1 150px', minWidth: 0 }}>
        <div className="wf-display" style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums', color: on ? 'var(--wf-navy)' : 'var(--wf-text)' }}>
          {formatClock(total)}
        </div>
        <div className="wf-subtle" style={{ fontSize: 12.5 }}>
          {on ? `On the clock since ${since}` : job.checkedInAt ? 'Time logged on this job' : 'Not started yet'}
        </div>
      </div>
      {showButton && (
        <button
          className={`wf-btn ${on ? 'wf-btn-danger' : 'wf-btn-gold'}`}
          style={{ flex: '1 1 140px', maxWidth: 220 }}
          disabled={!enabled || busy}
          onClick={onToggle}
        >
          {on ? <StopCircle size={18} /> : <PlayCircle size={18} />} {on ? 'Clock out' : 'Clock in'}
        </button>
      )}
    </div>
  );
}

/** Everything a tech needs at the door. */
export function SiteInfoCard({ job }: { job: WfJob }) {
  const rows: [ReactNode, string, string][] = [];
  if (job.access) rows.push([<KeyRound key="a" size={16} />, 'How to get in', job.access]);
  if (job.parking) rows.push([<ParkingSquare key="p" size={16} />, 'Parking', job.parking]);
  if (job.special) rows.push([<TriangleAlert key="s" size={16} color="var(--wf-warning)" />, 'Special instructions', job.special]);
  if (job.deliverables) rows.push([<FileCheck2 key="d" size={16} />, 'Deliverables', job.deliverables]);
  const hasContact = !!(job.pocName || job.pocPhone || job.pocEmail);
  if (!rows.length && !hasContact) return null;
  return (
    <Section title="On site">
      {hasContact && (
        <div style={{ marginBottom: rows.length ? 14 : 0, paddingBottom: rows.length ? 14 : 0, borderBottom: rows.length ? '1px solid var(--wf-line)' : 'none' }}>
          <div style={{ fontWeight: 600 }}>Site contact</div>
          {job.pocName && <div>{job.pocName}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
            {job.pocPhone && (
              <a className="wf-btn wf-btn-outline wf-btn-sm" href={`tel:${job.pocPhone.replace(/[^0-9+]/g, '')}`}><Phone size={15} /> {job.pocPhone}</a>
            )}
            {job.pocEmail && (
              <a className="wf-btn wf-btn-outline wf-btn-sm" href={`mailto:${job.pocEmail}`}><Mail size={15} /> {job.pocEmail}</a>
            )}
          </div>
        </div>
      )}
      {rows.map(([icon, label, text]) => (
        <div key={label} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <span style={{ color: 'var(--wf-gold)', flexShrink: 0, marginTop: 1 }}>{icon}</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{label}</div>
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</div>
          </div>
        </div>
      ))}
    </Section>
  );
}

function PhotoSourceButtons({ task, onPhoto, cameraLabel = 'Take photo' }: {
  task: WfTask;
  onPhoto: (task: WfTask, file: File, source: 'camera' | 'library') => void;
  cameraLabel?: string;
}) {
  const input = (source: 'camera' | 'library') => (
    <input
      type="file"
      accept="image/*"
      {...(source === 'camera' ? { capture: 'environment' as const } : {})}
      aria-label={source === 'camera' ? cameraLabel : 'Upload from phone'}
      style={{ display: 'none' }}
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) onPhoto(task, file, source);
        e.target.value = '';
      }}
    />
  );
  return (
    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      <label className="wf-btn wf-btn-outline wf-btn-sm" style={{ cursor: 'pointer' }}>
        {cameraLabel}
        {input('camera')}
      </label>
      <label className="wf-btn wf-btn-outline wf-btn-sm" style={{ cursor: 'pointer' }}>
        Upload from phone
        {input('library')}
      </label>
    </span>
  );
}

function DeliverableAnswer({ task, onAnswer }: {
  task: WfTask;
  onAnswer?: (task: WfTask, answer: WfTask['answer'], note?: string) => void;
}) {
  const [note, setNote] = useState(task.note);
  const answered = useRef(false);
  useEffect(() => setNote(task.note), [task.note]);
  const group = `[data-deliverable-answer="${task.id}"]`;
  const saveReason = () => {
    if (task.answer === 'no' && note.trim() !== task.note.trim()) onAnswer?.(task, 'no', note);
  };
  return (
    <>
      <span data-deliverable-answer={task.id} aria-label={`Is ${task.groupTitle || task.label} complete?`} style={{ display: 'inline-flex', gap: 5, flexShrink: 0 }}>
        {(['yes', 'no'] as const).map((answer) => {
          const selected = task.answer === answer;
          const danger = answer === 'no';
          const selectedColor = danger ? 'var(--wf-danger)' : 'var(--wf-success)';
          return (
            <button key={answer} type="button" disabled={!onAnswer} aria-pressed={selected} data-answer={answer}
              onFocus={() => { answered.current = false; }}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (answered.current || (next instanceof Element && next.closest(group))) return;
                saveReason();
              }}
              onClick={() => {
                answered.current = true;
                const next = selected ? null : answer;
                if (next !== 'no') setNote('');
                onAnswer?.(task, next, next === 'no' ? note : '');
              }}
              style={{
                minHeight: 30, padding: '3px 8px', borderRadius: 7,
                border: `1.5px solid ${selected ? selectedColor : 'var(--wf-line)'}`,
                background: selected ? (danger ? 'rgba(185,28,28,.09)' : 'rgba(4,120,87,.08)') : 'transparent',
                color: selected ? selectedColor : 'inherit', fontWeight: 800, fontSize: 12,
                cursor: onAnswer ? 'pointer' : 'default',
              }}>
              {selected ? '☑' : '☐'} {answer === 'yes' ? 'Yes' : 'No'}
            </button>
          );
        })}
      </span>
      {task.answer === 'no' && (
        <label style={{ display: 'block', flexBasis: '100%', width: '100%', marginTop: 2, color: 'var(--wf-danger)', fontWeight: 750, fontSize: 13 }}>
          Why wasn&apos;t this completed?
          <input
            aria-label={`Explanation for ${task.groupTitle || task.label}`}
            required
            disabled={!onAnswer}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onBlur={(event) => {
              const next = event.relatedTarget;
              if (next instanceof Element && next.closest(group)) return;
              saveReason();
            }}
            placeholder="Explain what prevented completion"
            maxLength={500}
            style={{
              display: 'block', width: '100%', marginTop: 6, minHeight: 40, borderRadius: 8,
              border: '1.5px solid var(--wf-danger)', background: 'var(--wf-card)', color: 'inherit',
              padding: '8px 10px', font: 'inherit',
            }}
          />
        </label>
      )}
    </>
  );
}

function TextTaskInput({ task, onSave }: {
  task: WfTask;
  onSave?: (task: WfTask, value: string) => void;
}) {
  const [value, setValue] = useState(task.note);
  useEffect(() => setValue(task.note), [task.note]);
  const save = () => {
    const next = value.trim();
    if (next !== task.note.trim()) onSave?.(task, next);
  };
  return (
    <label style={{ display: 'block', width: '100%', padding: '8px 5px', fontSize: 13, fontWeight: 750 }}>
      {task.label}
      <input
        aria-label={task.label}
        required={task.required}
        disabled={!onSave}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={save}
        placeholder={`Enter ${task.label.toLowerCase()}`}
        maxLength={500}
        style={{
          display: 'block', width: '100%', marginTop: 6, minHeight: 40, borderRadius: 8,
          border: '1.5px solid var(--wf-line)', background: 'var(--wf-card)', color: 'inherit',
          padding: '8px 10px', font: 'inherit', boxSizing: 'border-box',
        }}
      />
    </label>
  );
}

/** The job's checklist, as set in the office. Tap an item to tick it off. */
export function ChecklistCard({ job, onToggle, onPhoto, onAnswer, onText }: {
  job: WfJob;
  onToggle?: (task: WfTask, done: boolean) => void;
  onPhoto?: (task: WfTask, file: File, source: 'camera' | 'library') => void;
  onAnswer?: (task: WfTask, answer: WfTask['answer'], note?: string) => void;
  onText?: (task: WfTask, value: string) => void;
}) {
  const workTasks = job.tasks.filter((task) => task.section !== 'inventory');
  if (workTasks.length === 0) return null;
  const groups = workTasks.reduce<{ id: string; title: string; details: string; colors: WfTask['groupColors']; tasks: WfTask[] }[]>((out, task) => {
    const id = task.groupId || task.id;
    const found = out.find((group) => group.id === id);
    if (found) found.tasks.push(task);
    else out.push({
      id,
      title: task.groupTitle || task.label,
      details: task.groupDetails || '',
      colors: Array.isArray(task.groupColors) ? task.groupColors : [],
      tasks: [task],
    });
    return out;
  }, []);
  const groupDone = (tasks: WfTask[]) => {
    const question = tasks.find((task) => task.kind === 'yes_no');
    if (question?.answer === 'no') return Boolean(question.note.trim());
    return tasks
      .filter((task) => task.kind !== 'photo' || !question || question.answer === 'yes')
      .every((task) => task.done);
  };
  const groupsDone = groups.filter((group) => groupDone(group.tasks)).length;
  const inventory = job.tasks.filter((task) => task.section === 'inventory' && task.kind !== 'photo');
  const inventoryPhotos = job.tasks.filter((task) => task.section === 'inventory' && task.kind === 'photo');
  const inventoryDone = inventory.length > 0
    && inventory.every((task) => task.inventoryStatus !== null)
    && inventoryPhotos.filter((task) => task.required).every((task) => task.done);
  return (
    <Section title="Required work and photo deliverables" subtitle={`${groupsDone} of ${groups.length} tasks complete`}>
      {inventory.length > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, padding: '9px 11px', borderRadius: 9,
          border: `1px solid ${inventoryDone ? 'rgba(4,120,87,.35)' : 'var(--wf-line)'}`,
          background: inventoryDone ? 'rgba(4,120,87,.07)' : 'rgba(168,134,47,.07)',
          color: inventoryDone ? 'var(--wf-success)' : 'inherit', fontWeight: 750, fontSize: 13,
        }}>
          {inventoryDone ? <CheckCircle2 size={20} /> : <Circle size={20} color="var(--wf-gold)" />}
          {inventoryDone ? 'Inventory Complete' : `Inventory Pending · ${inventory.filter((task) => task.inventoryStatus !== null).length} of ${inventory.length}`}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {groups.map((group, index) => {
          const question = group.tasks.find((task) => task.kind === 'yes_no');
          const requiredPhotos = group.tasks.filter((task) => task.kind === 'photo' && task.required).length;
          const failed = question?.answer === 'no';
          const done = groupDone(group.tasks);
          return (
            <div key={group.id} style={{
              border: `1.5px solid ${failed ? 'var(--wf-danger)' : done ? 'rgba(4,120,87,.35)' : 'var(--wf-line)'}`,
              borderRadius: 12, overflow: 'hidden',
              background: failed ? 'rgba(185,28,28,.035)' : done ? 'rgba(4,120,87,.035)' : 'var(--wf-card)',
            }}>
              <div style={{ padding: '12px 12px 10px', borderBottom: '1px solid var(--wf-line)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--wf-gold)', paddingTop: 2 }}>TASK {index + 1}</span>
                  <strong style={{ fontSize: 15 }}>{group.title}</strong>
                  {question && <DeliverableAnswer task={question} onAnswer={onAnswer} />}
                  <span style={{ flex: 1 }} />
                  {failed ? <XCircle size={20} color="var(--wf-danger)" /> : done && <CheckCircle2 size={20} color="var(--wf-success)" />}
                </div>
                {question && !question.answer && requiredPhotos > 0 && (
                  <div className="wf-subtle" style={{ fontSize: 12.5, marginTop: 5 }}>
                    {requiredPhotos} {requiredPhotos === 1 ? 'photo' : 'photos'} required after Yes
                  </div>
                )}
                {group.details && <div className="wf-subtle" style={{ fontSize: 12.5, marginTop: 5, lineHeight: 1.45 }}>{group.details}</div>}
                {group.colors.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 9 }}>
                    {group.colors.map((color) => (
                      <span key={`${color.label}-${color.color}`} style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid var(--wf-line)',
                        borderRadius: 999, padding: '3px 8px 3px 4px', fontSize: 11.5, fontWeight: 700,
                      }}>
                        <span aria-hidden style={{ width: 14, height: 14, borderRadius: '50%', background: color.color, border: '1px solid rgba(0,0,0,.25)' }} />
                        {color.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div style={{ padding: '5px 8px 8px' }}>
                {group.tasks.map((task) => failed || task.kind === 'yes_no' || (question && question.answer !== 'yes')
                  ? null : task.kind === 'text' ? (
                  <TextTaskInput key={task.id} task={task} onSave={onText} />
                ) : task.kind === 'photo' ? (
                  <div key={task.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10, marginTop: 5, padding: '10px 11px',
                    borderRadius: 9, border: '1.5px solid var(--wf-gold)', color: task.done ? 'var(--wf-success)' : 'var(--wf-navy)',
                    background: task.done ? 'rgba(4,120,87,.06)' : 'rgba(168,134,47,.08)',
                    fontWeight: 750, flexWrap: 'wrap',
                  }}>
                    {task.done ? <CheckCircle2 size={22} /> : <Camera size={22} color="var(--wf-gold)" />}
                    <span style={{ flex: 1 }}>{task.done ? 'Required photo uploaded' : task.label}</span>
                    {onPhoto && !task.done && <PhotoSourceButtons task={task} onPhoto={onPhoto} />}
                  </div>
                ) : (
                  <button
                    key={task.id}
                    onClick={onToggle ? () => onToggle(task, !task.done) : undefined}
                    disabled={!onToggle}
                    aria-pressed={task.done}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10, padding: '8px 5px', borderRadius: 8, border: 'none',
                      background: 'transparent', font: 'inherit', textAlign: 'left', cursor: onToggle ? 'pointer' : 'default', color: 'inherit',
                    }}
                  >
                    {task.done ? <CheckCircle2 size={22} color="var(--wf-success)" style={{ flexShrink: 0 }} /> : <Circle size={22} color="var(--wf-subtle)" style={{ flexShrink: 0 }} />}
                    <span style={{ flex: 1, paddingTop: 1, textDecoration: task.done ? 'line-through' : 'none', color: task.done ? 'var(--wf-subtle)' : undefined }}>{task.label}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {!onToggle && <div className="wf-subtle" style={{ fontSize: 12, marginTop: 8 }}>Ticking opens once the job is accepted.</div>}
    </Section>
  );
}

type InventoryStatus = WfTask['inventoryStatus'];

function InventoryRow({ task, onUpdate }: {
  task: WfTask;
  onUpdate?: (task: WfTask, status: InventoryStatus, note: string) => void;
}) {
  const [note, setNote] = useState(task.note);
  useEffect(() => setNote(task.note), [task.note]);
  const choices: { value: Exclude<InventoryStatus, null>; label: string }[] = [
    { value: 'received', label: 'Received' },
    { value: 'missing', label: 'Missing' },
    { value: 'quantity_off', label: 'Qty off' },
  ];
  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid var(--wf-line)' }}>
      <div style={{ fontWeight: 700, fontSize: 13.5 }}>{task.label}</div>
      {task.groupDetails && <div className="wf-subtle" style={{ fontSize: 12, marginTop: 2 }}>{task.groupDetails}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        {choices.map((choice) => {
          const selected = task.inventoryStatus === choice.value;
          const alert = choice.value !== 'received';
          return (
            <button key={choice.value} type="button" disabled={!onUpdate}
              aria-pressed={selected}
              onClick={() => onUpdate?.(task, selected ? null : choice.value, note)}
              style={{
                flex: 1, minHeight: 36, borderRadius: 8,
                border: `1px solid ${selected ? (alert ? '#b45309' : 'var(--wf-success)') : 'var(--wf-line)'}`,
                background: selected ? (alert ? 'rgba(180,83,9,.09)' : 'rgba(4,120,87,.08)') : 'transparent',
                color: selected ? (alert ? '#92400e' : 'var(--wf-success)') : 'inherit',
                fontWeight: 750, fontSize: 12, cursor: onUpdate ? 'pointer' : 'default',
              }}>
              {choice.label}
            </button>
          );
        })}
      </div>
      {(task.inventoryStatus === 'missing' || task.inventoryStatus === 'quantity_off') && (
        <input
          aria-label={`Exception note for ${task.label}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => onUpdate?.(task, task.inventoryStatus, note)}
          placeholder={task.inventoryStatus === 'missing' ? 'What is missing?' : 'Expected and received quantity'}
          style={{
            width: '100%', marginTop: 8, border: '1px solid var(--wf-line)', borderRadius: 8,
            padding: '9px 10px', font: 'inherit', boxSizing: 'border-box',
          }}
        />
      )}
    </div>
  );
}

function InventoryPhotoRow({ task, onPhoto }: {
  task: WfTask;
  onPhoto?: (task: WfTask, file: File, source: 'camera' | 'library') => void;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10, margin: '8px 0', padding: '10px 11px',
      borderRadius: 9, border: '1.5px solid var(--wf-gold)',
      color: task.done ? 'var(--wf-success)' : 'var(--wf-navy)',
      background: task.done ? 'rgba(4,120,87,.06)' : 'rgba(168,134,47,.08)',
      fontWeight: 750, flexWrap: 'wrap',
    }}>
      {task.done ? <CheckCircle2 size={22} /> : <Camera size={22} color="var(--wf-gold)" />}
      <span style={{ flex: 1 }}>{task.done ? `${task.label} uploaded` : task.label}</span>
      {onPhoto && !task.done && <PhotoSourceButtons task={task} onPhoto={onPhoto} />}
    </div>
  );
}

function InventoryPhotoGroup({ tasks, onPhoto, queuedTaskIds }: {
  tasks: WfTask[];
  onPhoto?: (task: WfTask, file: File, source: 'camera' | 'library') => void;
  queuedTaskIds?: ReadonlySet<string>;
}) {
  const uploaded = tasks.filter((task) => task.done || queuedTaskIds?.has(task.id)).length;
  const next = tasks.find((task) => !task.done && !queuedTaskIds?.has(task.id));
  return (
    <div style={{
      margin: '8px 0', padding: '12px', borderRadius: 10, border: '1.5px solid var(--wf-gold)',
      background: 'rgba(168,134,47,.08)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Camera size={22} color="var(--wf-gold)" />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800 }}>Inventory photos</div>
          <div className="wf-subtle" style={{ fontSize: 12 }}>
            Optional · {uploaded} of {tasks.length} uploaded
          </div>
        </div>
        {uploaded === tasks.length && <CheckCircle2 size={22} color="var(--wf-success)" />}
      </div>
      {next && onPhoto && (
        <div style={{ marginTop: 10 }}>
          <PhotoSourceButtons task={next} onPhoto={onPhoto} cameraLabel="Add inventory photo" />
        </div>
      )}
    </div>
  );
}

export function InventoryCard({ job, onUpdate, onPhoto, queuedPhotoTaskIds }: {
  job: WfJob;
  onUpdate?: (task: WfTask, status: InventoryStatus, note: string) => void;
  onPhoto?: (task: WfTask, file: File, source: 'camera' | 'library') => void;
  queuedPhotoTaskIds?: string[];
}) {
  const tasks = job.tasks.filter((task) => task.section === 'inventory' && task.kind !== 'photo');
  const photos = job.tasks.filter((task) => task.section === 'inventory' && task.kind === 'photo');
  const taskGroupIds = new Set(tasks.map((task) => task.groupId).filter(Boolean));
  const overviewPhotos = photos.filter((task) => !task.groupId || !taskGroupIds.has(task.groupId));
  const requiredOverviewPhotos = overviewPhotos.filter((task) => task.required);
  const optionalOverviewPhotos = overviewPhotos.filter((task) => !task.required);
  const queuedTaskIds = new Set(queuedPhotoTaskIds);
  if (tasks.length === 0 && photos.length === 0) return null;
  const checked = tasks.filter((task) => task.inventoryStatus !== null).length;
  const exceptions = tasks.filter((task) => task.inventoryStatus === 'missing' || task.inventoryStatus === 'quantity_off').length;
  return (
    <Section title="Inventory" subtitle={`${checked} of ${tasks.length} checked${exceptions ? ` · ${exceptions} exceptions` : ''}`}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingBottom: 5 }}>
        <PackageCheck size={20} color="var(--wf-gold)" />
        <div className="wf-subtle" style={{ fontSize: 12.5 }}>Compare each item with the Graybar bill of materials in Documents.</div>
      </div>
      {requiredOverviewPhotos.map((task) => <InventoryPhotoRow key={task.id} task={task} onPhoto={onPhoto} />)}
      {optionalOverviewPhotos.length > 0 && (
        <InventoryPhotoGroup tasks={optionalOverviewPhotos} onPhoto={onPhoto} queuedTaskIds={queuedTaskIds} />
      )}
      {tasks.map((task) => (
        <Fragment key={task.id}>
          <InventoryRow task={task} onUpdate={onUpdate} />
          {photos.filter((photo) => photo.groupId === task.groupId)
            .map((photo) => <InventoryPhotoRow key={photo.id} task={photo} onPhoto={onPhoto} />)}
        </Fragment>
      ))}
    </Section>
  );
}

export function DescriptionCard({ job }: { job: WfJob }) {
  if (!job.description) return null;
  return (
    <Section title="Job description">
      <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{job.description}</div>
    </Section>
  );
}

/**
 * The whole job screen. On a wide screen: the work on the left, the clock /
 * techs / money on the right. On a phone: one column, clock first.
 */
export default function WfJobDetail({
  job, ownerView, loggedMs, billedHours, hideBar, onBack, onRefresh, refreshing, actions, clock, side, onToggleTask, onTaskPhoto, onTaskAnswer, onTaskText, onInventoryUpdate, queuedPhotoTaskIds, bottom, below, simple = false,
}: {
  job: WfJob;
  ownerView: boolean;
  /** Time logged in the header, when the page has every clock-in (the office). */
  loggedMs?: number;
  billedHours?: number | null;
  /** The page's own top bar already has Back and Refresh (the tech portal). */
  hideBar?: boolean;
  onBack: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Buttons under the header (Messages, Directions, Edit…). */
  actions?: ReactNode;
  /** The time clock (tech only). */
  clock?: ReactNode;
  /** Right-hand cards (Techs, Money for the office). */
  side?: ReactNode;
  onToggleTask?: (task: WfTask, done: boolean) => void;
  onTaskPhoto?: (task: WfTask, file: File, source: 'camera' | 'library') => void;
  onTaskAnswer?: (task: WfTask, answer: WfTask['answer'], note?: string) => void;
  onTaskText?: (task: WfTask, value: string) => void;
  onInventoryUpdate?: (task: WfTask, status: InventoryStatus, note: string) => void;
  queuedPhotoTaskIds?: string[];
  /** Accept / Decline, or Work done — pinned at the bottom on a phone. */
  bottom?: ReactNode;
  /** Anything else under the main column (messages, photos…). */
  below?: ReactNode;
  /**
   * A project site before Start job and after Off site (Fred, 2026-10-13: "all
   * i want to see is the date time and description and start travel"): the
   * header, the project day card and the description — nothing else.
   */
  simple?: boolean;
}) {
  if (simple) {
    return (
      <div className="wf-rise">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 720 }}>
          <DetailHeader job={job} ownerView={ownerView} loggedMs={loggedMs} billedHours={billedHours} />
          {clock}
          <DescriptionCard job={job} />
        </div>
        {bottom && (
          <div className="wf-sticky-bottom" style={{
            position: 'sticky', bottom: 0, marginTop: 16, padding: '12px 0 calc(12px + env(safe-area-inset-bottom))',
            background: 'linear-gradient(180deg, rgba(246,244,239,0) 0%, var(--wf-surface) 30%)',
          }}>
            {bottom}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="wf-rise">
      {!hideBar && <div style={{ marginBottom: 12 }}>
        <PrimioBar
          title="Work order"
          left={<button className="wf-back-round" onClick={onBack} aria-label="Back to the list" title="Back"><ArrowLeft size={20} /></button>}
          right={onRefresh && (
            <button className="wf-btn wf-btn-ghost wf-btn-sm" onClick={onRefresh} disabled={refreshing} aria-label="Refresh">
              <RefreshCw size={17} className={refreshing ? 'spin' : undefined} />
            </button>
          )}
        />
      </div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <DetailHeader job={job} ownerView={ownerView} loggedMs={loggedMs} billedHours={billedHours} />
        {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
        <div className="wf-detail-grid">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            {clock && <div className="wf-only-narrow">{clock}</div>}
            {/* No Overview or Work Experience box: the company, WO number, priority and
                type of work are all in the card at the top (Fred, 2026-10-18: "Work
                experience is already on the top", "Job description and overview is the
                same thing"). Skills and tools show only when filled in. */}
            <InfoListCard title="Skills & tools" rows={[['Skills needed', job.skills], ['Tools to bring', job.tools]]} />
            <DescriptionCard job={job} />
            {/* The client's links, on the office's own job page too (Fred, 2026-10-18:
                "I just added two links and not seeing it reflect"). */}
            {ownerView && (job.clientLinks?.length ?? 0) > 0 && (
              <Section title="Client links" subtitle="The tech sees these as buttons on the job">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {job.clientLinks!.map((l) => (
                    <a key={l} className="wf-btn wf-btn-outline" href={l} target="_blank" rel="noopener noreferrer"
                      style={{ justifyContent: 'flex-start', minWidth: 0 }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{linkLabel(l)}</span>
                      {/* Which one opens on site and which at check-out (migration 133). */}
                      {(() => {
                        const tag = linkTag(l, { checkin: job.checkinLink ?? undefined, checkout: job.checkoutLink ?? undefined, survey: job.surveyLink ?? undefined, deliverable: job.deliverableLink ?? undefined });
                        return tag && <span className="wf-chip" style={{ marginLeft: 'auto', flexShrink: 0, fontSize: 11.5 }}>{tag}</span>;
                      })()}
                    </a>
                  ))}
                </div>
              </Section>
            )}
            <SiteInfoCard job={job} />
            {/* Only when the job asks for a checklist, the same as the tech's screen
                (Fred, 2026-10-18: "checklist not needed, I should be able to remove it"). */}
            <div id="fs-go-inventory" style={{ scrollMarginTop: 12 }}>
              <InventoryCard job={askedOnly(job)} onUpdate={onInventoryUpdate} onPhoto={onTaskPhoto} queuedPhotoTaskIds={queuedPhotoTaskIds} />
            </div>
            <div id="fs-go-checklist" style={{ scrollMarginTop: 12 }}>
              <ChecklistCard job={askedOnly(job)} onToggle={onToggleTask} onPhoto={onTaskPhoto} onAnswer={onTaskAnswer} onText={onTaskText} />
            </div>
            {below}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            {side}
            {clock && <div className="wf-only-wide">{clock}</div>}
          </div>
        </div>
      </div>

      {bottom && (
        <div className="wf-sticky-bottom" style={{
          position: 'sticky', bottom: 0, marginTop: 16, padding: '12px 0 calc(12px + env(safe-area-inset-bottom))',
          background: 'linear-gradient(180deg, rgba(246,244,239,0) 0%, var(--wf-surface) 30%)',
        }}>
          {bottom}
        </div>
      )}
    </div>
  );
}
