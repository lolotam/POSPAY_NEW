/** One section of a legal page. */
export interface LegalSection {
  /** The anchor of the section, so the list of sections can link to it. */
  id: string
  heading: string
  paragraphs: string[]
  bullets?: string[]
}

/** What a legal page is made of: the title, the introduction and the sections. */
export interface LegalDocument {
  title: string
  intro: string
  sections: LegalSection[]
}
