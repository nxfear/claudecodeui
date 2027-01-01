import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createFileTreeService } from '@/modules/file-tree/file-tree.service.js';
import type { FileTreeFileSystem, FileTreeNode, FileTreeServices } from '@/shared/types.js';

/**
 * The Files tab reads one folder at a time and searches on the server. Run on a
 * real folder, because links and what is read from disk are the point here.
 */
async function withProject(
  files: string[],
  run: (context: { root: string; service: FileTreeServices; readDirectories: string[] }) => Promise<void>,
  configuredRoot = (root: string) => root,
): Promise<void> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'file-tree-lazy-')));
  const root = path.join(base, 'project');
  const readDirectories: string[] = [];
  await fs.mkdir(root);
  for (const file of files) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), '');
  }
  const unused = async (): Promise<never> => { throw new Error('unexpected write'); };
  const fileSystem: FileTreeFileSystem = {
    access: (target) => fs.access(target),
    stat: (target) => fs.stat(target),
    lstat: (target) => fs.lstat(target),
    openDirectory: async function* (directory) {
      readDirectories.push(path.relative(root, directory));
      yield* await fs.opendir(directory);
    },
    realpath: (target) => fs.realpath(target),
    readTextFile: (target) => fs.readFile(target, 'utf8'),
    createReadStream: (target) => createReadStream(target),
    writeTextFile: unused, makeDirectory: unused, rename: unused, removeDirectory: unused, unlink: unused, copyFile: unused,
  };
  const service = createFileTreeService({
    fileSystem,
    projects: { getProjectPathById: async () => configuredRoot(root) },
    workspace: {
      rootPath: root,
      validatePath: async () => ({ valid: true }),
      resolveReadOnlyRootPath: async () => null,
    },
    resolveMimeType: () => 'text/plain',
    fileSystemConcurrency: 4,
    logger: { error: () => undefined },
  });
  try {
    await run({ root, service, readDirectories });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

const outline = (nodes: FileTreeNode[]): unknown[] =>
  nodes.map((node) => (node.children ? { [node.name]: outline(node.children) } : node.name));

test('a shallow listing reads one folder, and marks folders as not read', async () => {
  await withProject(['a/deep/x.ts', 'a/y.ts', 'README.md'], async ({ root, service, readDirectories }) => {
    const top = await service.listProjectFiles('p', { respectGitignore: true, shallow: true });
    assert.deepEqual(outline(top), ['a', 'README.md']);
    assert.equal('children' in top[0], false);
    assert.deepEqual(readDirectories, ['']);

    const folder = await service.listProjectFiles('p', {
      respectGitignore: true, shallow: true, directoryPath: path.join(root, 'a'),
    });
    assert.deepEqual(outline(folder), ['deep', 'y.ts']);
    assert.deepEqual(readDirectories, ['', 'a']);

    const whole = await service.listProjectFiles('p', { respectGitignore: true, directoryPath: path.join(root, 'a') });
    assert.deepEqual(outline(whole), [{ deep: ['x.ts'] }, 'y.ts']);
  });
});

test('the ignore rules of the project root apply in a folder listed on its own', async () => {
  await withProject(['a/out/x.js', 'a/keep.ts', 'a/node_modules/m.js'], async ({ root, service }) => {
    await fs.writeFile(path.join(root, '.gitignore'), 'a/out/\n');
    const folder = await service.listProjectFiles('p', {
      respectGitignore: true, shallow: true, directoryPath: path.join(root, 'a'),
    });
    assert.deepEqual(outline(folder), ['keep.ts']);
  });
});

test('a folder outside the project is not listed, also not through a link', async () => {
  await withProject(['README.md'], async ({ root, service }) => {
    const outside = path.join(path.dirname(root), 'outside');
    await fs.mkdir(outside);
    await fs.symlink(outside, path.join(root, 'link'));
    const list = (directoryPath: string) => service.listProjectFiles('p', { respectGitignore: true, shallow: true, directoryPath });

    await assert.rejects(list(outside), { code: 'PATH_OUTSIDE_PROJECT' });
    await assert.rejects(list(path.join(root, '..', 'outside')), { code: 'PATH_OUTSIDE_PROJECT' });
    await assert.rejects(list(path.join(root, 'link')), { code: 'PATH_OUTSIDE_PROJECT' });
    await assert.rejects(list(path.join(root, 'gone')), { code: 'DIRECTORY_NOT_FOUND' });
    await assert.rejects(list(path.join(root, 'README.md')), { code: 'NOT_A_DIRECTORY' });
  });
});

test('a search returns matches inside the folders that lead to them', async () => {
  await withProject(
    ['src/deep/Target.ts', 'src/other.ts', 'target-dir/inside.ts', 'node_modules/target.js'],
    async ({ service }) => {
      const result = await service.searchProjectFiles('p', { query: ' target ', respectGitignore: true });
      assert.deepEqual(outline(result.files), [{ src: [{ deep: ['Target.ts'] }] }, 'target-dir']);
      assert.equal(result.truncated, false);
      assert.deepEqual(await service.searchProjectFiles('p', { query: '  ', respectGitignore: true }), { files: [], truncated: false });
    },
    // A project path stored with a slash at its end is the same project.
    (root) => `${root}/`,
  );
});

test('a search with too many matches keeps the first ones and says so', async () => {
  await withProject(Array.from({ length: 501 }, (_, index) => `hit-${index}.txt`), async ({ service }) => {
    const result = await service.searchProjectFiles('p', { query: 'hit', respectGitignore: true });
    assert.equal(result.files.length, 500);
    assert.equal(result.truncated, true);
  });
});

test('a search nobody waits for stops reading folders', async () => {
  await withProject(['a/b/c.ts'], async ({ service, readDirectories }) => {
    await service.searchProjectFiles('p', { query: 'c', respectGitignore: true, signal: AbortSignal.abort() });
    assert.deepEqual(readDirectories, []);
  });
});
