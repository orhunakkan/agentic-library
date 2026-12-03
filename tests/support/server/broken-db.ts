import type { Pool } from '~/server/db'

/**
 * A database that has gone away: any query on it throws "the database went away". A test hands it to the code under
 * test through `vi.mocked(getDb)`, usually after the real one has served the session lookup.
 */
export const brokenPool = (() => {
  throw new Error('the database went away')
}) as unknown as Pool
