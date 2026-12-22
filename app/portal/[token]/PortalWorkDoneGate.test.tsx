// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PortalWorkDoneGate from './PortalWorkDoneGate';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the outstanding sheet from the token checkout and only confirms a successful retry', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ missing: [] }) })));
  const message = 'Send the required sign-off sheet: Customer sign-off.pdf — needs signature';
  const onStatusUpdate = vi.fn().mockResolvedValueOnce(message).mockResolvedValueOnce(null);
  render(<PortalWorkDoneGate woId="job" woNumber="1" token="token" currentStatus="In Progress"
    initialNotes="Work complete" photoRequired={false} signatureRequired={false} onStatusUpdate={onStatusUpdate} />);

  fireEvent.click(screen.getByRole('button', { name: /mark work done/i }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(onStatusUpdate).toHaveBeenCalledWith('job', 'Work Done');
  expect(screen.queryByText(/marked as work done/i)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /mark work done/i }));
  expect(await screen.findByText(/marked as work done/i)).toBeTruthy();
  expect(screen.queryByText(message)).toBeNull();
});
