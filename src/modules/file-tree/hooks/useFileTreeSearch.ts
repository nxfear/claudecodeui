import { useEffect, useState } from 'react';

import { api } from '@/shared/api';
import { collectExpandedDirectoryPaths, readFileTreeError } from '@/modules/file-tree/utils/fileTreeUtils';
import type { FileTreeNode } from '@/shared/types';

type UseFileTreeSearchArgs = {
  projectId: string | undefined;
  /** Changes when the tree is refreshed, which runs the search again. */
  refreshKey: number;
  /** Opens exactly these folders, so every match is visible. */
  onResults: (directoryPaths: string[]) => void;
};

type SearchResult = {
  /** The project searched: an answer about another one is not shown. */
  projectId: string;
  files: FileTreeNode[];
  truncated: boolean;
  error: string | null;
};

type UseFileTreeSearchResult = {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  isSearching: boolean;
  /** Null until the first answer to a new search. */
  searchResult: SearchResult | null;
};

// Long enough that a word being typed is one search, not one per letter.
const SEARCH_DELAY_MS = 300;

/** Searches on the server: the tab itself holds only the folders that were opened. */
export function useFileTreeSearch({
  projectId,
  refreshKey,
  onResults,
}: UseFileTreeSearchArgs): UseFileTreeSearchResult {
  const [searchQuery, setSearchQuery] = useState('');
  // The last answer; it stays on screen while the next one is on its way.
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const text = searchQuery.trim();

  useEffect(() => {
    if (!text || !projectId) {
      setSearchResult(null);
      return;
    }

    const abortController = new AbortController();
    const { signal } = abortController;
    const timer = setTimeout(async () => {
      try {
        const response = await api.searchFiles(projectId, text, { signal });
        if (!response.ok) {
          throw new Error(readFileTreeError(await response.text()));
        }
        const { files, truncated } = (await response.json()) as Pick<SearchResult, 'files' | 'truncated'>;
        if (!signal.aborted) {
          onResults(collectExpandedDirectoryPaths(files));
          setSearchResult({ projectId, files, truncated, error: null });
        }
      } catch (error) {
        if (!signal.aborted) {
          setSearchResult({ projectId, files: [], truncated: false, error: (error as Error).message });
        }
      }
    }, SEARCH_DELAY_MS);

    return () => {
      clearTimeout(timer);
      abortController.abort();
    };
  }, [onResults, projectId, refreshKey, text]);

  return { searchQuery, setSearchQuery, isSearching: text !== '', searchResult: searchResult?.projectId === projectId ? searchResult : null };
}
