// @vitest-environment jsdom
//
// The work order's header shows the hours as billed, with the office's changes,
// over the techs' own clock (Fred, 2026-10-24: "i updated the time loge but it
// did not reflect in the work order").
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { wfJobFromOwner, type WfTask } from '@/lib/wf';
import { ChecklistCard, DetailHeader, InventoryCard } from './WfJobDetail';
import CloseoutCard from './Closeout';

const job = wfJobFromOwner({ id: 'wo', wo_number: '19101401', title: 'LDS Site', wo_status: 'In Progress', contractor_names: ['Paul Gibbs'] } as never);
afterEach(cleanup);

describe('DetailHeader', () => {
  it('shows the hours as billed first when the office has them', () => {
    render(<DetailHeader job={job} ownerView loggedMs={0} billedHours={42.6} />);
    expect(screen.getByText('Hours on site: 42.60 h (as billed)')).toBeTruthy();
    expect(screen.getByText("Techs' clock: 0m")).toBeTruthy();
  });
  it('shows the time logged alone otherwise', () => {
    render(<DetailHeader job={job} ownerView loggedMs={3_600_000} />);
    expect(screen.getByText(/^Time logged: 1h/)).toBeTruthy();
  });
});

const inventoryPhoto = (overrides: Partial<WfTask>): WfTask => ({
  id: 'task',
  label: 'Task',
  category: '',
  done: false,
  groupId: '',
  groupTitle: '',
  groupDetails: '',
  groupColors: [],
  section: 'inventory',
  kind: 'photo',
  photoLabel: '',
  required: false,
  inventoryStatus: null,
  note: '',
  answer: null,
  ...overrides,
});

describe('InventoryCard', () => {
  it('keeps the BOM photo separate and combines optional inventory uploads', () => {
    const photos = Array.from({ length: 5 }, (_, index) => inventoryPhoto({
      id: `inventory-photo-${index + 1}`,
      label: `Overall inventory photo ${index + 1}`,
    }));
    const onPhoto = vi.fn();
    render(<InventoryCard
      job={{
        tasks: [
          inventoryPhoto({ id: 'bom', label: 'Photo of bill of materials', required: true }),
          ...photos,
        ],
      } as typeof job}
      onPhoto={onPhoto}
      queuedPhotoTaskIds={[photos[0].id]}
    />);

    expect(screen.getByText('Photo of bill of materials')).toBeTruthy();
    expect(screen.getByText('Inventory photos')).toBeTruthy();
    expect(screen.getByText('Optional · 1 of 5 uploaded')).toBeTruthy();
    expect(screen.queryByText('Overall inventory photo 1')).toBeNull();

    const file = new File(['photo'], 'inventory.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Add inventory photo'), { target: { files: [file] } });
    expect(onPhoto).toHaveBeenCalledWith(photos[1], file, 'camera');

    const libraryFile = new File(['other photo'], 'inventory-2.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getAllByLabelText('Upload from phone').at(-1)!, { target: { files: [libraryFile] } });
    expect(onPhoto).toHaveBeenCalledWith(photos[1], libraryFile, 'library');
  });
});

