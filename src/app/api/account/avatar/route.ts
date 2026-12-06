import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import crypto from 'crypto'
import { logError } from '@/lib/ai/error-logger'
import { uploadToR2, deleteFromR2, keyFromUrl } from '@/lib/files'
import { checkUploadedFileType } from '@/lib/uploads/file-signature'

// Allowed MIME types. The stored extension comes from the detected content, never from
// the MIME type or the file name the client sent.
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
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

    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'File too large. Maximum 2MB' }, { status: 400 })
    }

    const accountId = session.user.accountId
    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)
    // The real type comes from the bytes, never from the MIME type the client sent.
    const typeCheck = checkUploadedFileType({ name: file.name, type: file.type, buffer }, ALLOWED_TYPES)
    if (!typeCheck.valid) {
      return NextResponse.json({ error: typeCheck.error, code: typeCheck.code }, { status: 400 })
    }
    const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12)

    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
      columns: { avatarUrl: true }
    })

    const r2Key = `${avatarPrefix(accountId)}${hash}.${typeCheck.extension}`
    const avatarUrl = await uploadToR2(r2Key, buffer, typeCheck.mime)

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
