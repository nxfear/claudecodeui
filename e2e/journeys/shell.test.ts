import { conversations } from '../fake-agents/conversations.mjs';
import { addProject, createProjectFolder, openNewProject, openView, sendPrompt, stopButton, typedInTheShell } from '../support/app.js';
import { expect, test } from '../support/journey.js';

// The terminal normally draws its text with WebGL, as pixels a test cannot
// read. Without WebGL it draws the same screen with HTML elements, which is
// also what a browser that has no WebGL shows.
test.use({ launchOptions: { args: ['--disable-3d-apis'] } });

test('the Shell tab opens Claude in a terminal on the open session, and a prompt typed there reaches the chat', async ({ page }) => {
  const { prompt, reply } = conversations.greeting;
  const next = conversations.followUp;

  await addProject(page, createProjectFolder('terminal'));
  await sendPrompt(page, prompt);
  await expect(page.getByText(reply)).toBeVisible();
  await expect(stopButton(page)).toBeHidden();

  await openView(page, 'Shell');

  // In the Shell tab Claude is the `claude` command, started on the session of the chat.
  // The terminal's screen has no role or label to find it by: `.xterm` is the
  // class xterm.js gives the element it draws the screen into.
  const terminal = page.locator('.xterm');
  await expect(terminal).toContainText(`Resumed the conversation that began with "${prompt}".`);

  await terminal.click();
  await page.keyboard.type(next.prompt);
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText(next.reply);

  await openView(page, 'Chat');

  await expect(page.getByText(next.prompt, { exact: true })).toBeVisible();
  await expect(page.getByText(next.reply)).toBeVisible();
});

test('the chat shows Claude working in the Shell, then its reply, and stops showing it as working', async ({ page }) => {
  const { prompt, reply } = conversations.terminalTask;
  await openNewProject(page, createProjectFolder('terminal-task'));
  await openView(page, 'Chat');
  await sendPrompt(page, conversations.greeting.prompt);
  await expect(page.getByText(conversations.greeting.reply)).toBeVisible();
  await expect(stopButton(page)).toBeHidden();
  await openView(page, 'Shell');
  const terminal = page.locator('.xterm');
  await expect(terminal).toContainText('Resumed the conversation');
  await terminal.click();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');

  await openView(page, 'Chat');
  const working = page.getByText('Running in the Claude CLI');
  await expect(working).toBeVisible();
  await expect(page.getByText(prompt, { exact: true })).toBeVisible();

  await expect(page.getByText(reply)).toBeVisible();
  await expect(working).toBeHidden();
});

test('text selected in the Shell can be quoted into the prompt, and is not sent until Enter', async ({ page }) => {
  const { prompt, reply } = conversations.greeting;
  await openNewProject(page, createProjectFolder('terminal-quote'));
  await openView(page, 'Shell');
  const terminal = page.locator('.xterm');
  await expect(terminal).toContainText('New conversation in terminal-quote.');
  await terminal.click();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  const replyOnScreen = terminal.getByText(reply);
  await expect(replyOnScreen).toBeVisible();

  const box = (await replyOnScreen.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const quoteButton = page.getByRole('button', { name: 'Quote in reply' });
  await expect(quoteButton).toBeVisible();
  // Copying the selection has not taken the focus from the terminal.
  await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused();
  await quoteButton.click();

  await expect(terminal).toContainText(`> > ${reply}`);
  // The terminal has the focus again, so the answer goes right after the quote.
  await page.keyboard.type('why?');
  await expect(terminal).toContainText(`> > ${reply} why?`);
  expect(typedInTheShell()).not.toContain(`> ${reply} why?`);
  await page.keyboard.press('Enter');
  await expect.poll(typedInTheShell).toContain(`> ${reply} why?`);
});

test('Cmd+C copies what Claude selected in the Shell when the browser refused to copy it on release', async ({ page }) => {
  // Like a browser that lets a page write to the clipboard only while a key is pressed.
  await page.addInitScript(() => {
    let isKeyPressed = false;
    window.addEventListener('keydown', () => {
      isKeyPressed = true;
      setTimeout(() => { isKeyPressed = false; }, 0);
    }, true);
    document.execCommand = () => false;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset[isKeyPressed ? 'copied' : 'refused'] = text;
          if (!isKeyPressed) throw new DOMException('No user gesture', 'NotAllowedError');
        },
      },
    });
  });
  const { prompt, reply } = conversations.greeting;
  await openNewProject(page, createProjectFolder('terminal-copy'));
  await openView(page, 'Shell');
  const terminal = page.locator('.xterm');
  await expect(terminal).toContainText('New conversation in terminal-copy.');
  await terminal.click();
  await page.keyboard.type(prompt);
  await page.keyboard.press('Enter');
  const replyOnScreen = terminal.getByText(reply);
  await expect(replyOnScreen).toBeVisible();

  const box = (await replyOnScreen.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('html')).toHaveAttribute('data-refused', reply);

  await page.keyboard.press('Meta+c');

  await expect(page.locator('html')).toHaveAttribute('data-copied', reply);
});
