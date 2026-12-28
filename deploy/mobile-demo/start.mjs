import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

if (process.env.POSPAY_MOBILE_DEMO !== '1' || process.env.DATABASE_URL || process.env.DATABASE_PRIVILEGED_URL) {
  throw new Error('Android beta must use its own demo database')
}
const key = name => readFileSync('/keys/' + name, 'utf8')
const db = '@demo-db:5432/pospay_android_demo'
Object.assign(process.env, {
  DATABASE_URL: 'postgres://demo_login:' + key('tenant') + db,
  DATABASE_PRIVILEGED_URL: 'postgres://demo_service:' + key('privileged') + db,
  DATABASE_APP_ROLE: 'app_user',
  NEXTAUTH_SECRET: key('auth'),
  INTERNAL_API_SECRET: key('internal'),
  MOBILE_API_HOST: 'api.pospay.systems',
  NEXTAUTH_URL: 'https://api.pospay.systems',
  NEXT_PUBLIC_APP_URL: 'https://api.pospay.systems',
})
createRequire(import.meta.url)('../../server.js')
