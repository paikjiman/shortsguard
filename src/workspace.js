import { constants } from 'node:fs';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';

export const maxBytes = 2 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
const statOptions = { bigint: true };

function sameFile(first, second) {
  return first.dev === second.dev && first.ino === second.ino;
}

function checkFile(info, expected) {
  if (!info.isFile() || info.nlink !== 1n || info.size > maxBytes ||
      (expected && (!sameFile(info, expected) || info.size !== expected.size ||
        info.mtimeNs !== expected.mtimeNs || info.ctimeNs !== expected.ctimeNs))) {
    throw Error('Invalid or changed file.');
  }
}

export async function workspace(directory) {
  if (!directory || !path.isAbsolute(directory) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(directory))) {
    throw Error('Use an absolute local directory for --root.');
  }
  try {
    const absolute = path.resolve(directory);
    const info = await lstat(absolute, statOptions);
    const root = await realpath(absolute);
    if (!info.isDirectory() || !sameFile(info, await lstat(root, statOptions))) throw Error();
    return { root, info };
  } catch {
    throw Error('Choose an existing directory without links for --root.');
  }
}

async function locate({ root, info }, file, expectedParent) {
  const parts = file.split('/');
  if (!/\.ass$/i.test(file) || parts.some(part => !part || /[. ]$/.test(part) ||
      /[\\:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(part) || reserved.test(part))) {
    throw Error('Invalid relative ASS path.');
  }
  let directory = await lstat(root, statOptions);
  if (!directory.isDirectory() || !sameFile(info, directory)) throw Error('Root changed.');
  const name = parts.pop();
  let parent = root;
  for (const part of parts) {
    parent = path.join(parent, part);
    directory = await lstat(parent, statOptions);
    if (!directory.isDirectory()) throw Error('Invalid subdirectory.');
  }
  if ((expectedParent && !sameFile(directory, expectedParent)) || path.relative(parent, await realpath(parent))) {
    throw Error('Directory changed.');
  }
  return { filename: path.join(parent, name), directory };
}

async function currentFile(project, file, directory) {
  const { filename } = await locate(project, file, directory);
  if (path.relative(filename, await realpath(filename))) throw Error('Unexpected file path.');
  return lstat(filename, statOptions);
}

export async function readCaption(project, file) {
  const { filename, directory } = await locate(project, file);
  const info = await lstat(filename, statOptions);
  checkFile(info);
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    checkFile(await handle.stat(statOptions), info);
    checkFile(await currentFile(project, file, directory), info);
    const bytes = Buffer.alloc(Number(info.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw Error('Unexpected end of file.');
      offset += bytesRead;
    }
    checkFile(await handle.stat(statOptions), info);
    checkFile(await currentFile(project, file, directory), info);
    return {
      source: decoder.decode(bytes), directory,
      identity: `${directory.dev}:${directory.ino}:${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`
    };
  } finally {
    await handle.close();
  }
}

export async function outputAvailable(project, file, directory) {
  const { filename } = await locate(project, file, directory);
  try {
    await lstat(filename);
    return false;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
}

export async function writeCopy(project, file, directory, text, signal) {
  const { filename } = await locate(project, file, directory);
  signal.throwIfAborted();
  const handle = await open(filename, 'wx', 0o600);
  let info;
  try {
    info = await handle.stat(statOptions);
    checkFile(await currentFile(project, file, directory), info);
    signal.throwIfAborted();
    await handle.writeFile(text, { encoding: 'utf8', signal });
    const written = await handle.stat(statOptions);
    if (written.size !== BigInt(Buffer.byteLength(text))) throw Error('Incomplete copy.');
    checkFile(await currentFile(project, file, directory), written);
    signal.throwIfAborted();
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    const current = await currentFile(project, file, directory).catch(() => null);
    if (info && current?.isFile() && sameFile(info, current)) await unlink(filename);
    throw error;
  }
}
