import { createHash } from 'node:crypto'

/**
 * Parses a unit label the same way the database function uom_unit_definition does.
 * Used to prelock vocabulary namespaces and to resolve a label to its unit row.
 */
export interface DerivedUnitDefinition {
  code: string
  nameEn: string
  nameAr: string
}

const VOCABULARY: Array<{ code: string; nameEn: string; nameAr: string; aliases: readonly string[] }> = [
  { code: 'pcs', nameEn: 'Piece', nameAr: 'قطعة', aliases: ['pcs', 'piece', 'pieces', 'قطعة', 'قطع', 'حبة', 'حبات'] },
  { code: 'kg', nameEn: 'Kilogram', nameAr: 'كيلوغرام', aliases: ['kg', 'kilogram', 'kilograms', 'kilo', 'kilos', 'كيلوغرام', 'كيلوغرامات', 'كيلو', 'كجم'] },
  { code: 'g', nameEn: 'Gram', nameAr: 'غرام', aliases: ['g', 'gram', 'grams', 'غرام', 'غرامات', 'جرام', 'جرامات', 'جم'] },
  { code: 'mg', nameEn: 'Milligram', nameAr: 'مليغرام', aliases: ['mg', 'milligram', 'milligrams', 'مليغرام', 'مليجرام', 'ملغ'] },
  { code: 'litre', nameEn: 'Litre', nameAr: 'لتر', aliases: ['l', 'litre', 'liter', 'litres', 'liters', 'لتر', 'ليتر'] },
  { code: 'ml', nameEn: 'Millilitre', nameAr: 'ملليلتر', aliases: ['ml', 'millilitre', 'milliliter', 'millilitres', 'milliliters', 'ملليلتر', 'مل'] },
  { code: 'carton', nameEn: 'Carton', nameAr: 'كرتون', aliases: ['carton', 'cartons', 'كرتون', 'كرتونة'] },
  { code: 'box', nameEn: 'Box', nameAr: 'صندوق', aliases: ['box', 'boxes', 'صندوق', 'صناديق', 'علبة', 'علب'] },
  { code: 'pack', nameEn: 'Pack', nameAr: 'عبوة', aliases: ['pack', 'packs', 'عبوة', 'عبوات'] },
  { code: 'dozen', nameEn: 'Dozen', nameAr: 'درزن', aliases: ['dozen', 'dozens', 'درزن', 'دزينة'] },
  { code: 'bottle', nameEn: 'Bottle', nameAr: 'زجاجة', aliases: ['bottle', 'bottles', 'زجاجة', 'زجاجات', 'قارورة'] },
  { code: 'bag', nameEn: 'Bag', nameAr: 'كيس', aliases: ['bag', 'bags', 'كيس', 'أكياس'] },
  { code: 'roll', nameEn: 'Roll', nameAr: 'لفة', aliases: ['roll', 'rolls', 'لفة', 'لفات'] },
  { code: 'metre', nameEn: 'Metre', nameAr: 'متر', aliases: ['metre', 'meter', 'metres', 'meters', 'متر', 'أمتار'] },
  { code: 'cm', nameEn: 'Centimetre', nameAr: 'سنتيمتر', aliases: ['cm', 'centimetre', 'centimeter', 'سنتيمتر'] },
  { code: 'mm', nameEn: 'Millimetre', nameAr: 'مليمتر', aliases: ['mm', 'millimetre', 'millimeter', 'مليمتر'] },
  { code: 'tray', nameEn: 'Tray', nameAr: 'صينية', aliases: ['tray', 'trays', 'صينية', 'صواني'] },
]

/** PostgreSQL left(text, n) counts characters, not UTF-16 code units. */
export function leftChars(value: string, count: number): string {
  return Array.from(value).slice(0, count).join('')
}

export function isNonAsciiText(value: string): boolean {
  return Buffer.byteLength(value, 'utf8') !== Array.from(value).length
}

export function normalizeUnitCodeText(value: string): string {
  return value.trim().toLowerCase()
}

export function deriveUnitDefinition(labelInput: string | null | undefined): DerivedUnitDefinition {
  const label = (labelInput ?? '').trim()
  if (label === '') return { code: 'pcs', nameEn: 'Piece', nameAr: 'قطعة' }
  const normalized = label.toLowerCase()
  for (const entry of VOCABULARY) {
    if (entry.aliases.includes(normalized)) {
      const nameAr = isNonAsciiText(label) ? leftChars(label, 100) : entry.nameAr
      return { code: entry.code, nameEn: entry.nameEn, nameAr }
    }
  }
  const name = leftChars(label, 100)
  return {
    code: leftChars(label, 50),
    nameEn: name,
    nameAr: isNonAsciiText(label) ? name : name,
  }
}

/** The unit-code namespace keys the migration trigger locks for a label. */
export function unitLabelLockValues(labelInput: string | null | undefined): string[] {
  const label = (labelInput ?? '').trim()
  const def = deriveUnitDefinition(label)
  const own = leftChars(label, 50)
  const suffix = leftChars(leftChars(label, 50), 41) + '-' + createHash('md5').update(label.toLowerCase()).digest('hex').slice(0, 8)
  const values = [def.code]
  const push = (value: string) => {
    if (value.trim() === '') return
    if (values.some(existing => normalizeUnitCodeText(existing) === normalizeUnitCodeText(value))) return
    values.push(value)
  }
  if (own !== '' && normalizeUnitCodeText(own) !== normalizeUnitCodeText(def.code)) push(own)
  if (label !== '' && isNonAsciiText(label)) push(suffix)
  return values
}

export function unitCodeNamespaceEntries(labelInput: string | null | undefined): Array<{ kind: 'unit-code'; value: string }> {
  return unitLabelLockValues(labelInput).map(value => ({ kind: 'unit-code' as const, value }))
}
