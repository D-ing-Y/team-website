import type { Locator, Page } from 'playwright';
import { yuanbao } from './selectors.js';

// A search preamble can itself be marked md-done. The final answer can
// replace it entirely, so read the current DOM without accumulating old text.
export async function readYuanbaoAnswer(page: Page, turn: Locator) {
  const [body, copyReady, generating] = await Promise.all([
    turn.locator(yuanbao.body).filter({ visible: true }).evaluateAll((nodes, ui) => {
      const content = nodes.filter(el => !el.closest(ui.exclude) && (el as HTMLElement).innerText.trim());
      const leaves = content.filter(el => !content.some(child => child !== el && el.contains(child)));
      const roots = content.filter(el => !content.some(outer => el !== outer && outer.contains(el)));
      return {
        text: roots.map(el => (el as HTMLElement).innerText.trim()).join('\n\n'),
        complete: leaves.length > 0 && leaves.every(el => el.matches(ui.done)),
      };
    }, { done: yuanbao.done, exclude: yuanbao.exclude }),
    turn.locator(yuanbao.copy).filter({ visible: true }).first().isVisible(),
    page.locator(yuanbao.stop).filter({ visible: true }).first().isVisible(),
  ]);
  return {
    text: body.text,
    complete: copyReady && !generating && body.complete,
  };
}