describe('ChecklistCard', () => {
  it('keeps a required text field inside its task card and saves it on blur', () => {
    const task = inventoryPhoto({
      id: 'site-contact',
      label: 'Site contact name',
      section: 'work',
      kind: 'text',
      groupId: 'check-in',
      groupTitle: 'Check in with the onsite contact',
      required: true,
    });
    const onText = vi.fn();
    render(<ChecklistCard job={{ ...job, tasks: [task] }} onText={onText} />);

    const input = screen.getByLabelText('Site contact name');
    expect(input.getAttribute('required')).not.toBeNull();
    fireEvent.change(input, { target: { value: 'Jordan Smith' } });
    fireEvent.blur(input);
    expect(onText).toHaveBeenCalledWith(task, 'Jordan Smith');
  });

  it.each([1, 2])('previews only the %i required photos before Yes is selected', (count) => {
    const group = { section: 'work', groupId: 'proof', groupTitle: 'Proof' } as const;
    const question = inventoryPhoto({ ...group, id: 'question', kind: 'yes_no', required: true });
    const photos = Array.from({ length: count }, (_, i) =>
      inventoryPhoto({ ...group, id: `proof-${i}`, label: `Required proof ${i}`, required: true }));
    const optional = inventoryPhoto({ ...group, id: 'optional', label: 'Optional proof' });

    render(<ChecklistCard job={{ ...job, tasks: [question, ...photos, optional] }} onPhoto={vi.fn()} />);

    expect(screen.getByText(`${count} ${count === 1 ? 'photo' : 'photos'} required after Yes`)).toBeTruthy();
    expect(screen.queryByText('Take photo')).toBeNull();
  });

  it('shows required photo controls after the group question is answered', () => {
    const question = inventoryPhoto({
      id: 'backboard-question',
      label: 'Is the backboard mounted?',
      section: 'work',
      kind: 'yes_no',
      groupId: 'backboard',
      groupTitle: 'Backboard',
      required: true,
      answer: 'yes',
      done: true,
    });
    const photo = inventoryPhoto({
      id: 'backboard-photo',
      label: 'Required wide-angle backboard photo',
      section: 'work',
      groupId: 'backboard',
      groupTitle: 'Backboard',
      required: true,
    });

    render(<ChecklistCard job={{ tasks: [question, photo] } as typeof job} onPhoto={vi.fn()} />);

    expect(screen.getByText('Required work and photo deliverables')).toBeTruthy();
    expect(screen.getByText('Required wide-angle backboard photo')).toBeTruthy();
    expect(screen.getByText('Take photo')).toBeTruthy();
    expect(screen.getByText('Upload from phone')).toBeTruthy();
  });

  it('shows a required explanation instead of photos when a deliverable is No', () => {
    const question = inventoryPhoto({
      id: 'cable-question', label: 'Was the cable run completed?', section: 'work', kind: 'yes_no',
      groupId: 'cable-run', groupTitle: 'Cable run', required: true, answer: 'no', done: true,
    });
    const photo = inventoryPhoto({
      id: 'cable-photo', label: 'Required cable run photo', section: 'work',
      groupId: 'cable-run', groupTitle: 'Cable run', required: true,
    });
    const onAnswer = vi.fn();
    render(<ChecklistCard job={{ tasks: [question, photo] } as typeof job} onPhoto={vi.fn()} onAnswer={onAnswer} />);

    expect(screen.getByRole('button', { name: '☑ No' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Required cable run photo')).toBeNull();
    expect(screen.queryByText('Take photo')).toBeNull();
    const explanation = screen.getByLabelText('Explanation for Cable run');
    expect(explanation.getAttribute('required')).not.toBeNull();
    fireEvent.change(explanation, { target: { value: 'Customer did not authorize the run' } });
    fireEvent.blur(explanation);
    expect(onAnswer).toHaveBeenCalledWith(question, 'no', 'Customer did not authorize the run');
    onAnswer.mockClear();
    fireEvent.change(explanation, { target: { value: 'Ceiling access was locked' } });
    const no = screen.getByRole('button', { name: '☑ No' });
    fireEvent.blur(explanation, { relatedTarget: no });
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.focus(no);
    fireEvent.blur(no);
    expect(onAnswer).toHaveBeenCalledWith(question, 'no', 'Ceiling access was locked');
    onAnswer.mockClear();
    fireEvent.change(explanation, { target: { value: 'Changed again' } });
    fireEvent.blur(explanation, { relatedTarget: no });
    fireEvent.focus(no);
    fireEvent.click(no);
    fireEvent.blur(no);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(question, null, '');
  });
});

describe('CloseoutCard', () => {
  it('hides the legacy deliverable checkmarks when detailed tasks replace them', () => {
    const { rerender } = render(<CloseoutCard job={job} items={[]} canEdit={false} />);
    expect(screen.queryByText('Deliverables')).toBeNull();
    expect(screen.getByText('Delays')).toBeTruthy();

    rerender(<CloseoutCard job={job} items={['Legacy deliverable']} canEdit={false} />);
    expect(screen.getByText('Deliverables')).toBeTruthy();
    expect(screen.getByText('Legacy deliverable')).toBeTruthy();
  });
});
