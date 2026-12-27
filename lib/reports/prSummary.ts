import { askForBullets } from './bullets';

export interface MergedPr {
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
}

const SYSTEM = `You summarize a merged pull request for AVL GO, a website listing events,
food trucks, camps and news in Asheville, NC, for the two people who run it. They didn't read the
code and want the gist in a few seconds.

Write 1 to 3 lines, each starting with "• " and under 25 words. One line is often enough: a small
change gets one. Say what a visitor or admin will now see, or what now happens, in plain words.
Leave out how it was built, tests and reviews. Never write file paths, URLs, code, or the names of
settings or variables: say "a new page for sign-up dates", "a database update", "two settings".
Add a line only for something they must do: a step before deploying, or a feature that stays off
until set up. Never say that nothing needs doing. Reply with the lines only.`;

/** A PR's description, minus the attribution footer every one of them ends with */
const description = (body: string) => body.replace(/\n*🤖 Generated with[^\n]*\s*$/u, '').trim();

/** The few lines Slack gets for one merged PR, or null when OpenRouter gives nothing usable */
export async function summarizePr(pr: MergedPr): Promise<string | null> {
  return askForBullets(
    SYSTEM,
    `Title: ${pr.title}\n\nDescription:\n${description(pr.body).slice(0, 8000) || '(none)'}`
  );
}
