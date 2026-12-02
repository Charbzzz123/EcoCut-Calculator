import { resolveSqlitePath } from '../storage/sqlite-paths';

const resolveCommunicationsDbPath = (): string =>
  resolveSqlitePath('communications.db', 'COMMUNICATIONS_DB_PATH');

export { resolveCommunicationsDbPath };
