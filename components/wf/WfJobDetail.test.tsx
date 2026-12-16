// @vitest-environment jsdom
//
// The work order's header shows the hours as billed, with the office's changes,
// over the techs' own clock (Fred, 2026-10-24: "i updated the time loge but it
// did not reflect in the work order").
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { wfJobFromOwner, type WfTask } from '@/lib/wf';
import { DetailHeader, InventoryCard } from './WfJobDetail';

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
    expect(onPhoto).toHaveBeenCalledWith(photos[1], file);
  });
});
