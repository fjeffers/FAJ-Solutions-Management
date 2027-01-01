export type SelectableContractor = {
  id: string;
  name: string;
  on_hold?: boolean;
};

export function selectableContractors<T extends SelectableContractor>(
  contractors: T[],
  keep: string[] = [],
): T[] {
  const selected = new Set(keep);
  return contractors.filter((contractor) => (
    !contractor.on_hold
    || selected.has(contractor.id)
    || selected.has(contractor.name)
  ));
}
