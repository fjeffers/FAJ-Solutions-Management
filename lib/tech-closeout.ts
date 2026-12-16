export type TechCloseout = {
  complete: '' | 'Yes' | 'No';
  missing: '' | 'Yes' | 'No';
  outstanding: string;
  contact: string;
};

export const EMPTY_TECH_CLOSEOUT: TechCloseout = {
  complete: '',
  missing: '',
  outstanding: '',
  contact: '',
};

const HEADER = 'Job closeout summary';
const NOTES = 'Additional notes';

export function techCloseoutMissing(closeout: TechCloseout): string[] {
  const missing: string[] = [];
  if (!closeout.complete) missing.push('Answer: Is the job complete?');
  if (!closeout.missing) missing.push('Answer: Is anything missing?');
  if ((closeout.complete === 'No' || closeout.missing === 'Yes') && !closeout.outstanding.trim()) {
    missing.push('Describe what is still outstanding');
  }
  if (!closeout.contact.trim()) missing.push('Enter the on-site contact');
  return missing;
}

export function buildTechCloseout(closeout: TechCloseout, notes: string): string {
  const outstanding = closeout.outstanding.trim()
    || (closeout.complete === 'Yes' && closeout.missing === 'No' ? 'None' : '');
  return [
    HEADER,
    `Job complete: ${closeout.complete}`,
    `Anything missing: ${closeout.missing}`,
    `Still outstanding: ${outstanding}`,
    `On-site contact: ${closeout.contact.trim()}`,
    '',
    `${NOTES}:`,
    notes.trim(),
  ].join('\n').trim();
}

export function parseTechCloseout(value: string): { closeout: TechCloseout; notes: string } {
  const summary = /^Job closeout summary\nJob complete: ([^\n]*)\nAnything missing: ([^\n]*)\nStill outstanding: ([\s\S]*?)\nOn-site contact: ([^\n]*)\n\nAdditional notes:(?:\n|$)/.exec(value);
  if (!summary) return { closeout: EMPTY_TECH_CLOSEOUT, notes: value };
  const [prefix, rawComplete, rawMissing, outstanding, contact] = summary;
  const complete = rawComplete.trim();
  const missing = rawMissing.trim();
  if ((complete !== 'Yes' && complete !== 'No' && complete !== '')
    || (missing !== 'Yes' && missing !== 'No' && missing !== '')) {
    return { closeout: EMPTY_TECH_CLOSEOUT, notes: value };
  }
  return {
    closeout: {
      complete,
      missing,
      outstanding: outstanding.trim() === 'None' ? '' : outstanding.trim(),
      contact: contact.trim(),
    },
    notes: value.slice(prefix.length).trim(),
  };
}
