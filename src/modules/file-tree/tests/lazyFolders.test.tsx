import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import FileTree from '@/modules/file-tree/FileTree';
import type { Project } from '@/shared/types';

/**
 * The Files tab must cost the same on a project of any size: it asks for the top
 * level when it opens and for a folder when that folder is opened, never for the
 * whole tree.
 */

const ROOT = '/repo';
const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: ROOT, path: ROOT };

type Entry = { type: 'file' | 'directory'; name: string; path: string; children?: Entry[] };
const entry = (type: Entry['type'], path: string, children?: Entry[]): Entry =>
  ({ type, name: path.split('/').pop()!, path: `${ROOT}/${path}`, ...(children ? { children } : {}) });

// What each folder holds, by path; '' is the project root.
let folders: Record<string, Entry[]>;
let listed: string[];
let searched: string[];
let searchAnswer: { files: Entry[]; truncated: boolean };

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stubbedServer = async (address: string) => {
  const url = new URL(address, 'http://localhost');
  if (url.pathname.endsWith('/upload-limits')) {
    return answer(200, { maximumFileSizeMegabytes: 200, maximumFileCount: 20 });
  }
  if (url.pathname.endsWith('/files/search')) {
    searched.push(url.searchParams.get('query')!);
    return answer(200, searchAnswer);
  }
  assert.equal(url.pathname, '/api/file-tree/projects/p1/files');
  assert.equal(url.searchParams.get('shallow'), 'true', 'the whole tree was asked for');
  const folder = (url.searchParams.get('path') ?? ROOT).slice(ROOT.length + 1);
  listed.push(folder);
  return folders[folder] ? answer(200, folders[folder]) : answer(403, { error: 'Folder refused' });
};

beforeEach(() => {
  folders = {
    '': [entry('directory', 'src'), entry('directory', 'docs'), entry('file', 'README.md')],
    src: [entry('directory', 'src/deep'), entry('file', 'src/index.ts')],
    'src/deep': [entry('file', 'src/deep/bottom.ts')],
  };
  listed = [];
  searched = [];
  searchAnswer = { files: [], truncated: false };
  vi.stubGlobal('fetch', vi.fn(stubbedServer));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('opening the tab reads the top level only, and a folder is read once, when it is opened', async () => {
  render(<FileTree selectedProject={project} />);
  const folder = await screen.findByText('src');
  assert.deepEqual(listed, ['']);

  fireEvent.click(folder);
  await screen.findByText('index.ts');
  assert.deepEqual(listed, ['', 'src']);

  fireEvent.click(folder);
  assert.equal(screen.queryByText('index.ts'), null);
  fireEvent.click(folder);
  await screen.findByText('index.ts');
  assert.deepEqual(listed, ['', 'src']);
});

test('a refresh reads the open folders again and keeps them open', async () => {
  render(<FileTree selectedProject={project} />);
  fireEvent.click(await screen.findByText('src'));
  await screen.findByText('index.ts');

  folders.src = [entry('file', 'src/added.ts')];
  listed = [];
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

  await screen.findByText('added.ts');
  assert.equal(screen.queryByText('index.ts'), null);
  assert.deepEqual(listed, ['', 'src']);
});

test('a folder that cannot be read says why, and a second click tries again', async () => {
  render(<FileTree selectedProject={project} />);
  const folder = await screen.findByText('docs');
  fireEvent.click(folder);
  await screen.findByText('Folder refused');

  folders.docs = [entry('file', 'docs/guide.md')];
  fireEvent.click(folder);
  await screen.findByText('guide.md');
});

test('a folder referred to in the chat is opened level by level', async () => {
  render(<FileTree selectedProject={project} revealDirectory={{ path: 'src/deep/' }} />);
  await screen.findByText('bottom.ts');
  assert.deepEqual(listed, ['', 'src', 'src/deep']);
});

test('a search asks the server once for a typed word, and clearing it restores the tree', async () => {
  searchAnswer = {
    files: [entry('directory', 'src', [entry('directory', 'src/deep', [entry('file', 'src/deep/bottom.ts')])])],
    truncated: true,
  };
  render(<FileTree selectedProject={project} />);
  await screen.findByText('README.md');
  const input = screen.getByPlaceholderText('Search files and folders...');
  for (const value of ['b', 'bo', 'bot']) {
    fireEvent.change(input, { target: { value } });
  }

  await screen.findByText('bottom.ts');
  assert.deepEqual(searched, ['bot']);
  assert.ok(screen.getByText('Too many matches to show all. Type more of the name.'));
  assert.equal(screen.queryByText('README.md'), null);

  await act(async () => {
    fireEvent.change(input, { target: { value: '' } });
  });
  await waitFor(() => assert.ok(screen.getByText('README.md')));
  // The folders the search opened are closed again, so none of them was read.
  assert.equal(screen.queryByText('bottom.ts'), null);
  assert.deepEqual(listed, ['']);
});
