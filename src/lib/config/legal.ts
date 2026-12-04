/**
 * Legal entity details shown on the Privacy and Terms pages.
 * PLACEHOLDER values: the owner replaces them here, in one place.
 *
 * The pages read every such value from this object, so a change here reaches
 * both pages and both languages. A `null` address or phone is not shown at all.
 */
export const LEGAL_ENTITY = {
  name: 'PosPay', // PLACEHOLDER: registered legal entity name, owner to confirm
  governingLaw: { en: 'the State of Kuwait', ar: 'دولة الكويت' }, // PLACEHOLDER: to be confirmed
  courts: { en: 'the courts of the State of Kuwait', ar: 'محاكم دولة الكويت' }, // PLACEHOLDER
  registeredAddress: null as string | null, // PLACEHOLDER: owner to supply; not shown while null
  phone: null as string | null, // PLACEHOLDER: owner to supply; not shown while null
  lastUpdated: '2026-12-04',
} as const
