import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const SERVER_DATA_DIRECTORY = resolve(__dirname, '..', '..', 'data');

interface SqlitePathOptions {
  workingDirectory?: string;
  serverDataDirectory?: string;
  fileExists?: (path: string) => boolean;
}

export const resolveSqlitePath = (
  fileName: string,
  environmentVariable: string,
  options: SqlitePathOptions = {},
): string => {
  const workingDirectory = options.workingDirectory ?? process.cwd();
  const configuredPath = process.env[environmentVariable]?.trim();
  if (configuredPath) {
    return resolve(workingDirectory, configuredPath);
  }

  const serverDataDirectory =
    options.serverDataDirectory ?? SERVER_DATA_DIRECTORY;
  const canonicalPath = resolve(serverDataDirectory, fileName);
  const legacyPath = resolve(workingDirectory, 'server', 'data', fileName);
  const fileExists = options.fileExists ?? existsSync;

  // Continue using an existing legacy database until the explicit migration runs.
  if (
    canonicalPath !== legacyPath &&
    !fileExists(canonicalPath) &&
    fileExists(legacyPath)
  ) {
    return legacyPath;
  }

  return canonicalPath;
};
