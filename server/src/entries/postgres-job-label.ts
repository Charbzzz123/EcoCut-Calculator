// Use the opportunity snapshot (alias o) for both display and search.
// Historical imports may predate displayLabel and clientNameSnapshot.
export const jobLabelSql = `coalesce(nullif(trim(o.legacy_entry->>'displayLabel'),''),
  nullif(concat_ws(' - ',
    coalesce(nullif(trim(o.legacy_entry->>'clientNameSnapshot'),''),
      nullif(trim(concat_ws(' ',o.legacy_entry#>>'{form,firstName}',o.legacy_entry#>>'{form,lastName}')),'')),
    nullif(trim(o.legacy_entry#>>'{form,jobType}'),'')),''),o.id)`;
