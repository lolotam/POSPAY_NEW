/** @jest-environment node */

import { ENTITY_CONFIGS } from '../entity-config'
import { generateCsv, generateTemplate } from '../export-utils'
import { parseCsv } from '../import-utils'

const fields = ENTITY_CONFIGS.customers.fields.filter(({ key }) => ['name', 'phone', 'notes'].includes(key))
const customers = [
  { name: 'عميلة "الندى", فرع أول\r\nرقم متابعة Number 03-04', phone: '00003104', notes: 'موعد "مسائي", الطابق الثاني' },
  { name: 'عميلة ضابطة', phone: '00003105', notes: 'سجل ثانٍ' },
]

it.each(['export', 'template with instructions', 'template with instructions removed'] as const)(
  'retains quoted, multiline customer records in a %s',
  async (source) => {
    const exported = generateCsv(customers, fields)
    const template = await generateTemplate(fields, 'csv', 'Customers', false)
    expect(typeof template).toBe('string')
    const templateText = String(template)
    const dataRows = exported.slice(exported.indexOf('\n') + 1)
    const headers = templateText.slice(0, templateText.indexOf('\n'))
    const nameKey = source === 'export' ? 'Name' : 'Name *'
    const csv = source === 'export' ? exported : `${source === 'template with instructions' ? templateText : headers}\n${dataRows}`
    expect(parseCsv(csv)).toEqual(customers.map(({ name, phone, notes }) => ({ [nameKey]: name, Phone: phone, Notes: notes })))
  },
)
