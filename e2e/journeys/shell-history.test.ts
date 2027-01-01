import { conversations } from '../fake-agents/conversations.mjs';
import { createProjectFolder, openNewProject, openView } from '../support/app.js';
import { expect, test } from '../support/journey.js';

// Without WebGL the terminal writes its text into the page, where a test can
// read it. See shell.test.ts.
test.use({ launchOptions: { args: ['--disable-3d-apis'] } });

test('coming back to a long terminal session shows its end at once, without scrolling through its history', async ({ page }) => {
  const { prompt, reply } = conversations.longHistory;
  const lastLine = reply.split('\n').at(-1)!;
  await openNewProject(page, createProjectFolder('terminal-history'));
  await openView(page, 'Shell');
  const terminal = page.locator('.xterm');
  await expect(terminal).toContainText('New conversation in terminal-history.');
  await terminal.click();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText(lastLine);

  await openView(page, 'Files');
  await expect(terminal).toBeHidden();

  // Notes the first history line on screen in every frame the browser draws from here on.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { historySeen: seen });
    const look = () => {
      const line = document.querySelector('.xterm-rows')?.textContent?.match(/Event \d+ in/)?.[0];
      if (line && line !== seen.at(-1)) seen.push(line);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await openView(page, 'Shell');
  await expect(terminal).toContainText(lastLine);

  const readSeen = () => page.evaluate(() => (window as unknown as { historySeen: string[] }).historySeen);
  // The text can be on the page a frame before it is noted.
  await expect.poll(async () => (await readSeen()).length).toBeGreaterThan(0);
  const seen = await readSeen();
  expect(seen).toHaveLength(1);
});
