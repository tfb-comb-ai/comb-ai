









export interface SchemaSearchPlan {

  fetch: boolean;

  showAllTables: boolean;

  forceOpen: (shownCount: number) => boolean;
}


export function schemaSearchPlan(
  filter: string,
  schema: string,
  opened: boolean,
): SchemaSearchPlan {
  const term = filter.trim().toLocaleLowerCase();
  const nameMatches = term !== "" && schema.toLocaleLowerCase().includes(term);
  return {
    fetch: opened || nameMatches,
    showAllTables: term === "" || nameMatches,
    forceOpen: (shownCount) => term !== "" && (nameMatches || shownCount > 0),
  };
}
