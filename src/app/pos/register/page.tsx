import { redirect } from 'next/navigation'
export const metadata = { manifest: '/pos/manifest.webmanifest' }
export default function RegisterLaunch() {
  redirect('/pos-register.html')
}
