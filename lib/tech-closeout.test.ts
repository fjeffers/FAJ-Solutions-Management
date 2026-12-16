import { describe, expect, it } from 'vitest';
import { buildTechCloseout, EMPTY_TECH_CLOSEOUT, parseTechCloseout, techCloseoutMissing } from './tech-closeout';

describe('technician closeout summary', () => {
  it('requires the standard answers and only conditionally requires outstanding work', () => {
    expect(techCloseoutMissing(EMPTY_TECH_CLOSEOUT)).toEqual([
      'Answer: Is the job complete?',
      'Answer: Is anything missing?',
      'Enter the on-site contact',
    ]);
    expect(techCloseoutMissing({ complete: 'No', missing: 'Yes', outstanding: '', contact: 'Pat' }))
      .toEqual(['Describe what is still outstanding']);
    expect(techCloseoutMissing({ complete: 'Yes', missing: 'No', outstanding: '', contact: 'Pat' })).toEqual([]);
  });

  it('builds and restores a client-ready summary', () => {
    const closeout = { complete: 'No' as const, missing: 'Yes' as const, outstanding: 'Two jacks', contact: 'Pat Smith' };
    const report = buildTechCloseout(closeout, 'Client approved return visit.');
    expect(report).toContain('Job complete: No');
    expect(report).toContain('Still outstanding: Two jacks');
    expect(parseTechCloseout(report)).toEqual({ closeout, notes: 'Client approved return visit.' });
  });

  it('keeps older narrative notes as additional notes', () => {
    expect(parseTechCloseout('Installed and tested.')).toEqual({
      closeout: EMPTY_TECH_CLOSEOUT,
      notes: 'Installed and tested.',
    });
  });

  it('round-trips multiline outstanding work separately from the contact and notes', () => {
    const closeout = {
      complete: 'No' as const, missing: 'Yes' as const,
      outstanding: 'Test two jacks.\n\nLabel the rack.\nPhotograph the patch panel.',
      contact: 'Pat Smith',
    };
    const notes = 'Client approved return visit.\nBring extra labels.';
    expect(parseTechCloseout(buildTechCloseout(closeout, notes))).toEqual({ closeout, notes });
  });

  it('keeps a notes heading inside outstanding work on repeated saves', () => {
    const closeout = {
      complete: 'No' as const, missing: 'Yes' as const,
      outstanding: 'Test two jacks.\nOn-site contact: ask for the manager\nAdditional notes:\nBring extra labels.',
      contact: 'Pat Smith',
    };
    for (const notes of ['', 'Client approved return visit.']) {
      const report = buildTechCloseout(closeout, notes);
      const restored = parseTechCloseout(report);
      expect(restored).toEqual({ closeout, notes });
      expect(buildTechCloseout(restored.closeout, restored.notes)).toBe(report);
    }
  });

  it('preserves the entire edited summary when the notes delimiter is missing its blank line', () => {
    const report = buildTechCloseout(
      { complete: 'No', missing: 'Yes', outstanding: 'Label the rack.', contact: 'Pat Smith' },
      'Client approved return visit.',
    ).replace('\n\nAdditional notes:', '\nAdditional notes:');
    expect(parseTechCloseout(report)).toEqual({ closeout: EMPTY_TECH_CLOSEOUT, notes: report });
  });

  it('trims edited answers and the on-site contact without losing other text', () => {
    const closeout = { complete: 'Yes' as const, missing: 'No' as const, outstanding: '', contact: 'Pat Smith' };
    const notes = 'Client signed off.';
    const report = buildTechCloseout(closeout, notes)
      .replace('Job complete: Yes', 'Job complete:   Yes  ')
      .replace('Anything missing: No', 'Anything missing:   No  ')
      .replace('On-site contact: Pat Smith', 'On-site contact:   Pat Smith  ');
    expect(parseTechCloseout(report)).toEqual({ closeout, notes });
  });

  it('preserves the entire edited summary when either answer is unrecognized', () => {
    const report = buildTechCloseout(
      { complete: 'No', missing: 'Yes', outstanding: 'Label the rack.', contact: 'Pat Smith' },
      'Client approved return visit.',
    );
    for (const invalid of [
      report.replace('Job complete: No', 'Job complete:  Almost  '),
      report.replace('Anything missing: Yes', 'Anything missing:  Checking  '),
    ]) {
      expect(parseTechCloseout(invalid)).toEqual({ closeout: EMPTY_TECH_CLOSEOUT, notes: invalid });
    }
  });
});
