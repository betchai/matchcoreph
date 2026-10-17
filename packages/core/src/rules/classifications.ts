export interface ClassificationDefault {
  code: string;
  name: string;
  description: string;
}

/**
 * Default "Level of Shooting Experience" classifications available on match
 * creation. Unlike categories (Lady/Senior/Junior), a classification is a
 * distinct dimension that can be reported on alongside category and division.
 *
 * Stored as database rows scoped to a ruleset and never hard-coded into
 * scoring logic, so administrators may rename or extend them per ruleset.
 */
export const CLASSIFICATION_DEFAULTS: ClassificationDefault[] = [
  { code: 'CLASS_A', name: 'Experienced (Class A)', description: 'Experienced competitor — Class A.' },
  { code: 'CLASS_B', name: 'Intermediate (Class B)', description: 'Intermediate competitor — Class B.' },
  { code: 'CLASS_C', name: 'Beginner (Class C)', description: 'Beginner competitor — Class C.' },
];
