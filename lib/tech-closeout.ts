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
  if (!value.startsWith(`${HEADER}\n`)) return { closeout: EMPTY_TECH_CLOSEOUT, notes: value };
  const field = (label: string) => value.match(new RegExp(`^${label}: (.*)$`, 'm'))?.[1]?.trim() ?? '';
  const complete = field('Job complete');
  const missing = field('Anything missing');
  const summary = /^Still outstanding: ([\s\S]*?)\nOn-site contact: ([^\n]*)\n\nAdditional notes:(?:\n|$)/m.exec(value);
  const outstanding = summary?.[1].trim() ?? field('Still outstanding');
  return {
    closeout: {
      complete: complete === 'Yes' || complete === 'No' ? complete : '',
      missing: missing === 'Yes' || missing === 'No' ? missing : '',
      outstanding: outstanding === 'None' ? '' : outstanding,
      contact: summary?.[2].trim() ?? field('On-site contact'),
    },
    notes: summary ? value.slice(summary.index + summary[0].length).trim() : '',
  };
}
