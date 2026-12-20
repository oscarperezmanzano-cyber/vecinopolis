// The game lives in the hash of the simulator. Links between the three pages carry it, so that reading the technical
// sheet and coming back does not lose it. An anchor of a page (#ident) is not a game and is not carried.
export const isGame = (hash: string): boolean => hash.startsWith('#%7B') || hash.startsWith('#{');
export const withGame = (href: string, hash: string): string => href.split('#')[0]! + (isGame(hash) ? hash : '');

/** Points every link to one of `pages` at the game in `hash`. */
export function carryGame(pages: string[], hash = location.hash): void {
  document.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
    const page = a.getAttribute('href')!.split('#')[0]!;
    if (pages.includes(page)) a.setAttribute('href', withGame(page, hash));
  });
}
