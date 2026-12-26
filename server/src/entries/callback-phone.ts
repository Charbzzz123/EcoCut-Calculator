// Both queries bind the current company-scoped client as c. Match local
// North American numbers with the same number stored with a +1 prefix.
const digits = (alias: 'c' | 'other') =>
  `regexp_replace(regexp_replace(coalesce(${alias}.contact->>'phone',''),'[^0-9]','','g'),'^1([0-9]{10})$','\\1')`;

export const callbackPhoneReviewSql = `(length(${digits('c')})<10 OR EXISTS (
  SELECT 1 FROM crm_entries.clients other
  WHERE other.company_id=c.company_id AND other.id<>c.id
    AND ${digits('other')}=${digits('c')}
))`;
