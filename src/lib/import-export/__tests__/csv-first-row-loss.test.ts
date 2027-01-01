/** @jest-environment node */

import { ENTITY_CONFIGS } from '../entity-config'
import { generateCsv, generateTemplate } from '../export-utils'
import { parseCustomerCsv, validateRows } from '../import-utils'

const config = ENTITY_CONFIGS.customers
const fields = config.fields.filter(({ key }) => key === 'name' || key === 'phone')
const second = { name: 'عميل ثانٍ', phone: '00003105' }

it.each(['Number', 'string', 'required'])('retains the first customer when the name contains %s', async (word) => {
  const customers = [{ name: `عينة 03-04 ${word}`, phone: '00003104' }, second]
  const csv = generateCsv(customers, fields)
  const expected = customers.map(({ name, phone }) => ({ Name: name, Phone: phone }))
  const parsed = await parseCustomerCsv(csv, 'salon')
  expect(parsed).toEqual(expected)

  const mapping = { Name: 'name', Phone: 'phone' }
  for (const mode of ['insert', 'update'] as const) {
    const result = validateRows(parsed, config, mapping, mode, 'salon')
    expect(result.invalidRows).toEqual([])
    expect(result.validRows.map(({ data }) => ({ name: data.name, phone: data.phone }))).toEqual(customers)
  }
})

it('omits the generated instruction row without consuming the following customer', async () => {
  const template = await generateTemplate(fields, 'csv', 'Customers', false)
  const customer = { name: 'عينة بعد التعليمات Number', phone: '00003104' }
  const csv = `${template}\n${customer.name},${customer.phone}\n${second.name},${second.phone}`
  expect(await parseCustomerCsv(csv, 'salon')).toEqual([customer, second].map(({ name, phone }) => ({ 'Name *': name, Phone: phone })))
})

it('keeps the same customers and zero-prefixed phones when validating the exported CSV again for update', async () => {
  const customers = [{ name: 'عينة إعادة القراءة', phone: '00003104' }, second]
  const csv = generateCsv(customers, fields)
  const mapping = { Name: 'name', Phone: 'phone' }
  const parsed = await parseCustomerCsv(csv, 'salon')
  const insert = validateRows(parsed, config, mapping, 'insert', 'salon')
  const update = validateRows(parsed, config, mapping, 'update', 'salon')
  for (const result of [insert, update]) {
    expect(result.invalidRows).toEqual([])
    expect(result.validRows.map(({ data }) => ({ name: data.name, phone: data.phone }))).toEqual(customers)
  }
})
