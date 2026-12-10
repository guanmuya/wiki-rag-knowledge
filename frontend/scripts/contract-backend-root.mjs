import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const SIBLING_BACKEND_ENV = 'WRK_CONTRACT_ALLOW_SIBLING_BACKEND'

export function hasBackendSource(root, exists = existsSync) {
  return (
    exists(join(root, 'backend', 'app')) &&
    exists(join(root, 'backend', 'app', 'serializers.py'))
  )
}

export function resolveBackendRoot({ root, env = process.env, exists = existsSync } = {}) {
  if (!root) throw new TypeError('root is required')
  if (hasBackendSource(root, exists)) return root

  const siblingRoot = resolve(root, '..', 'model-sync-backend')
  const allowed = env[SIBLING_BACKEND_ENV] === '1'
  if (allowed && hasBackendSource(siblingRoot, exists)) return siblingRoot
  return root
}
