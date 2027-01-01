import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/shared/api';
import { attachListings, readFileTreeError, visibleOpenDirectories } from '@/modules/file-tree/utils/fileTreeUtils';
import type { Project,FileTreeNode } from '@/shared/types';

type UseFileTreeDataArgs = {
  selectedProject: Project | null;
  expandedDirs: ReadonlySet<string>;
  /** A folder that was opened could not be read. */
  onDirectoryError: (path: string, message: string) => void;
};

type UseFileTreeDataResult = {
  files: FileTreeNode[];
  loading: boolean;
  error: string | null;
  refreshKey: number;
  refreshFiles: () => void;
  /** Puts the folder contents read so far into other nodes, such as search results. */
  withListings: (nodes: FileTreeNode[]) => FileTreeNode[];
  /** Reads the open folders among these nodes that have not been read yet. */
  loadOpenDirectories: (nodes: FileTreeNode[], openDirs: ReadonlySet<string>) => void;
};

const NO_LISTINGS: ReadonlyMap<string, FileTreeNode[]> = new Map();

// One level of the tree; without a path, the project's top level.
async function fetchLevel(projectId: string, signal: AbortSignal, path?: string): Promise<FileTreeNode[]> {
  const response = await api.getFiles(projectId, { signal }, { shallow: true, path });
  if (!response.ok) {
    throw new Error(readFileTreeError(await response.text()));
  }
  return (await response.json()) as FileTreeNode[];
}

/**
 * Loads the tree one folder at a time: the top level when the tab opens, and a
 * folder's contents when it is opened. Opening a project costs the same however
 * many files are in it.
 */
export function useFileTreeData({
  selectedProject,
  expandedDirs,
  onDirectoryError,
}: UseFileTreeDataArgs): UseFileTreeDataResult {
  // The project's top level, which everything else hangs under.
  const [rootFiles, setRootFiles] = useState<FileTreeNode[]>([]);
  // What the folders opened so far contain, by folder path.
  const [listings, setListings] = useState(NO_LISTINGS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestedPathsRef = useRef(new Set<string>());
  // The folders a refresh reads again, and the project they belong to.
  const openPathsRef = useRef<{ projectId?: string; paths: string[] }>({ paths: [] });

  const projectId = selectedProject?.projectId;
  const files = useMemo(() => attachListings(rootFiles, listings), [rootFiles, listings]);

  const refreshFiles = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    // File-tree requests use the DB projectId; the backend resolves it to the
    // project's absolute path through the projects table.
    setError(null);
    if (!projectId) {
      setRootFiles([]);
      setListings(NO_LISTINGS);
      setLoading(false);
      return;
    }

    const abortController = new AbortController();
    const { signal } = abortController;
    abortControllerRef.current = abortController;
    const openPaths = openPathsRef.current.projectId === projectId ? openPathsRef.current.paths : [];
    requestedPathsRef.current = new Set(openPaths);

    const fetchFiles = async () => {
      setLoading(true);
      try {
        const [root, ...levels] = await Promise.all([
          fetchLevel(projectId, signal),
          // A folder that is gone by now is simply not in the new tree.
          ...openPaths.map((path) => fetchLevel(projectId, signal, path).catch(() => null)),
        ]);
        if (signal.aborted) {
          return;
        }
        const nextListings = new Map<string, FileTreeNode[]>();
        openPaths.forEach((path, index) => {
          const level = levels[index];
          if (level) {
            nextListings.set(path, level);
          } else {
            requestedPathsRef.current.delete(path);
          }
        });
        setRootFiles(root);
        setListings(nextListings);
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        console.error('Error fetching files:', error);
        setRootFiles([]);
        setListings(NO_LISTINGS);
        setError((error as Error).message);
      }
      setLoading(false);
    };

    void fetchFiles();

    return () => abortController.abort();
  }, [projectId, refreshKey]);

  const withListings = useCallback(
    (nodes: FileTreeNode[]) => attachListings(nodes, listings),
    [listings],
  );

  const loadOpenDirectories = useCallback((nodes: FileTreeNode[], openDirs: ReadonlySet<string>) => {
    const signal = abortControllerRef.current?.signal;
    if (!projectId || !signal || signal.aborted) {
      return;
    }
    const requestedPaths = requestedPathsRef.current;
    for (const { path, children } of visibleOpenDirectories(nodes, openDirs)) {
      if (children || requestedPaths.has(path)) {
        continue;
      }
      requestedPaths.add(path);
      fetchLevel(projectId, signal, path).then(
        (level) => {
          if (!signal.aborted) {
            setListings((previous) => new Map(previous).set(path, level));
          }
        },
        (error: Error) => {
          if (!signal.aborted) {
            // Forgotten, so opening the folder again tries again.
            requestedPaths.delete(path);
            onDirectoryError(path, error.message);
          }
        },
      );
    }
  }, [onDirectoryError, projectId]);

  useEffect(() => {
    if (loading) {
      return;
    }
    openPathsRef.current = {
      projectId,
      paths: visibleOpenDirectories(files, expandedDirs).map(({ path }) => path),
    };
    loadOpenDirectories(files, expandedDirs);
  }, [expandedDirs, files, loadOpenDirectories, loading, projectId]);

  return {
    files,
    loading,
    error,
    refreshKey,
    refreshFiles,
    withListings,
    loadOpenDirectories,
  };
}
