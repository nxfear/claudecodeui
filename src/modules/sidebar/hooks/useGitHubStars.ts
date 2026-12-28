// Local shell build: no external star lookup.
export const useGitHubStars = (_owner: string, _repo: string) => ({
  starCount: null as number | null,
  formattedCount: null as string | null,
  isDismissed: true,
  dismiss: () => {},
});
