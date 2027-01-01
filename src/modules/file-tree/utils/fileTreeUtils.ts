import type { TFunction } from 'i18next';

import type { FileTreeNode } from '@/shared/types';

const IMAGE_FILE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'ico',
  'bmp',
]);

const DEFAULT_LOAD_ERROR = 'Unable to load the file tree for this project.';

/**
 * Why the File Tree API refused a request. It reports refusals such as
 * FILE_TREE_TOO_LARGE as { error: message }; showing that message tells the
 * user what to do about it, instead of leaving an unexplained empty tree.
 */
export function readFileTreeError(responseBody: string): string {
  try {
    const parsedBody = JSON.parse(responseBody) as unknown;
    const message = typeof parsedBody === 'object' && parsedBody !== null && 'error' in parsedBody
      ? (parsedBody as { error: unknown }).error
      : null;
    return typeof message === 'string' && message.trim() ? message : DEFAULT_LOAD_ERROR;
  } catch {
    return DEFAULT_LOAD_ERROR;
  }
}

/** Puts the folder contents fetched so far into the tree. A folder still without `children` has not been read. */
export function attachListings(
  nodes: FileTreeNode[],
  listings: ReadonlyMap<string, FileTreeNode[]>,
): FileTreeNode[] {
  return nodes.map((node) => {
    const children = node.type === 'directory' ? node.children ?? listings.get(node.path) : undefined;
    return children ? { ...node, children: attachListings(children, listings) } : node;
  });
}

/** The open folders that are on screen: one inside a closed folder is not. */
export function visibleOpenDirectories(nodes: FileTreeNode[], expandedDirs: ReadonlySet<string>): FileTreeNode[] {
  return nodes.flatMap((node) => (
    node.type === 'directory' && expandedDirs.has(node.path)
      ? [node, ...visibleOpenDirectories(node.children ?? [], expandedDirs)]
      : []
  ));
}

// During search we auto-expand every directory present in the filtered subtree.
export function collectExpandedDirectoryPaths(items: FileTreeNode[]): string[] {
  const paths: string[] = [];

  const visit = (nodes: FileTreeNode[]) => {
    nodes.forEach((node) => {
      if (node.type === 'directory' && node.children && node.children.length > 0) {
        paths.push(node.path);
        visit(node.children);
      }
    });
  };

  visit(items);
  return paths;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes === 0) {
    return '0 B';
  }

  const base = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const index = Math.floor(Math.log(bytes) / Math.log(base));

  return `${(bytes / Math.pow(base, index)).toFixed(1).replace(/\.0$/, '')} ${sizes[index]}`;
}

export function formatRelativeTime(date: string | undefined, t: TFunction): string {
  if (!date) {
    return '-';
  }

  const now = new Date();
  const past = new Date(date);
  const diffInSeconds = Math.floor((now.getTime() - past.getTime()) / 1000);

  if (diffInSeconds < 60) {
    return t('fileTree.justNow');
  }

  if (diffInSeconds < 3600) {
    return t('fileTree.minAgo', { count: Math.floor(diffInSeconds / 60) });
  }

  if (diffInSeconds < 86400) {
    return t('fileTree.hoursAgo', { count: Math.floor(diffInSeconds / 3600) });
  }

  if (diffInSeconds < 2592000) {
    return t('fileTree.daysAgo', { count: Math.floor(diffInSeconds / 86400) });
  }

  return past.toLocaleDateString();
}

export function isImageFile(filename: string): boolean {
  const extension = filename.split('.').pop()?.toLowerCase();
  return Boolean(extension && IMAGE_FILE_EXTENSIONS.has(extension));
}

