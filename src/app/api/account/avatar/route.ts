import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import crypto from 'crypto'
import { logError } from '@/lib/ai/error-logger'
import { uploadToR2, deleteFromR2, keyFromUrl } from '@/lib/files'

// Allowed MIME types and the stored extension for each (never trust the client file name)
const ALLOWED_TYPES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/webp', 'webp'],
])
const MAX_SIZE = 2 * 1024 * 1024 // 2MB

const avatarPrefix = (accountId: string) => `avatars/${accountId}/`
// Legacy unscoped keys (avatars/<hash>.<ext>) may be shared across accounts, so only
// delete keys under the account's own prefix; the r2-cleanup job removes unreferenced legacy ones.
const isOwnedKey = (key: string, accountId: string) => key.startsWith(avatarPrefix(accountId))

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const formData = await request.formData()
    const file = formData.get('avatar') as File | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const ext = ALLOWED_TYPES.get(file.type)
    if (!ext) {
      return NextResponse.json({ error: 'Invalid file type. Allowed: PNG, JPEG, WebP' }, { status: 400 })
    }

    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'File too large. Maximum 2MB' }, { status: 400 })
    }

    const accountId = session.user.accountId
    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)
    const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12)

    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
      columns: { avatarUrl: true }
    })

    const r2Key = `${avatarPrefix(accountId)}${hash}.${ext}`
    const avatarUrl = await uploadToR2(r2Key, buffer, file.type)

    await db.update(accounts)
      .set({ avatarUrl, updatedAt: new Date() })
      .where(eq(accounts.id, accountId))

    // Delete the old avatar only after the new one is stored and referenced
    const oldKey = account?.avatarUrl ? keyFromUrl(account.avatarUrl) : null
    if (oldKey && oldKey !== r2Key && isOwnedKey(oldKey, accountId)) {
      await deleteFromR2(oldKey)
    }

    return NextResponse.json({ avatarUrl })
  } catch (error) {
    logError('api/account/avatar', error)
    return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = session.user.accountId

    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
      columns: { avatarUrl: true }
    })

    await db.update(accounts)
      .set({ avatarUrl: null, updatedAt: new Date() })
      .where(eq(accounts.id, accountId))

    const key = account?.avatarUrl ? keyFromUrl(account.avatarUrl) : null
    if (key && isOwnedKey(key, accountId)) {
      await deleteFromR2(key)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    logError('api/account/avatar', error)
    return NextResponse.json({ error: 'Failed to remove avatar' }, { status: 500 })
  }
}
